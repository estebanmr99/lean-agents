import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = { PATH: process.env.PATH, NVM_DIR: path.join(os.tmpdir(), 'lean-no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE };
const run = (home, args, extra = {}) => {
  const { input, ...vars } = extra;
  return spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], {
    encoding: 'utf8', input, env: { ...env, HOME: home, ...vars },
  });
};
const statePath = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const state = (home) => JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-engine-'));
const base = ['--no-exec', '--yes', '--agents', 'opencode-v2'];

test('shared JSON removal updates the chain and uninstall restores user bytes', () => {
  const home = fresh();
  const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  const original = '{\n  // user config\n  "plugins": {}\n}\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  assert.equal(run(home, [...base, '--tools', 'dcp']).status, 0);
  assert.equal(run(home, [...base, '--add-tools', 'ponytail']).status, 0);
  const removed = run(home, [...base, '--remove-tools', 'dcp']);
  assert.equal(removed.status, 0, removed.stderr + removed.stdout);
  const s = state(home);
  const chain = s.files.filter((f) => f.path === file);
  assert.ok(chain.length);
  assert.ok(chain.every((f) => !(f.applied ?? []).some((a) => a.tool === 'dcp')));
  assert.equal(chain.at(-1).hash, sha(fs.readFileSync(file, 'utf8')));
  const uninstall = run(home, [...base, '--uninstall']);
  assert.equal(uninstall.status, 0, uninstall.stderr + uninstall.stdout);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('--install-terminal adopts a present app with --no-exec', () => {
  const home = fresh();
  const r = run(home, [...base, '--install-terminal', 'warp'], { LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '9999.0.0' }) });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(state(home).options.adoptedTerminals.includes('warp'));
  const u = run(home, [...base, '--uninstall'], { LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '9999.0.0' }) });
  assert.equal(u.status, 0, u.stderr + u.stdout);
  assert.doesNotMatch(u.stdout, /warp/i);
});

test('--remove-tools codeburn is stateless', () => {
  const home = fresh();
  assert.equal(run(home, [...base, '--tools', 'codeburn']).status, 0);
  const r = run(home, [...base, '--remove-tools', 'codeburn']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!state(home).options.tools.includes('codeburn'));
});

test('declined app adoption persists and explicit install overrides it', () => {
  const home = fresh();
  const fake = { LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '0.1.0' }), LEAN_AGENTS_TEST: '1', LEAN_TTY: '1' };
  assert.equal(run(home, [...base, '--tools', 'dcp']).status, 0);
  const saved = state(home);
  saved.options.declinedTerminals = ['warp'];
  fs.writeFileSync(statePath(home), `${JSON.stringify(saved, null, 2)}\n`);
  const quiet = run(home, [...base, '--update'], fake);
  assert.equal(quiet.status, 0, quiet.stderr + quiet.stdout);
  assert.doesNotMatch(quiet.stdout, /was not installed by lean-agents/);
  const forced = run(home, [...base, '--update', '--install-terminal', 'warp'], fake);
  assert.equal(forced.status, 0, forced.stderr + forced.stdout);
  assert.ok(!state(home).options.declinedTerminals.includes('warp'));
});

test('old JSON records without tool tags stay until uninstall', () => {
  const home = fresh();
  assert.equal(run(home, [...base, '--tools', 'dcp']).status, 0);
  const s = state(home);
  for (const f of s.files) {
    if (f.kind === 'json') for (const a of f.applied ?? []) delete a.tool;
    delete f.tool;
  }
  fs.writeFileSync(statePath(home), `${JSON.stringify(s, null, 2)}\n`);
  const r = run(home, [...base, '--remove-tools', 'dcp']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stderr, /TypeError/);
  assert.match(r.stdout, /no per-tool record; any files stay until --uninstall/);
  assert.ok(state(home).options.tools.includes('dcp'));
  assert.equal(run(home, [...base, '--uninstall']).status, 0);
});

test('disabling always-on retires the managed flag and allows re-enabling', () => {
  const home = fresh();
  const flag = path.join(home, '.config', 'opencode', '.i-have-adhd-always');
  const args = [...base, '--tools', 'i-have-adhd'];
  assert.equal(run(home, [...args, '--adhd-always']).status, 0);
  assert.ok(fs.existsSync(flag));

  const dryRun = run(home, [...base, '--update', '--no-adhd-always', '--dry-run', '--json']);
  assert.equal(dryRun.status, 0, dryRun.stderr + dryRun.stdout);
  assert.ok(JSON.parse(dryRun.stdout).retiring.some((f) => f.path.endsWith('.i-have-adhd-always')));
  assert.ok(fs.existsSync(flag), 'dry run does not retire the file');

  const disabled = run(home, [...base, '--update', '--no-adhd-always']);
  assert.equal(disabled.status, 0, disabled.stderr + disabled.stdout);
  assert.equal(fs.existsSync(flag), false);
  assert.ok(!state(home).files.some((f) => path.basename(f.path) === '.i-have-adhd-always'));

  const enabled = run(home, [...base, '--update', '--adhd-always']);
  assert.equal(enabled.status, 0, enabled.stderr + enabled.stdout);
  assert.ok(fs.existsSync(flag));
});

test('disabling always-on leaves a user-edited flag untouched', () => {
  const home = fresh();
  const flag = path.join(home, '.config', 'opencode', '.i-have-adhd-always');
  const args = [...base, '--tools', 'i-have-adhd'];
  assert.equal(run(home, [...args, '--adhd-always']).status, 0);
  fs.writeFileSync(flag, 'user-owned content\n');

  const disabled = run(home, [...base, '--update', '--no-adhd-always']);
  assert.equal(disabled.status, 0, disabled.stderr + disabled.stdout);
  assert.equal(fs.readFileSync(flag, 'utf8'), 'user-owned content\n');
  assert.ok(!state(home).files.some((f) => path.basename(f.path) === '.i-have-adhd-always'));

  const uninstall = run(home, [...base, '--uninstall']);
  assert.equal(uninstall.status, 0, uninstall.stderr + uninstall.stdout);
  assert.equal(fs.readFileSync(flag, 'utf8'), 'user-owned content\n');
});

// --update refuses to touch OpenCode while it runs, so a live OpenCode on the host would block it. The stubs (and no pty, so a
// declined prompt never hangs) pin what it sees: `ps` lists no OpenCode process and the host's OPENCODE is cleared for this run.
test('a pin bump leaves an i-have-adhd checkout lean-agents did not install', () => {
  const home = fresh();
  const stubs = path.join(home, 'stubs');
  fs.mkdirSync(stubs);
  for (const name of ['npx', 'opencode', 'git', 'ps']) {
    const code = name === 'git' ? 9 : 0;
    fs.writeFileSync(path.join(stubs, name), name === 'ps' ? '#!/bin/sh\necho zsh\necho node\n' : `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(stubs, `${name}.cmd`), name === 'ps' ? '@echo zsh\r\n@echo node\r\n' : `@exit /b ${code}\r\n`);
  }
  const PATH = [stubs, path.dirname(process.execPath)].join(path.delimiter);
  assert.equal(run(home, [...base, '--tools', 'i-have-adhd', '--no-core'], { PATH }).status, 0);
  const s = state(home);
  s.pins['i-have-adhd'] = 'v0.0.1';
  fs.writeFileSync(statePath(home), JSON.stringify(s));
  const vendor = path.join(home, '.config', 'opencode', 'vendor', 'i-have-adhd');
  fs.mkdirSync(vendor, { recursive: true });
  fs.writeFileSync(path.join(vendor, 'mine.txt'), 'user');
  // OPENCODE is deleted, not blanked: insideOpenCode() treats any non-empty value as a running OpenCode session,
  // and the host's own value must not reach the child. Restored after the run.
  const hadOpenCode = 'OPENCODE' in process.env;
  const savedOpenCode = process.env.OPENCODE;
  delete process.env.OPENCODE;
  let r;
  try {
    r = run(home, ['--update', '--yes', '--no-bun', '--no-gh'], { PATH, LEAN_AGENTS_TEST: '1', LEAN_TTY: '0' });
  } finally {
    if (hadOpenCode) process.env.OPENCODE = savedOpenCode;
  }
  assert.match(r.stdout, /i-have-adhd checkout for OpenCode: left as it is; lean-agents did not install it/, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(vendor, 'mine.txt'), 'utf8'), 'user');
});
