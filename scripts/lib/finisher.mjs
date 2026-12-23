// After an --update that left steps for an open agent (`pending` in state.json), a background process waits until those
// agents are closed and runs `lean-agents --update --finish --yes` itself, so the lean-update skill works from inside any
// agent. Its record is `finisher.json` next to state.json (state.json stays the engine's own file); --doctor reads it.
//
// It checks again before every attempt: an agent reopened while it waited only means another wait (the --finish run
// defers again if it is open at that moment). It gives up after LIMIT_MS, never runs a second copy, and stops when
// `pending` is gone (the user ran --finish by hand). Its output goes to a log file, because nobody watches it.
//
// VERIFY on the owner's Mac and Windows PC: that the detached process outlives the agent that started the update
// (closing Claude Code, VS Code or Cursor may end the processes it started on Windows), and that endpoint security
// software does not stop or flag it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { openAgents } from './open-agents.mjs';
import { opencodeRunning } from './opencode-service.mjs';
import { writePrivateAtomic } from './fsops.mjs';

export const LIMIT_MS = 24 * 60 * 60 * 1000;
export const POLL_MS = 30 * 1000;
export const FINISHER_FILE = 'finisher.json';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => writePrivateAtomic(f, `${JSON.stringify(v, null, 2)}\n`);
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// The agents a pending list still waits on that have a process open now. Old records with no `agent` are OpenCode's.
export function stillOpen(steps, names) {
  const ids = [...new Set(steps.map((s) => s.agent || 'opencode-v2'))];
  return ids.filter((a) => (a === 'opencode-v2' ? opencodeRunning(names) : openAgents(names, [a]).length > 0));
}

// Start one detached waiter unless one is already running. Returns what it did, for the run's last line.
export function startFinisher({ dir, script, home, node = process.execPath, env = process.env, now = Date.now(), spawnFn = spawn }) {
  const file = path.join(dir, FINISHER_FILE);
  const prior = readJson(file);
  if (prior?.status === 'waiting' && prior.pid && alive(prior.pid)) return { started: false, pid: prior.pid };
  if (prior?.status === 'starting' && Date.now() - Date.parse(prior.since) < 60 * 1000) return { started: false };
  const log = path.join(dir, 'logs', `finish-${new Date(now).toISOString().replace(/[:.]/g, '-')}.log`);
  fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  // Written before the spawn: the waiter keeps `log` and `since` and adds its own pid, so a quick waiter that is already
  // done is never overwritten by a later `waiting` record from here.
  writeJson(file, { status: 'starting', since: new Date(now).toISOString(), log });
  const out = fs.openSync(log, 'a', 0o600);
  const child = spawnFn(node, [script, '--home', home, '--wait-finish'], { detached: true, stdio: ['ignore', out, out], windowsHide: true, env });
  fs.closeSync(out);
  child.unref?.();
  return { started: true, pid: child.pid, log };
}

// The waiter's loop, with every effect passed in so tests drive it without real processes or real time.
export async function waitAndFinish({ dir, readPending, listProcesses, runFinish, sleep, now = Date.now, limit = LIMIT_MS, poll = POLL_MS, say = console.log }) {
  const file = path.join(dir, FINISHER_FILE);
  const start = now();
  const record = (status, extra = {}) => writeJson(file, { ...(readJson(file) ?? {}), status, pid: process.pid, updatedAt: new Date(now()).toISOString(), ...extra });
  record('waiting', { since: readJson(file)?.since ?? new Date(start).toISOString() });
  for (;;) {
    const steps = readPending();
    if (!steps?.length) { say('nothing pending: done'); record('done'); return 'done'; }
    if (now() - start >= limit) { say(`gave up after ${Math.round(limit / 3600000)} h: ${steps.length} step(s) still pending; run lean-agents --update --finish`); record('expired', { steps: steps.length }); return 'expired'; }
    let open;
    try { open = stillOpen(steps, listProcesses()); } catch (e) { say(`cannot list the running processes (${String(e.message).split('\n')[0]}): waiting`); open = ['unknown']; }
    if (!open.length) {
      say(`${new Date(now()).toISOString()} the agents are closed: running lean-agents --update --finish --yes`);
      const r = runFinish();
      say(r.output ?? '');
      if (r.status !== 0) { say(`--update --finish failed (exit ${r.status})`); record('failed', { exit: r.status }); return 'failed'; }
      // A step may have been deferred again (the agent was reopened at that moment): loop and wait for it.
      if (!readPending()?.length) { record('done'); return 'done'; }
    }
    await sleep(poll);
  }
}

// One line for --doctor, or null when there is nothing to say.
export function finisherRow(dir) {
  const f = readJson(path.join(dir, FINISHER_FILE));
  if (!f) return null;
  if (f.status === 'starting') return { status: 'note', detail: `starting (${String(f.since).slice(0, 16).replace('T', ' ')}); log: ${f.log}` };
  if (f.status === 'waiting') return f.pid && alive(f.pid)
    ? { status: 'note', detail: `waiting since ${String(f.since).slice(0, 16).replace('T', ' ')} for the open agents to close, then it runs --update --finish; log: ${f.log}` }
    : { status: 'warn', detail: `stopped before it finished (the computer restarted or the process was ended); run lean-agents --update --finish. log: ${f.log}` };
  if (f.status === 'failed') return { status: 'warn', detail: `--update --finish failed in the background (exit ${f.exit}); see ${f.log}, then run lean-agents --update --finish` };
  if (f.status === 'expired') return { status: 'warn', detail: `gave up after 24 h with steps still pending; run lean-agents --update --finish. log: ${f.log}` };
  return null;
}
