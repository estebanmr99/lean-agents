// After an --update that left steps for an open agent (`pending` in state.json), a background process waits until those
// agents are closed and runs `lean-agents --update --finish --yes` itself, so the lean-update skill works from inside any
// agent. Its record is `finisher.json` next to state.json (state.json stays the engine's own file); --doctor reads it.
//
// It checks again before every attempt: an agent reopened while it waited only means another wait (the --finish run
// defers again if it is open at that moment). It gives up after LIMIT_MS, never runs a second copy, and stops when
// `pending` is gone (the user ran --finish by hand). Its output goes to a log file, because nobody watches it.
//
// Unattended, it runs only FINISH_ARGS: the saved --update with the steps it deferred, never --uninstall, --remove-tools,
// --remove-agents or a removal of user data. It is ours only while its command line carries the record's token (a pid
// reused after a restart does not), and it stops by itself once finisher.json is gone or names another waiter
// (--uninstall removes it, and stops a verified waiter at once).
//
// VERIFY on the owner's Mac and Windows PC: that the detached process outlives the agent that started the update
// (closing Claude Code, VS Code or Cursor may end the processes it started on Windows), and that endpoint security
// software does not stop or flag it.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { openAgents } from './open-agents.mjs';
import { opencodeRunning } from './opencode-service.mjs';
import { writePrivateAtomic } from './fsops.mjs';
import { sys32 } from './system.mjs';

export const LIMIT_MS = 24 * 60 * 60 * 1000;
export const POLL_MS = 30 * 1000;
// After a --finish that left the same steps pending, the next try with the same agents open waits this long, doubling
// up to RETRY_MAX_MS (an agent reopened and closed between two polls changes nothing the waiter can see).
export const RETRY_MS = 10 * 60 * 1000;
export const RETRY_MAX_MS = 2 * 60 * 60 * 1000;
export const FINISHER_FILE = 'finisher.json';
// The only command the waiter runs.
export const FINISH_ARGS = ['--update', '--finish', '--yes', '--no-finisher'];

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => writePrivateAtomic(f, `${JSON.stringify(v, null, 2)}\n`);
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// A process's command line, or null where it cannot be read (gone, another user's, no ps or PowerShell).
export function commandLine(pid, platform = process.platform) {
  try {
    if (platform === 'linux') return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() || null;
    const out = platform === 'win32'
      ? execFileSync(sys32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 45000 })
      : execFileSync('ps', ['-o', 'command=', '-p', String(Number(pid))], { encoding: 'utf8', timeout: 15000 });
    return out.trim() || null;
  } catch { return null; }
}

// Whether the recorded waiter still runs (`live`) and is verifiably ours (`verified`: its command line carries the token).
// Where the command line cannot be read, a heartbeat newer than three polls counts as live but never as verified.
export function ownWaiter(rec, { isAlive = alive, cmdline = commandLine, now = Date.now(), poll = POLL_MS } = {}) {
  if (!rec?.pid || !rec.token || !isAlive(rec.pid)) return { live: false, verified: false };
  const cmd = cmdline(rec.pid);
  if (cmd !== null) { const ok = cmd.includes('--wait-finish') && cmd.includes(rec.token); return { live: ok, verified: ok }; }
  return { live: now - Date.parse(rec.updatedAt ?? rec.since) < 3 * poll, verified: false };
}

// --uninstall: remove the record (the waiter stops at its next check) and end the waiter now when it is verifiably ours.
export function stopFinisher(dir, { kill = (pid) => process.kill(pid), ...deps } = {}) {
  const file = path.join(dir, FINISHER_FILE);
  const rec = readJson(file);
  // Checked while the record still exists: once it is gone the waiter may exit before its command line is read.
  const w = rec && ['starting', 'waiting'].includes(rec.status) ? ownWaiter(rec, deps) : null;
  // A --finish child of the waiter is running now: ending the waiter would not end it, and it could write after the undo.
  if (w?.live && rec.finishing) return 'busy';
  fs.rmSync(file, { force: true });
  if (!w) return 'none';
  if (w.verified) { try { kill(rec.pid); return 'stopped'; } catch { /* ended meanwhile */ } }
  return w.live ? 'left' : 'none';
}

// The agents a pending list still waits on that have a process open now. Old records with no `agent` are OpenCode's.
export function stillOpen(steps, names) {
  const ids = [...new Set(steps.map((s) => s.agent || 'opencode-v2'))];
  return ids.filter((a) => (a === 'opencode-v2' ? opencodeRunning(names) : openAgents(names, [a]).length > 0));
}

// Start one detached waiter unless one is already running. Returns what it did, for the run's last line.
export function startFinisher({ dir, script, home, node = process.execPath, env = process.env, now = Date.now(), spawnFn = spawn, owner = {} }) {
  const file = path.join(dir, FINISHER_FILE);
  const prior = readJson(file);
  if (prior?.status === 'waiting' && ownWaiter(prior, owner).live) return { started: false, pid: prior.pid };
  if (prior?.status === 'starting' && Date.now() - Date.parse(prior.since) < 60 * 1000) return { started: false };
  const log = path.join(dir, 'logs', `finish-${new Date(now).toISOString().replace(/[:.]/g, '-')}.log`);
  fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  // Written before the spawn: the waiter keeps `log` and `since` and adds its own pid, so a quick waiter that is already
  // done is never overwritten by a later `waiting` record from here.
  const token = randomUUID();
  writeJson(file, { status: 'starting', since: new Date(now).toISOString(), log, token });
  const out = fs.openSync(log, 'a', 0o600);
  const child = spawnFn(node, [script, '--home', home, '--wait-finish', '--finisher-token', token], { detached: true, stdio: ['ignore', out, out], windowsHide: true, env });
  fs.closeSync(out);
  child.unref?.();
  return { started: true, pid: child.pid, log };
}

// The waiter's loop, with every effect passed in so tests drive it without real processes or real time.
// `token` is the one startFinisher passed; a waiter started by hand (no token) owns a record that has none.
export async function waitAndFinish({ dir, token, readPending, listProcesses, runFinish, sleep, now = Date.now, limit = LIMIT_MS, poll = POLL_MS, retry = RETRY_MS, say = console.log }) {
  const file = path.join(dir, FINISHER_FILE);
  const start = now();
  const record = (status, extra = {}) => mine() && writeJson(file, { ...(readJson(file) ?? {}), status, pid: process.pid, updatedAt: new Date(now()).toISOString(), ...extra });
  // Gone (--uninstall) or replaced by a newer waiter: this one stops and writes nothing. A waiter started by hand (no
  // token) owns a record that has none, and creates it.
  function mine() { const r = readJson(file); return token ? r?.token === token : !r?.token; }
  const sig = (steps) => JSON.stringify(steps.map((s) => `${s.agent ?? ''}|${s.desc}`).sort());
  let stuck = null; // the open agents when a --finish left the same steps pending: no retry until that set changes
  let lastRun = 0; // ...or until `backoff` has passed since that run
  let backoff = retry;
  if (token && !mine()) { say('finisher.json was removed or names another waiter: stopping'); return 'stopped'; }
  record('waiting', { since: readJson(file)?.since ?? new Date(start).toISOString() });
  for (;;) {
    if (!mine()) { say('finisher.json was removed or names another waiter: stopping'); return 'stopped'; }
    const steps = readPending();
    if (!steps?.length) { say('nothing pending: done'); record('done'); return 'done'; }
    if (now() - start >= limit) { say(`gave up after ${Math.round(limit / 3600000)} h: ${steps.length} step(s) still pending; run lean-agents --update --finish`); record('expired', { steps: steps.length }); return 'expired'; }
    let open;
    try { open = stillOpen(steps, listProcesses()); } catch (e) { say(`cannot list the running processes (${String(e.message).split('\n')[0]}): waiting`); open = ['unknown']; }
    const openKey = JSON.stringify([...open].sort());
    if (stuck !== null && openKey !== stuck) { stuck = null; backoff = retry; record('waiting', { attention: undefined }); }
    if (!open.length && (stuck === null || now() - lastRun >= backoff)) {
      lastRun = now();
      record('waiting', { finishing: true }); // --uninstall refuses while this child may still write files
      say(`${new Date(now()).toISOString()} the agents are closed: running lean-agents ${FINISH_ARGS.join(' ')}`);
      const r = runFinish();
      record('waiting', { finishing: undefined });
      say(r.output ?? '');
      if (!mine()) { say('finisher.json was removed or names another waiter: stopping'); return 'stopped'; }
      if (r.status !== 0) { say(`--update --finish failed (exit ${r.status})`); record('failed', { exit: r.status }); return 'failed'; }
      const left = readPending() ?? [];
      if (!left.length) { record('done'); return 'done'; }
      // The same steps are still pending: an agent was reopened at that moment, or something keeps deferring them. Wait
      // until an agent opens or closes instead of running --finish every poll.
      if (sig(left) !== sig(steps)) { stuck = null; backoff = retry; }
      else {
        if (stuck !== null) backoff = Math.min(backoff * 2, RETRY_MAX_MS);
        stuck = openKey;
        say(`--update --finish left the same ${left.length} step(s) pending: next try when an agent opens or closes, or in ${Math.round(backoff / 60000)} min`);
        record('waiting', { attention: left.length });
      }
    }
    record('waiting'); // heartbeat, for a pid whose command line cannot be read
    await sleep(poll);
  }
}

// One line for --doctor, or null when there is nothing to say.
export function finisherRow(dir, owner = {}) {
  const f = readJson(path.join(dir, FINISHER_FILE));
  if (!f) return null;
  if (f.status === 'starting') return { status: 'note', detail: `starting (${String(f.since).slice(0, 16).replace('T', ' ')}); log: ${f.log}` };
  if (f.status === 'waiting' && f.attention && ownWaiter(f, owner).live) return { status: 'warn', detail: `needs attention: --update --finish left the same ${f.attention} step(s) pending although the agents they wait on were closed; run lean-agents --update --finish to see why. log: ${f.log}` };
  if (f.status === 'waiting') return ownWaiter(f, owner).live
    ? { status: 'note', detail: `waiting since ${String(f.since).slice(0, 16).replace('T', ' ')} for the open agents to close, then it runs --update --finish; log: ${f.log}` }
    : { status: 'warn', detail: `stopped before it finished (the computer restarted or the process was ended); run lean-agents --update --finish. log: ${f.log}` };
  if (f.status === 'failed') return { status: 'warn', detail: `--update --finish failed in the background (exit ${f.exit}); see ${f.log}, then run lean-agents --update --finish` };
  if (f.status === 'expired') return { status: 'warn', detail: `gave up after 24 h with steps still pending; run lean-agents --update --finish. log: ${f.log}` };
  return null;
}
