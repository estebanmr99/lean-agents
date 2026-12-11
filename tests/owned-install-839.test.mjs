// #839 fix 1: rtk is installed by the package managers lean already uses (brew on macOS, a version-pinned winget manifest
// on Windows), never by a custom release-archive script; its undo is recorded only when rtk was missing first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS, npmSpec } from '../scripts/lib/pins.mjs';
import { ownedToolStep } from '../scripts/lib/owned-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const slash = (p) => p.replaceAll('\\', '/');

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

// A PATH with this Node (answering --version) and the system tools, and no rtk on it. `emptyPath({ brew: true })` adds a fake
// brew (or winget.cmd on Windows) so a planned install can run offline.
function emptyPath({ brew = false } = {}) {
  const bin = tmp('lean-fix1-bin-');
  const node = path.join(bin, WIN ? 'node.exe' : 'node');
  // --doctor asks for this Node's version, and the engine finds the npm client under it: that is what the plan must name.
  const body = WIN ? `@echo off\r\nif "%~1"=="--version" (echo ${process.version})\r\nexit /b 0\r\n` : `#!/bin/sh\n[ "$1" = "--version" ] && echo "${process.version}"\nexit 0\n`;
  fs.writeFileSync(node, body, { mode: 0o755 });
  if (brew) {
    if (WIN) fs.writeFileSync(path.join(bin, 'winget.cmd'), '@exit /b 0\r\n');
    else fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  return [bin, ...(WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(path.delimiter);
}

test('the engine plans rtk through the package manager only, never a shell or a downloaded archive', () => {
  const home = tmp('lean-fix1-run-');
  const env = { ...process.env, PATH: emptyPath(), HOMEBREW_PREFIX: '/nonexistent-brew' };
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

// The CI failure this pins down: the context-mode uninstall ran the npm script next to `node` (on Windows the Cygwin shell
// script, not JS) as if it were npm-cli.js, so the undo silently removed nothing. The engine runs `node <npm-cli.js>` from
// its own `node_modules`, looking under this Node first; a shell `npm` beside it must never be named instead.
test('a context-mode step runs node on an npm-cli.js, never on a shell npm script', () => {
  const home = tmp('lean-fix1-cm-');
  const bin = tmp('lean-fix1-cm-bin-');
  // A shell `npm` first on PATH: `spawnFor` would reach it by name, which is the bug.
  const shellNpm = path.join(bin, WIN ? 'npm' : 'npm');
  fs.writeFileSync(shellNpm, WIN ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  if (WIN) fs.writeFileSync(path.join(bin, 'npm.cmd'), '@exit /b 0\r\n');
  // LEAN_AGENTS_NODE is the version the engine verifies (a real `node --version` prints a `v`): any Node the floor accepts.
  // No nvm: a CI runner has one under %NVM_HOME%, and it would answer for context-mode with its own Node.
  const env = { ...process.env, PATH: [bin, ...(WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'])].join(path.delimiter), NVM_HOME: '', NVM_DIR: '', LEAN_AGENTS_NODE: 'v24.15.0' };
  const args = ['--home', home, '--dry-run', '--json', '--yes', '--agents', 'claude', '--tools', 'context-mode', '--no-gh', '--no-bun', '--profile', 'none'];
  const r = spawnSync(process.execPath, [LEAN, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const step = JSON.parse(r.stdout).commands.find((c) => c.tool === 'context-mode' && /^install context-mode/.test(c.desc));
  assert.ok(step, r.stdout);
  const install = step.run[0];
  // This engine's own `node_modules` first, then the Node's lib folder, with `npm` beside `node` as the last resort: the
  // step names the client under this Node, and that JS client when there is one.
  const [first, second, last] = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), 'npm'),
  ];
  const expected = [first, second].find((f) => fs.existsSync(f)) ?? last;
  assert.equal(fs.realpathSync(install[0]), fs.realpathSync(process.execPath));
  assert.match(slash(install[1]), /(^|\/)npm(-cli\.js)?$/, install.join(' '));
  assert.equal(fs.realpathSync(path.resolve(install[1])), fs.realpathSync(path.resolve(expected)));
  assert.notEqual(fs.realpathSync(install[1]), fs.realpathSync(shellNpm));
  assert.deepEqual(install.slice(2), ['install', '-g', npmSpec('context-mode')]);
  // The undo, when one is planned, is the same Node on the same client, uninstalling.
  if (step.undo) assert.deepEqual(step.undo[0], [install[0], install[1], 'uninstall', '-g', 'context-mode']);
});
