// An --update run while Claude Code (or Antigravity, Cursor) is open leaves that agent's files and steps in `pending`,
// applies the rest, and `--update --finish` does the pending part once the agent is closed.
// LEAN_OPEN_PROCESSES stands in for the process list; POSIX shell stubs (npx); the engine never reaches the network.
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
import { openAgents, touchesAgent, inAgentConfig, agentNames } from '../scripts/lib/open-agents.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const posix = { skip: process.platform === 'win32' && 'POSIX shell stubs' };
const OK = '#!/bin/sh\nexit 0\n';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-open-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  let procs = '';
  const setPs = (names) => { procs = names.join(','); };
  for (const name of ['npx', 'git', 'claude']) fs.writeFileSync(path.join(bin, name), OK, { mode: 0o755 });
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const env = hermeticEnv(home, { PATH: bin, LEAN_AGENTS_NODE: TOOL_NODE });
  const lean = (args) => spawnSync(process.execPath, [LEAN, '--home', home, ...args], { encoding: 'utf8', env: { ...env, LEAN_OPEN_PROCESSES: procs }, input: '' });
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  return { dir, home, lean, setPs, state: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')) };
}

const INSTALL = ['--yes', '--agents', 'claude,cursor', '--no-core', '--tools', 'caveman', '--lang', 'en', '--profile', 'none', '--no-exec'];
const STALE = '# managed by lean-agents\nstale\n';

test('open agents are found by process name, helpers are not', () => {
  const names = ['/Applications/Cursor.app/Contents/MacOS/Cursor', 'Cursor Helper (Renderer)', 'C:\\Program Files\\Claude\\claude.exe', 'node'];
  assert.deepEqual(openAgents(names, ['claude', 'cursor', 'antigravity', 'opencode-v2']), ['claude', 'cursor']);
  assert.deepEqual(openAgents(['Cursor Helper (GPU)'], ['cursor']), []);
  assert.deepEqual(openAgents(['agy'], ['antigravity']), ['antigravity']);
});

test('a skill copy is not held back; the agent CLI and its config files are', () => {
  assert.equal(touchesAgent({ agent: 'claude', filesOnly: true }, 'claude'), false);
  assert.equal(touchesAgent({ agent: 'claude' }, 'claude'), true);
  assert.equal(touchesAgent({ agent: 'cursor' }, 'claude'), false);
  const home = path.join(os.tmpdir(), 'h');
  assert.equal(inAgentConfig(path.join(home, '.claude', 'CLAUDE.md'), 'claude', home), true);
  assert.equal(inAgentConfig(path.join(home, '.claude.json'), 'claude', home), true);
  assert.equal(inAgentConfig(path.join(home, '.claude-other', 'x'), 'claude', home), false);
  assert.equal(agentNames(['claude', 'cursor', 'claude']), 'Claude Code and Cursor');
});

test('with Claude Code open, --update leaves its files pending and updates Cursor; --finish does the rest', posix, () => {
  const f = fixture();
  try {
    assert.equal(f.lean(INSTALL).status, 0);
    const claudeRules = path.join(f.home, '.claude', 'agents', 'debug.md');
    const cursorAgent = path.join(f.home, '.cursor', 'agents', 'debug.md');
    fs.writeFileSync(claudeRules, STALE);
    fs.writeFileSync(cursorAgent, STALE);

    f.setPs(['/usr/local/bin/claude']);
    const r = f.lean(['--update', '--yes']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.equal(fs.readFileSync(claudeRules, 'utf8'), STALE, 'Claude Code is open: its file waits');
    assert.notEqual(fs.readFileSync(cursorAgent, 'utf8'), STALE, 'Cursor is closed: its file is updated');
    assert.match(r.stdout, /^deferred \(Claude Code is open\): update ~\/\.claude\/agents\/debug\.md$/m); // literal-tilde: POSIX-only test
    assert.match(r.stdout, /Close Claude Code, then run `lean-agents --update --finish` to finish \d+ deferred steps?\./);
    const pending = f.state().pending;
    assert.ok(pending.steps.every((s) => s.agent === 'claude'));
    assert.ok(pending.steps.some((s) => /\.claude\/agents\/debug\.md/.test(s.desc)));

    const doc = f.lean(['--doctor', '--no-exec']);
    assert.match(doc.stdout, /pending.*steps deferred from \d{4}-\d\d-\d\d while Claude Code was open; close Claude Code, then run `lean-agents --update --finish`/);

    f.setPs([]);
    const fin = f.lean(['--update', '--finish', '--yes']);
    assert.equal(fin.status, 0, fin.stderr || fin.stdout);
    assert.notEqual(fs.readFileSync(claudeRules, 'utf8'), STALE);
    assert.equal(f.state().pending, undefined);

    const again = f.lean(['--update', '--finish', '--yes']);
    assert.equal(again.status, 0);
    assert.match(again.stdout, /^Nothing pending: every step of the last --update ran\.$/m);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('--finish without --update is refused', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-open-'));
  try {
    const r = spawnSync(process.execPath, [LEAN, '--home', home, '--finish', '--yes'], { encoding: 'utf8', env: hermeticEnv(home), input: '' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--finish goes with --update/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
