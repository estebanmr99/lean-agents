// #919: Serena runs from one pinned `uv tool install` instead of `uvx` per session (no resident uv.exe), and starts with no
// project, so its language servers start only when an agent calls `activate_project`. Measured on Windows (temp HOME,
// 2026-12-24): uvx + --project-from-cwd ~333 MB private per session, installed ~247 MB, installed with no project 89 MB.
import fs from 'node:fs';
import path from 'node:path';
import { PINS, gitSpec } from './pins.mjs';

// The uv tool name of oraios/serena (`uv tool list` after `uv tool install git+https://github.com/oraios/serena@<sha>`,
// uv 0.13.13, 2026-12-24): it installs `serena`, `serena-agent` and `serena-hooks`, and `uv tool uninstall` takes this name.
export const PACKAGE = 'serena-agent';

// uv's tool bin dir: UV_TOOL_BIN_DIR, then XDG_BIN_HOME, then ~/.local/bin on every platform (`uv tool dir --bin`). A HOME that
// is not the real one (tests, CI) ignores the caller's variables, so nothing lands outside it.
export function serenaBinDir(home, { env = process.env, realHome = true } = {}) {
  return (realHome && (env.UV_TOOL_BIN_DIR || env.XDG_BIN_HOME)) || path.join(home, '.local', 'bin');
}
export const serenaBin = (home, { env = process.env, realHome = true, platform = process.platform } = {}) =>
  path.join(serenaBinDir(home, { env, realHome }), platform === 'win32' ? 'serena.exe' : 'serena');

// `--context <ctx>` right after `start-mcp-server`, for the launch and for each legacy shape it replaces.
export const withContext = (cmd, ctx) => {
  const i = cmd.indexOf('start-mcp-server');
  return i === -1 ? [...cmd] : [...cmd.slice(0, i + 1), '--context', ctx, ...cmd.slice(i + 1)];
};

// #919 doctor row: the Serena servers running now, each with what it started (uv, Python, language servers). `procs` is
// [{ pid, ppid, kb, cmd }]; a root is a `serena ... start-mcp-server` process whose parent is not one, so a uvx launcher and
// the serena it starts count once. Returns [{ pid, mb }].
const serenaLaunch = (cmd = '') => /serena/i.test(cmd) && /start-mcp-server/.test(cmd);
export function serenaTrees(procs) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const kids = new Map();
  for (const p of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const kb = (p, seen) => (seen.has(p.pid) ? 0 : (seen.add(p.pid), p.kb + (kids.get(p.pid) ?? []).reduce((n, c) => n + kb(c, seen), 0)));
  return procs.filter((p) => serenaLaunch(p.cmd) && !serenaLaunch(byPid.get(p.ppid)?.cmd))
    .map((r) => ({ pid: r.pid, mb: Math.round(kb(r, new Set()) / 1024) }));
}
// pid, parent, memory in KB and command line of every process: private bytes on Windows (CIM), RSS elsewhere (ps).
// `run(argv, timeout)` is doctor's probe; an empty list when it fails.
export function processTable(run, platform = process.platform) {
  const win = platform === 'win32';
  const r = win
    ? run(['powershell', '-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "{0}`t{1}`t{2}`t{3}" -f $_.ProcessId, $_.ParentProcessId, [int64]($_.PrivatePageCount / 1024), $_.CommandLine }'], 30000)
    : run(['ps', '-axo', 'pid=,ppid=,rss=,command='], 15000);
  if (!r?.ok) return [];
  return r.out.split(/\r?\n/).map((l) => (win ? l.split('\t') : l.trim().split(/\s+/)))
    .filter((f) => f.length >= 3 && /^\d+$/.test(f[0]))
    .map((f) => ({ pid: Number(f[0]), ppid: Number(f[1]), kb: Number(f[2]) || 0, cmd: (win ? f.slice(3).join('\t') : f.slice(3).join(' ')) }));
}

// The env that keeps uv on the bin dir the MCP entries point at, and inside a temp HOME also its tool dir.
export const uvToolEnv = (home, { env = process.env, realHome = true } = {}) =>
  ({ UV_TOOL_BIN_DIR: serenaBinDir(home, { env, realHome }), ...(!realHome && { UV_TOOL_DIR: path.join(home, '.local', 'share', 'uv', 'tools') }) });

// The install step, planned after the uv prereq. A Serena that state.json does not credit to lean is the user's: a binary at
// the bin path, or `serena-agent` in `uv tool list` (`listed`, which also finds a copy under another bin dir). Then there is
// no step, nothing installed over it and nothing undone. lean's copy is skipped while it is there (`skipIfExists`, which a
// moved pin overrides in lean.mjs); only lean's own copy is reinstalled with `--force`.
export function serenaInstallStep({ home, env = process.env, realHome = true, platform = process.platform, mine = false, listed = false, exists = fs.existsSync }) {
  const bin = serenaBin(home, { env, realHome, platform });
  if ((exists(bin) || listed) && !mine) return null;
  const uvEnv = uvToolEnv(home, { env, realHome });
  return {
    tool: 'serena',
    owner: 'lean',
    desc: `install serena ${PINS.serena.version}`,
    run: [['uv', 'tool', 'install', '--python', '3.13', ...(mine ? ['--force'] : []), gitSpec('serena')]],
    undo: [['uv', 'tool', 'uninstall', PACKAGE]],
    env: uvEnv,
    skipIfExists: bin,
  };
}
