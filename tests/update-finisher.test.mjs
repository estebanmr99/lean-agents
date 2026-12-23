// The background finisher: after an --update that left steps for an open agent, a detached waiter runs
// `--update --finish` once those agents are closed. The loop is driven with fakes; two POSIX runs start the real engine.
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
import { waitAndFinish, startFinisher, stillOpen, finisherRow, FINISHER_FILE } from '../scripts/lib/finisher.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const posix = { skip: process.platform === 'win32' && 'POSIX shell stubs' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-fin-'));
const rec = (dir) => JSON.parse(fs.readFileSync(path.join(dir, FINISHER_FILE), 'utf8'));
const STEP = [{ tool: 'claude', desc: 'update ~/.claude/agents/debug.md', agent: 'claude' }];

// A clock that moves by `poll` on every sleep, so a test runs no real time.
function clock() {
  let t = Date.parse('2026-12-23T00:00:00Z');
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

test('stillOpen asks only about the agents the pending steps wait on; old steps are OpenCode', () => {
  assert.deepEqual(stillOpen(STEP, ['claude', 'Cursor']), ['claude']);
  assert.deepEqual(stillOpen(STEP, ['Cursor']), []);
  assert.deepEqual(stillOpen([{ desc: 'x' }], ['opencode']), ['opencode-v2']);
});

test('it waits while the agent is open, then runs --finish once and records done', async () => {
  const dir = tmp();
  try {
    const c = clock();
    const lists = [['claude'], ['claude'], []];
    let pending = STEP;
    let runs = 0;
    const result = await waitAndFinish({
      dir, ...c, poll: 30_000, say: () => {},
      readPending: () => pending,
      listProcesses: () => lists.shift() ?? [],
      runFinish: () => { runs++; pending = []; return { status: 0, output: 'Done.' }; },
    });
    assert.equal(result, 'done');
    assert.equal(runs, 1);
    assert.equal(rec(dir).status, 'done');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an agent reopened at the last moment only means another wait', async () => {
  const dir = tmp();
  try {
    const c = clock();
    let pending = STEP;
    let runs = 0;
    const result = await waitAndFinish({
      dir, ...c, say: () => {},
      readPending: () => pending,
      listProcesses: () => [],
      // The first --finish finds Claude Code open again and defers the step once more; the second finishes it.
      runFinish: () => { runs++; if (runs === 2) pending = []; return { status: 0 }; },
    });
    assert.equal(result, 'done');
    assert.equal(runs, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('it gives up after the time limit and records expired', async () => {
  const dir = tmp();
  try {
    const c = clock();
    const lines = [];
    const result = await waitAndFinish({ dir, ...c, limit: 90_000, poll: 30_000, say: (l) => lines.push(l), readPending: () => STEP, listProcesses: () => ['claude'], runFinish: () => assert.fail('never runs while open') });
    assert.equal(result, 'expired');
    assert.equal(rec(dir).status, 'expired');
    assert.match(lines.at(-1), /run lean-agents --update --finish/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a failed --finish stops it and --doctor says where the log is', async () => {
  const dir = tmp();
  try {
    const c = clock();
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ status: 'starting', since: '2026-12-23T00:00:00.000Z', log: path.join(dir, 'logs', 'finish.log') }));
    const result = await waitAndFinish({ dir, ...c, say: () => {}, readPending: () => STEP, listProcesses: () => [], runFinish: () => ({ status: 1, output: 'boom' }) });
    assert.equal(result, 'failed');
    assert.equal(rec(dir).log, path.join(dir, 'logs', 'finish.log'), 'the log path the start wrote is kept');
    const row = finisherRow(dir);
    assert.equal(row.status, 'warn');
    assert.match(row.detail, /failed in the background \(exit 1\); see .*finish\.log/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('nothing pending (the user ran --finish by hand) ends it at once', async () => {
  const dir = tmp();
  try {
    const result = await waitAndFinish({ dir, ...clock(), say: () => {}, readPending: () => [], listProcesses: () => assert.fail('no need to look'), runFinish: () => assert.fail('nothing to run') });
    assert.equal(result, 'done');
    assert.equal(finisherRow(dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('startFinisher starts one detached waiter and never a second one while it waits', () => {
  const dir = tmp();
  try {
    const calls = [];
    const spawnFn = (node, args, opts) => { calls.push({ args, opts }); return { pid: process.pid, unref() {} }; };
    const first = startFinisher({ dir, script: LEAN, home: dir, spawnFn });
    assert.equal(first.started, true);
    assert.deepEqual(calls[0].args.slice(-1), ['--wait-finish']);
    assert.equal(calls[0].opts.detached, true);
    assert.equal(calls[0].opts.windowsHide, true);
    // The waiter writes its own pid; this test's pid stands in for a live waiter.
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ ...rec(dir), status: 'waiting', pid: process.pid }));
    assert.equal(startFinisher({ dir, script: LEAN, home: dir, spawnFn }).started, false);
    assert.equal(calls.length, 1);
    assert.match(finisherRow(dir).detail, /^waiting since .* for the open agents to close/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a waiter that is gone (restart, killed) shows as stopped in --doctor', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ status: 'waiting', pid: 2 ** 22 + 12345, since: '2026-12-23T00:00:00.000Z', log: 'x.log' }));
    const row = finisherRow(dir);
    assert.equal(row.status, 'warn');
    assert.match(row.detail, /stopped before it finished.*run lean-agents --update --finish/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function fixture() {
  const dir = tmp();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['npx', 'git', 'claude']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const env = hermeticEnv(home, { PATH: bin, LEAN_AGENTS_NODE: TOOL_NODE, LEAN_FINISHER_POLL_MS: '200' });
  const lean = (args, extra = {}) => spawnSync(process.execPath, [LEAN, '--home', home, ...args], { encoding: 'utf8', env: { ...env, ...extra }, input: '' });
  const stateDir = path.join(home, '.config', 'lean-agents');
  return { dir, home, lean, stateDir, state: () => JSON.parse(fs.readFileSync(path.join(stateDir, 'state.json'), 'utf8')) };
}
const INSTALL = ['--yes', '--agents', 'claude', '--no-core', '--tools', 'caveman', '--lang', 'en', '--profile', 'none', '--no-exec'];
const waitFor = (ok, ms = 10_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},100)']); } return false; };

test('an --update with Claude Code open starts the waiter; --doctor reports it, and a killed waiter shows as stopped', posix, () => {
  const f = fixture();
  try {
    assert.equal(f.lean(INSTALL).status, 0);
    fs.writeFileSync(path.join(f.home, '.claude', 'agents', 'debug.md'), '# managed by lean-agents\nstale\n');
    const r = f.lean(['--update', '--yes'], { LEAN_OPEN_PROCESSES: 'claude', LEAN_FINISHER: '1' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /A background check runs it for you once they are closed \(it gives up after 24 h/);
    const file = path.join(f.stateDir, FINISHER_FILE);
    assert.ok(waitFor(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).status === 'waiting'), 'the waiter records itself');
    const { pid } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const doc = f.lean(['--doctor', '--no-exec']);
    assert.match(doc.stdout, /background finish.*waiting since/);
    process.kill(pid);
    assert.ok(waitFor(() => !(() => { try { process.kill(pid, 0); return true; } catch { return false; } })()));
    assert.match(f.lean(['--doctor', '--no-exec']).stdout, /background finish.*stopped before it finished/);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('the waiter runs --update --finish once nothing is open, and the pending steps are gone', posix, () => {
  const f = fixture();
  try {
    assert.equal(f.lean(INSTALL).status, 0);
    const rules = path.join(f.home, '.claude', 'agents', 'debug.md');
    fs.writeFileSync(rules, '# managed by lean-agents\nstale\n');
    assert.equal(f.lean(['--update', '--yes', '--no-finisher'], { LEAN_OPEN_PROCESSES: 'claude' }).status, 0);
    assert.ok(f.state().pending.steps.length);
    const w = f.lean(['--wait-finish'], { LEAN_OPEN_PROCESSES: '' });
    assert.equal(w.status, 0, w.stdout + w.stderr);
    assert.equal(f.state().pending, undefined);
    assert.notEqual(fs.readFileSync(rules, 'utf8'), '# managed by lean-agents\nstale\n');
    assert.equal(rec(f.stateDir).status, 'done');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
