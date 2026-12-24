// #575: inside an OpenCode session --update applies non-OpenCode steps, defers the OpenCode-touching ones, and the next run finishes them.
// POSIX shell stubs (ps, opencode, npx); the engine never reaches the network.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const posix = { skip: process.platform === 'win32' && 'POSIX shell stubs' };

const PS = '#!/bin/sh\necho opencode\n';
const OPENCODE = '#!/bin/sh\n[ "$1" = --version ] && echo 2.2.7\nexit 0\n';
const NPX = '#!/bin/sh\nexit 0\n';

const ORCA = '#!/bin/sh\nexit 0\n'; // #728: `orca skills install` changes no file; no --run describes it

function fixture({ ps = PS } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-defer-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const [name, body] of [['ps', ps], ['opencode', OPENCODE], ['npx', NPX], ['git', NPX], ['orca', ORCA]]) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const base = hermeticEnv(home, { PATH: bin, LEAN_AGENTS_NODE: TOOL_NODE });
  const lean = (args, extra = {}) => spawnSync(process.execPath, [LEAN, '--home', home, ...args], { encoding: 'utf8', env: { ...base, ...extra }, input: '' });
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  return { home, lean, state: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')), stateFile };
}

const BOTH = ['--yes', '--agents', 'opencode-v2,claude', '--no-core', '--tools', 'caveman', '--lang', 'en', '--profile', 'none', '--no-exec'];
const ocFiles = (home) => {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[p] = fs.readFileSync(p, 'utf8'); } };
  walk(path.join(home, '.config', 'opencode'));
  return out;
};

test('inside OpenCode no file under the OpenCode config folder changes; other agents still update', posix, () => {
  const f = fixture();
  assert.equal(f.lean(BOTH).status, 0);
  const claudeRules = path.join(f.home, '.claude', 'CLAUDE.md');
  fs.writeFileSync(path.join(f.home, '.config', 'opencode', 'agents', 'debug.md'), '# managed by lean-agents\nstale\n');
  fs.writeFileSync(claudeRules, '# managed by lean-agents\nstale\n');
  const before = ocFiles(f.home);
  const r = f.lean(['--update', '--yes', '--json'], { OPENCODE: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(ocFiles(f.home), before);
  assert.notEqual(fs.readFileSync(claudeRules, 'utf8'), '# managed by lean-agents\nstale\n');
  assert.match(r.stderr, /^deferred \(OpenCode is running this session\): update ~\/\.config\/opencode\/agents\/debug\.md$/m); // literal-tilde: POSIX-only test
  assert.ok(f.state().pending.steps.some((s) => /opencode\/agents\/debug\.md/.test(s.desc)));
  assert.equal(f.state().pending.steps.some((s) => s.desc.includes(f.home)), false);
});

test('--json lists the deferred steps under pending', posix, () => {
  const f = fixture();
  assert.equal(f.lean(BOTH).status, 0);
  fs.writeFileSync(path.join(f.home, '.config', 'opencode', 'agents', 'debug.md'), '# managed by lean-agents\nstale\n');
  const r = f.lean(['--update', '--yes', '--json'], { OPENCODE: '1' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.pending.steps.some((s) => /opencode\/agents\/debug\.md/.test(s.desc)));
  assert.equal(new Date(out.pending.since).toISOString(), out.pending.since);
});

test('--json has no pending key when nothing was deferred', posix, () => {
  const f = fixture({ ps: '#!/bin/sh\nexit 0\n' });
  assert.equal(f.lean(BOTH).status, 0);
  const r = f.lean(['--update', '--yes', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal('pending' in JSON.parse(r.stdout), false);
});

test('--doctor shows the pending row and next run outside OpenCode clears it', posix, () => {
  const f = fixture({ ps: '#!/bin/sh\nexit 0\n' });
  assert.equal(f.lean(BOTH).status, 0);
  const s = f.state();
  s.pending = { since: '2026-11-27T00:00:00.000Z', steps: [{ tool: 'opencode', desc: 'update ~/.config/opencode/agents/debug.md' }] };
  fs.writeFileSync(f.stateFile, JSON.stringify(s));
  const doc = f.lean(['--doctor', '--no-exec']);
  assert.match(doc.stdout, /pending.*1 OpenCode steps deferred from 2026-11-27; close OpenCode, then run `lean-agents --update` in a terminal/);
  const real = f.lean(['--update', '--yes', '--json']);
  assert.equal(real.status, 0, real.stderr);
  assert.equal(f.state().pending, undefined);
});

test('OpenCode open in another window: --update applies the rest, defers OpenCode steps, --update --finish completes them', posix, () => {
  const f = fixture();
  assert.equal(f.lean(BOTH).status, 0);
  const ocAgent = path.join(f.home, '.config', 'opencode', 'agents', 'debug.md');
  const claudeRules = path.join(f.home, '.claude', 'CLAUDE.md');
  fs.writeFileSync(ocAgent, '# managed by lean-agents\nstale\n');
  fs.writeFileSync(claudeRules, '# managed by lean-agents\nstale\n');
  const r = f.lean(['--update', '--yes']); // no OPENCODE: run from a terminal while `ps` lists opencode
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.doesNotMatch(r.stdout, /nothing changed/);
  assert.equal(fs.readFileSync(ocAgent, 'utf8'), '# managed by lean-agents\nstale\n');
  assert.notEqual(fs.readFileSync(claudeRules, 'utf8'), '# managed by lean-agents\nstale\n');
  assert.match(r.stdout, /^deferred \(OpenCode is open\): update ~\/\.config\/opencode\/agents\/debug\.md$/m); // literal-tilde: POSIX-only test
  assert.match(r.stdout, /^Close OpenCode, then run `lean-agents --update --finish` to finish \d+ deferred steps?\.$/m);
  assert.ok(f.state().pending.steps.every((s) => s.agent === 'opencode-v2'));

  fs.writeFileSync(path.join(path.dirname(f.home), 'bin', 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // OpenCode closed
  const fin = f.lean(['--update', '--finish', '--yes']);
  assert.equal(fin.status, 0, fin.stderr || fin.stdout);
  assert.notEqual(fs.readFileSync(ocAgent, 'utf8'), '# managed by lean-agents\nstale\n');
  assert.equal(f.state().pending, undefined);
});
