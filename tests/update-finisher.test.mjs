// The background finisher: after an --update that left steps for an open agent, a detached waiter runs
// `--update --finish` once those agents are closed. The loop is driven with fakes; two POSIX runs start the real engine.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { waitAndFinish, startFinisher, stopFinisher, ownWaiter, stillOpen, finisherRow, FINISHER_FILE, FINISH_ARGS, RETRY_MS } from '../scripts/lib/finisher.mjs';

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
    assert.equal(calls[0].opts.detached, true);
    assert.equal(calls[0].opts.windowsHide, true);
    const { token } = rec(dir);
    assert.deepEqual(calls[0].args.slice(-3), ['--wait-finish', '--finisher-token', token]);
    // The waiter writes its own pid; this test's pid, with a command line carrying the token, stands in for a live waiter.
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ ...rec(dir), status: 'waiting', pid: process.pid }));
    const owner = { cmdline: () => `node lean.mjs --wait-finish --finisher-token ${token}` };
    assert.equal(startFinisher({ dir, script: LEAN, home: dir, spawnFn, owner }).started, false);
    assert.equal(calls.length, 1);
    assert.match(finisherRow(dir, owner).detail, /^waiting since .* for the open agents to close/);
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
  // LEAN_PLATFORM: an open Claude Code holds steps back only on Windows (scripts/lib/open-agents.mjs).
  const env = hermeticEnv(home, { PATH: bin, LEAN_AGENTS_NODE: TOOL_NODE, LEAN_FINISHER_POLL_MS: '200', LEAN_PLATFORM: 'win32' });
  const lean = (args, extra = {}) => spawnSync(process.execPath, [LEAN, '--home', home, ...args], { encoding: 'utf8', env: { ...env, ...extra }, input: '' });
  const stateDir = path.join(home, '.config', 'lean-agents');
  return { dir, home, lean, stateDir, state: () => JSON.parse(fs.readFileSync(path.join(stateDir, 'state.json'), 'utf8')) };
}
const INSTALL = ['--yes', '--agents', 'claude', '--no-core', '--tools', 'caveman', '--lang', 'en', '--profile', 'none', '--no-exec'];
const waitFor = (ok, ms = 10_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},100)']); } return false; };

test('an --update with Claude Code open starts the waiter; --doctor reports it, and a killed waiter shows as stopped', posix, (t) => {
  const f = fixture();
  let pid;
  // A failed assertion must not leave a detached waiter behind.
  t.after(() => { try { if (pid) process.kill(pid); } catch { /* already gone */ } });
  try {
    assert.equal(f.lean(INSTALL).status, 0);
    fs.writeFileSync(path.join(f.home, '.claude', 'agents', 'debug.md'), '# managed by lean-agents\nstale\n');
    const r = f.lean(['--update', '--yes'], { LEAN_OPEN_PROCESSES: 'claude', LEAN_FINISHER: '1' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /A background check runs it for you once they are closed \(it gives up after 24 h/);
    const file = path.join(f.stateDir, FINISHER_FILE);
    assert.ok(waitFor(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).status === 'waiting'), 'the waiter records itself');
    ({ pid } = JSON.parse(fs.readFileSync(file, 'utf8')));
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

test('a pid reused by another process is not our waiter: --doctor says stopped, a new waiter starts, nothing is killed', () => {
  const dir = tmp();
  try {
    // After a restart the recorded pid belongs to another live process (this test runner), without the token.
    const record = { status: 'waiting', pid: process.pid, token: 'tok-1', since: '2026-12-23T00:00:00.000Z', updatedAt: new Date().toISOString(), log: 'x.log' };
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify(record));
    const other = { cmdline: () => 'C:\\Program Files\\Something\\other.exe --serve' };
    assert.deepEqual(ownWaiter(record, other), { live: false, verified: false });
    assert.match(finisherRow(dir, other).detail, /stopped before it finished/);
    // The real command-line probe: this runner's own command line carries no token either.
    assert.equal(ownWaiter(record).verified, false);
    const calls = [];
    const spawnFn = (node, args) => { calls.push(args); return { pid: 1, unref() {} }; };
    assert.equal(startFinisher({ dir, script: LEAN, home: dir, spawnFn, owner: other }).started, true);
    assert.equal(calls.length, 1);
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify(record));
    assert.equal(stopFinisher(dir, { cmdline: other.cmdline, kill: () => assert.fail('never kill a process that is not ours') }), 'none');
    // Where the command line cannot be read, a fresh heartbeat counts as live but is never enough to kill.
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify(record));
    assert.equal(stopFinisher(dir, { cmdline: () => null, kill: () => assert.fail('unverified') }), 'left');
    assert.equal(fs.existsSync(path.join(dir, FINISHER_FILE)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a --finish that leaves the same steps pending is not retried every poll; it retries once an agent opens and closes', async () => {
  const dir = tmp();
  try {
    const c = clock();
    let runs = 0;
    let polls = 0;
    let attention;
    const result = await waitAndFinish({
      dir, ...c, limit: 60 * 30_000, poll: 30_000, say: () => {},
      readPending: () => (runs >= 2 ? [] : STEP),
      // Nothing open for 20 polls, then Claude Code is open once, then closed again.
      listProcesses: () => (++polls === 21 ? ['claude'] : []),
      runFinish: () => { runs++; return { status: 0 }; },
      sleep: async (ms) => { if (polls === 10) attention = { runs, rec: rec(dir) }; await c.sleep(ms); },
    });
    assert.equal(attention.runs, 1, 'no retry while the same agents (none) are open');
    assert.equal(attention.rec.attention, 1, 'the record says it needs attention');
    assert.equal(result, 'done');
    assert.equal(runs, 2, 'one retry after the open agents changed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('needs attention shows in --doctor for a live waiter of ours', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ status: 'waiting', pid: process.pid, token: 'tok-2', attention: 1, since: '2026-12-23T00:00:00.000Z', log: 'x.log' }));
    const row = finisherRow(dir, { cmdline: () => 'node lean.mjs --wait-finish --finisher-token tok-2' });
    assert.equal(row.status, 'warn');
    assert.match(row.detail, /^needs attention: --update --finish left the same 1 step\(s\) pending/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a waiter stops by itself, writing nothing, once finisher.json is removed', async () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ status: 'starting', since: '2026-12-23T00:00:00.000Z', log: 'x.log', token: 'tok-3' }));
    const c = clock();
    const result = await waitAndFinish({
      dir, token: 'tok-3', ...c, say: () => {},
      readPending: () => STEP,
      listProcesses: () => { fs.rmSync(path.join(dir, FINISHER_FILE), { force: true }); return ['claude']; },
      runFinish: () => assert.fail('never runs once the record is gone'),
    });
    assert.equal(result, 'stopped');
    assert.equal(fs.existsSync(path.join(dir, FINISHER_FILE)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unattended, the waiter can only run the deferred --update steps: no uninstall, no removal', () => {
  assert.deepEqual(FINISH_ARGS, ['--update', '--finish', '--yes', '--no-finisher']);
  for (const a of FINISH_ARGS) assert.doesNotMatch(a, /uninstall|remove|clean|force/);
  const src = fs.readFileSync(LEAN, 'utf8');
  const block = src.slice(src.indexOf("if (o.command === 'wait-finish')"), src.indexOf('return install(o);'));
  assert.match(block, /\.\.\.FINISH_ARGS\]/, 'the waiter spawns FINISH_ARGS');
  assert.equal((block.match(/spawnSync\(/g) ?? []).length, 1, 'and nothing else');
  assert.doesNotMatch(block, /uninstall|removeTools|removeAgents|rmSync/);
});

test('--uninstall stops a live waiter of ours and removes finisher.json', async (t) => {
  const root = tmp();
  const home = path.join(root, 'home');
  const dir = path.join(home, '.config', 'lean-agents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ version: '0.0.0', options: { agents: ['claude'] }, files: [], commands: [], pending: { since: '2026-12-23T00:00:00.000Z', steps: STEP } }));
  const token = 'tok-uninstall-test';
  fs.writeFileSync(path.join(dir, FINISHER_FILE), JSON.stringify({ status: 'starting', since: new Date().toISOString(), log: path.join(dir, 'x.log'), token }));
  const env = hermeticEnv(home, { LEAN_OPEN_PROCESSES: 'claude', LEAN_FINISHER_POLL_MS: '200' });
  const child = spawn(process.execPath, [LEAN, '--home', home, '--wait-finish', '--finisher-token', token], { env, stdio: 'ignore', windowsHide: true });
  const gone = new Promise((res) => child.on('exit', res));
  t.after(() => { try { child.kill(); } catch { /* gone */ } fs.rmSync(root, { recursive: true, force: true }); });
  assert.ok(waitFor(() => { try { return rec(dir).status === 'waiting' && rec(dir).pid === child.pid; } catch { return false; } }, 30_000), 'the waiter records itself');
  const r = spawnSync(process.execPath, [LEAN, '--home', home, '--uninstall', '--yes', '--no-exec'], { encoding: 'utf8', env, input: '' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /stopped the background check/, r.stderr);
  assert.equal(fs.existsSync(path.join(dir, FINISHER_FILE)), false);
  await gone;
  assert.equal(child.exitCode === 0 && child.signalCode === null, false, 'it was ended, not left to finish');
});

test('Claude Code reopened inside a --finish and closed before the next poll: it retries after the backoff, not before', async () => {
  const dir = tmp();
  try {
    const c = clock();
    const start = c.now();
    const at = [];
    let pending = STEP;
    const result = await waitAndFinish({
      dir, ...c, poll: 30_000, say: () => {},
      readPending: () => pending,
      listProcesses: () => [], // the same open set (none) before and after every --finish
      // The first two runs defer the step again (Claude Code was open at that moment); the third finishes it.
      runFinish: () => { at.push(c.now() - start); if (at.length === 3) pending = []; return { status: 0 }; },
    });
    assert.equal(result, 'done');
    assert.equal(at.length, 3);
    assert.equal(at[0], 0);
    assert.ok(at[1] >= RETRY_MS && at[1] < RETRY_MS + 30_000, `second run after the backoff, not before (${at[1]} ms)`);
    assert.ok(at[2] - at[1] >= 2 * RETRY_MS && at[2] - at[1] < 2 * RETRY_MS + 30_000, `the backoff grows (${at[2] - at[1]} ms)`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--uninstall is refused while the waiter runs a --finish, and the record is kept', async () => {
  const dir = tmp();
  try {
    let during;
    let pending = STEP;
    const result = await waitAndFinish({
      dir, ...clock(), say: () => {},
      readPending: () => pending,
      listProcesses: () => [],
      runFinish: () => { during = rec(dir).finishing; pending = []; return { status: 0 }; },
    });
    assert.equal(result, 'done');
    assert.equal(during, true, 'the record says a finish is running while it runs');
    assert.equal(rec(dir).finishing, undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const dir2 = tmp();
  try {
    fs.writeFileSync(path.join(dir2, FINISHER_FILE), JSON.stringify({ status: 'waiting', pid: process.pid, token: 'tok-busy', finishing: true, since: '2026-12-23T00:00:00.000Z' }));
    assert.equal(stopFinisher(dir2, { cmdline: () => '--wait-finish --finisher-token tok-busy', kill: () => assert.fail('not while it finishes') }), 'busy');
    assert.equal(fs.existsSync(path.join(dir2, FINISHER_FILE)), true);
  } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});
