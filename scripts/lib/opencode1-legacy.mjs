// What the OpenCode 1 side-by-side install of 1.2.x left behind after 2.0 retired it (#720): find it, and undo what the
// state.json `opencode1` record holds. The shims and the rc PATH block are in state.files, so fsops undoes those.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { envDir } from './system.mjs';
import { WIN_REMOVE_PATH } from './harness.mjs';

const MARK = 'managed by lean-agents: OpenCode 1.x on its own frozen copy of the data (#80); removed by --uninstall';
const BINARIES = ['opencode', 'opencode.exe'];

export const legacyRoot = (home) => path.join(envDir(home, 'XDG_DATA_HOME', path.join(home, '.local', 'share')), 'lean-agents', 'opencode1');

// Only a version folder directly inside the layout, holding the binary: a hand-edited state.json cannot point at anything else.
function ownBinary({ dir, binary } = {}, root) {
  if (typeof dir !== 'string' || typeof binary !== 'string') return false;
  return path.resolve(dir) === dir && path.dirname(dir) === root && !['data', 'state', 'config', 'bin'].includes(path.basename(dir).toLowerCase())
    && path.resolve(binary) === binary && path.dirname(binary) === dir && BINARIES.includes(path.basename(binary));
}

const list = (dir, fsx) => { try { return fsx.readdirSync(dir); } catch { return []; } };
const marked = (file, fsx) => { try { return fsx.readFileSync(file, 'utf8').includes(MARK); } catch { return false; } };

export function leftovers({ home, state, fsx = fs }) {
  const root = legacyRoot(home);
  const record = state?.opencode1 ?? null;
  const shims = ['opencode1', 'opencode1.cmd'].map((n) => path.join(root, 'bin', n)).filter((f) => marked(f, fsx));
  let copies = [];
  if (record) { if (ownBinary(record, root)) copies = [record.binary, record.dir]; }
  else copies = list(root, fsx).flatMap((v) => BINARIES.map((b) => path.join(root, v, b))).filter((b) => ownBinary({ dir: path.dirname(b), binary: b }, root));
  return { root, record, paths: [...copies.filter((p) => fsx.existsSync(p)), ...shims], pathEntry: !!record?.pathEntry };
}

// The folder goes in through the environment, so no quoting of a user path inside the script.
function removeFromUserPath(script, dir) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, LEAN_PATH_DIR: dir }, stdio: 'inherit' }).status === 0;
}

export function removeLeftovers(record, { home, platform = process.platform, runPs = removeFromUserPath }) {
  const root = legacyRoot(home);
  const bin = path.join(root, 'bin');
  const report = [];
  let failed = false;
  if (ownBinary(record, root) && fs.existsSync(record.binary)) {
    fs.rmSync(record.binary);
    report.push(['removed', record.binary]);
    try { fs.rmdirSync(record.dir); report.push(['removed', record.dir]); } catch { /* not empty: left */ }
  }
  // Normally state.files undoes the shims first; a pruned record must not leave them behind.
  for (const f of ['opencode1', 'opencode1.cmd'].map((n) => path.join(bin, n)).filter((f) => marked(f, fs))) { fs.rmSync(f); report.push(['removed', f]); }
  try { fs.rmdirSync(bin); report.push(['removed', bin]); } catch { /* absent or not empty */ }
  if (record.pathEntry && platform === 'win32' && record.binDir === bin) {
    if (runPs(`$ErrorActionPreference='Stop'; $d=$env:LEAN_PATH_DIR; ${WIN_REMOVE_PATH}`, bin)) report.push(['removed from user PATH', bin]);
    else { failed = true; report.push(['! not removed from user PATH', bin]); }
  }
  return { report, failed };
}
