// Minimal OpenCode 2 background-service detection and guard (stops a service only when our run started it).
import { execFileSync } from 'node:child_process';
import { sys32 } from './system.mjs';
import { redactText } from './redact.mjs';

const OPENCODE_RE = /^opencode(\.exe)?$/i;
export const opencodeRunning = (names) => names.some((n) => OPENCODE_RE.test(n.trim().split(/[\\/]/).pop()));

export const OPENCODE_RUNNING = "an opencode process is running: run 'opencode service stop' (safe: it stops only the background service) and close OpenCode windows, then run this again";
export const OPENCODE_RUNNING_INSIDE = "you are running inside OpenCode: close this OpenCode session, then run `lean-agents --update` from a terminal";
export const insideOpenCode = (env = process.env) => {
  const v = String(env?.OPENCODE ?? '').trim();
  return v !== '' && v !== '0';
};
export const OPENCODE_STOP_FAILED = '! lean-agents could not stop the OpenCode 2 background service its commands started: run `opencode service stop` by hand.';
export const opencodeRunningText = (env = process.env) => (insideOpenCode(env) ? OPENCODE_RUNNING_INSIDE : OPENCODE_RUNNING);

export function parseOpencodePids(out, win) {
  const pids = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line) continue;
    const m = win ? /^"([^"]*)","(\d+)"/.exec(line) : /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const pid = Number(win ? m[2] : m[1]);
    const name = (win ? m[1] : m[2]).trim().split(/[\\/]/).pop();
    if (OPENCODE_RE.test(name)) pids.push(pid);
  }
  return pids;
}

export function listProcesses(platform = process.platform) {
  const win = platform === 'win32';
  const out = execFileSync(win ? sys32('tasklist.exe') : 'ps', win ? ['/FO', 'CSV', '/NH'] : ['-A', '-o', 'comm='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split(/\r?\n/).map((l) => (win ? /^"([^"]*)"/.exec(l)?.[1] ?? '' : l)).filter(Boolean);
}

export function opencodePids(platform = process.platform) {
  const win = platform === 'win32';
  return parseOpencodePids(execFileSync(win ? sys32('tasklist.exe') : 'ps', win ? ['/FO', 'CSV', '/NH'] : ['-A', '-o', 'pid=,comm='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }), win);
}

export function serviceStopRow({ before, agents = [], pids = opencodePids }) {
  if (!(before instanceof Set) || !agents.includes('opencode-v2')) return null;
  let after;
  try { after = new Set(pids()); } catch { return null; }
  const started = [...after].filter((p) => !before.has(p));
  return !before.size && started.length ? { desc: 'stop the OpenCode 2 background service that lean-agents started', run: [['opencode', 'service', 'stop']] } : null;
}

export function serviceGuard({ agents = [], pids = opencodePids } = {}) {
  if (!agents.includes('opencode-v2')) return { stop() {} };
  let before = null;
  try { before = new Set(pids()); } catch { /* cannot list: never stop what may be the user's */ }
  return {
    stop(run, say = console.log) {
      const row = serviceStopRow({ before, agents, pids });
      if (row && !run(row.run[0])?.ok) say(OPENCODE_STOP_FAILED);
    },
  };
}

export const touchesOpenCode = (c) => !c.filesOnly && (c.opencode === true || String(c.agent ?? '').startsWith('opencode'));
export const deferredStep = ({ tool, desc, file }, home) => ({ tool, desc: redactText(desc, { home }), ...(file && { file }) });
export function runningBlocker(commands, list = listProcesses, env = process.env) {
  if (!commands.some(touchesOpenCode)) return null;
  let names;
  try { names = list(); } catch (e) { return `cannot list the running processes (${String(e.message).split('\n')[0]}): not safe to update OpenCode; close it, then run this again`; }
  return opencodeRunning(names) ? opencodeRunningText(env) : null;
}
// --update defers OpenCode's steps when OpenCode is open, inside this session or in another window. `blocker` is
// runningBlocker's answer; `saw` lists the processes when no step needed that. A process list that cannot be read
// (runningBlocker's other text) is not "open": that run is still refused.
export const opencodeDefers = (blocker, saw, env = process.env) => (blocker ? blocker === opencodeRunningText(env) : saw());
