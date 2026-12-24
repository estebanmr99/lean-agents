// #839 fix round 3: the planner never claims a copy lean-agents did not install, and never reinstalls one it did while its pin
// holds. Every run is a --dry-run (exec on, so prerequisite steps are planned) in a temp HOME, with stubs on PATH only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// A folder with a stub for each named tool that answers --version with `version`.
function stubs(names, version) {
  const dir = tmp('lean-839-planner-bin-');
  for (const n of names) {
    if (WIN) fs.writeFileSync(path.join(dir, `${n}.cmd`), `@echo ${n} ${version}\r\n`);
    else fs.writeFileSync(path.join(dir, n), `#!/bin/sh\necho "${n} ${version}"\n`, { mode: 0o755 });
  }
  return dir;
}

// Node's own folder on PATH, then the system tools: the host's rtk, context-mode and brew stay out of view.
function run(home, bin, args, extra = {}) {
  const env = hermeticEnv(home, { PATH: bin, npm_config_prefix: path.join(home, '.npm-global'), npm_config_cache: path.join(home, '.npm'), NVM_HOME: '', NVM_DIR: path.join(home, '.nvm'), LEAN_AGENTS_NODE: TOOL_NODE, OPENCODE: '', ...extra });
  return spawnSync(process.execPath, [LEAN, '--home', home, '--yes', ...args], { encoding: 'utf8', env, timeout: 180000 });
}
const PLAN = ['--agents', 'claude', '--tools', 'rtk,context-mode', '--no-gh', '--no-bun', '--profile', 'none', '--no-mcp'];
const installs = (r) => JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).commands.filter((c) => /^install (rtk|context-mode)/.test(c.desc));

test('an rtk and a context-mode the user installed are skipped: no install step, so no undo either', () => {
  const home = tmp('lean-839-planner-');
  const r = run(home, stubs(['rtk', 'context-mode'], PINS.rtk.version), ['--dry-run', '--json', ...PLAN]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(installs(r).map((c) => c.desc), []);
});

// Real run (every package manager is a stub that logs its argv): the copy lean-agents installed stays, whatever is planned.
test('a copy lean-agents installed, still at its pin, is not installed or undone by --update', { skip: WIN && 'POSIX stubs' }, () => {
  const home = tmp('lean-839-planner-');
  const log = path.join(home, 'pm.log');
  const bin = stubs(['rtk', 'context-mode'], PINS.rtk.version);
  for (const pm of ['brew', 'npm', 'npx']) fs.writeFileSync(path.join(bin, pm), `#!/bin/sh\necho "${pm} $*" >> '${log}'\nexit 0\n`, { mode: 0o755 });
  // Both copies are on PATH (stubs); only state.json says lean-agents installed them.
  assert.equal(run(home, bin, ['--no-exec', ...PLAN]).status, 0);
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  // The records this engine writes for a copy it installed: owner mark, install desc and an undo.
  st.commands = [
    ...(st.commands ?? []).filter((c) => !/^install (rtk|context-mode)/.test(c.desc)),
    { tool: 'rtk', desc: `install rtk ${PINS.rtk.version}`, ok: true, owner: 'lean', undo: [['brew', 'uninstall', 'rtk']] },
    { tool: 'context-mode', desc: 'install context-mode', ok: true, owner: 'lean', undo: [['npm', 'uninstall', '-g', 'context-mode']] },
  ];
  fs.writeFileSync(file, JSON.stringify(st));
  run(home, bin, ['--update', ...PLAN]);
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  assert.doesNotMatch(calls, /(brew|npm) (install|uninstall)/, calls);
});

// Only the owned tools are compared with their pin: uvx's own version is not Serena's (#919: Serena's own binary is).
test('--doctor compares only rtk and context-mode with their pins, never uvx with Serena', { skip: WIN && 'POSIX stubs' }, () => {
  const home = tmp('lean-839-planner-');
  const bin = stubs(['uvx'], '0.1.0');
  assert.equal(run(home, bin, ['--no-exec', '--agents', 'claude', '--tools', 'serena', '--no-gh', '--no-bun', '--profile', 'none']).status, 0);
  // #919: Serena's row reads lean's uv tool copy (~/.local/bin/serena) against the pin; uvx (0.1.0 here) has no row.
  const serena = path.join(home, '.local', 'bin', 'serena');
  fs.mkdirSync(path.dirname(serena), { recursive: true });
  fs.writeFileSync(serena, `#!/bin/sh\necho "serena ${PINS.serena.version.replace(/^v/, '')}"\n`, { mode: 0o755 });
  const r = run(home, bin, ['--doctor', '--json', '--no-mcp']);
  const rows = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).rows;
  assert.equal(rows.find((x) => x.item === 'uvx on PATH'), undefined, JSON.stringify(rows.map((x) => x.item)));
  const row = rows.find((x) => x.item === 'serena (uv tool)');
  assert.ok(row, JSON.stringify(rows.map((x) => x.item)));
  assert.equal(row.status, 'ok', JSON.stringify(row));
});
