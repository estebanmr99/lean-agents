// #839 fix 1: rtk is installed by the package managers lean already uses (brew on macOS, a version-pinned winget manifest
// on Windows), never by a custom release-archive script; its undo is recorded only when rtk was missing first.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS, npmSpec } from '../scripts/lib/pins.mjs';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';
import { ownedToolStep } from '../scripts/lib/owned-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// Every command an install step could run, flattened to argv lists.
const cmds = (c) => [c.run, c.undo, c.refresh].filter(Boolean).flat();

test('rtk install is brew on macOS and the pinned winget manifest on Windows, and no step runs a shell', () => {
  const mac = ownedToolStep('rtk', { pin: PINS.rtk, platform: 'darwin' });
  assert.deepEqual(mac.run, [['brew', 'install', 'rtk']]);
  assert.deepEqual(mac.undo, [['brew', 'uninstall', 'rtk']]);
  assert.equal(mac.owner, 'lean');
  const win = ownedToolStep('rtk', { pin: PINS.rtk, platform: 'win32' });
  assert.deepEqual(win.run[0].slice(0, 6), ['winget', 'install', '--id', 'rtk-ai.rtk', '--version', '1.3.0']);
  assert.ok(win.run[0].includes('-e'));
  assert.deepEqual(win.undo, [['winget', 'uninstall', '--id', 'rtk-ai.rtk', '-e']]);
  for (const argv of [...cmds(mac), ...cmds(win)]) assert.ok(!['bash', 'sh', 'powershell', 'cmd'].includes(argv[0]), argv.join(' '));
});

// A step is a user copy (never run, never undone) once rtk/context-mode is already on PATH: lean-agents only owns what it installed.
test('a copy already on PATH is the user\'s: no install and no undo', () => {
  const onPath = ownedToolStep('rtk', { pin: PINS.rtk, platform: 'darwin', installed: '1.3.0' });
  assert.equal(onPath.owner, 'user');
  assert.equal(onPath.run, undefined);
  assert.equal(onPath.undo, undefined);
});

// A temp bin holding only this Node's binary (a symlink; a copy on Windows, where a link needs a privilege): the host's own
// Node folder, with whatever global tools sit beside it, never reaches PATH.
function nodeBin(prefix) {
  const bin = tmp(prefix);
  const node = path.join(bin, WIN ? 'node.exe' : 'node');
  if (WIN) fs.copyFileSync(process.execPath, node);
  else fs.symlinkSync(fs.realpathSync(process.execPath), node);
  return bin;
}
const sysPath = () => (WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin']);

// A PATH with this Node and the system tools, and no rtk on it. `emptyPath({ brew: true })` adds a fake brew (or winget.cmd on
// Windows) so a planned install can run offline.
function emptyPath({ brew = false } = {}) {
  const bin = nodeBin('lean-fix1-bin-');
  if (brew) {
    if (WIN) fs.writeFileSync(path.join(bin, 'winget.cmd'), '@exit /b 0\r\n');
    else fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  return [bin, ...sysPath()].join(path.delimiter);
}

test('the engine plans rtk through the package manager only, never a shell or a downloaded archive', () => {
  const home = tmp('lean-fix1-run-');
  const env = hermeticEnv(tempRoot(), { PATH: emptyPath(), HOMEBREW_PREFIX: '/nonexistent-brew' });
  const args = ['--home', home, '--dry-run', '--json', '--yes', '--agents', 'claude', '--tools', 'rtk', '--no-gh', '--no-bun', '--profile', 'none'];
  const r = spawnSync(process.execPath, [LEAN, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const steps = JSON.parse(r.stdout).commands.filter((c) => c.tool === 'rtk');
  const install = steps.find((c) => c.desc === `install rtk ${PINS.rtk.version}`);
  assert.ok(install, JSON.stringify(steps.map((c) => c.desc)));
  const argv = install.run[0];
  if (WIN) assert.deepEqual(argv.slice(0, 6), ['winget', 'install', '--id', 'rtk-ai.rtk', '--version', '1.3.0']);
  else assert.deepEqual(argv, ['brew', 'install', 'rtk']);
  for (const c of steps) for (const a of cmds(c)) {
    assert.ok(!['bash', 'sh'].includes(a[0]), `${c.desc}: ${a.join(' ')}`);
    assert.ok(!/rtk-aarch64|rtk-x86_64|\.tar\.gz|releases\/download/.test(a.join(' ')), `${c.desc}: ${a.join(' ')}`);
  }
});

// With the active Node above context-mode's floor there is no tool Node: the step is `npm install -g` at the pin
// through the `npm` on PATH. Hermetic: a temp HOME with its own NVM_DIR, the Node the engine plans for
// pinned by LEAN_AGENTS_NODE, a temp bin with only this Node's binary on PATH and no copy of context-mode or rtk anywhere on it.
test('a context-mode step is npm install -g at the pin when the active Node needs no tool Node', () => {
  const home = tmp('lean-fix1-cm-');
  const prefix = path.join(home, '.npm-global');
  const env = hermeticEnv(home, { NVM_HOME: '', NVM_DIR: path.join(home, '.nvm'), npm_config_prefix: prefix, NPM_CONFIG_PREFIX: prefix, npm_config_cache: path.join(home, '.npm'), LEAN_AGENTS_NODE: TOOL_NODE });
  const args = ['--home', home, '--dry-run', '--json', '--yes', '--agents', 'claude', '--tools', 'context-mode', '--no-gh', '--no-bun', '--profile', 'none'];
  const r = spawnSync(process.execPath, [LEAN, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, String(r.stderr));
  const step = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).commands.find((c) => c.tool === 'context-mode' && /^install context-mode/.test(c.desc));
  assert.ok(step, r.stdout);
  assert.deepEqual(step.run, [['npm', 'install', '-g', npmSpec('context-mode')]]);
});
