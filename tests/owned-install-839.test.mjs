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
  // The pin no longer carries an archive and its SHA256 map: nothing downloads or unpacks a release asset.
  assert.equal(PINS.rtk.sha256, undefined);
  // An rtk already on PATH is never installed over and never gets an undo.
  const onPath = ownedToolStep('rtk', { pin: PINS.rtk, platform: 'darwin', installed: '/opt/homebrew/bin/rtk' });
  assert.equal(onPath.owner, 'user');
  assert.equal(onPath.run, undefined);
  assert.equal(onPath.undo, undefined);
});

// A PATH with this Node, a fake brew (or winget.cmd on Windows) and system tools, and no rtk on it.
function emptyPath() {
  const bin = tmp('lean-fix1-bin-');
  if (WIN) {
    fs.copyFileSync(process.execPath, path.join(bin, 'node.exe'));
    fs.writeFileSync(path.join(bin, 'winget.cmd'), '@exit /b 0\r\n');
    return [bin, path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')].join(path.delimiter);
  }
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(path.delimiter);
}

test('the engine plans rtk through the package manager only, never a shell or a downloaded archive', () => {
  const home = tmp('lean-fix1-run-');
  const env = { ...process.env, PATH: emptyPath() };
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

// The CI failure this pins down: with no tool Node, context-mode was installed by running the Node binary on `npm`, which on
// Windows is the shell script next to `node.exe` (`# This is used by the Node.js installer`), not a JS file.
test('a context-mode install with no tool Node runs npm-cli.js, never the npm script next to node', () => {
  const home = tmp('lean-fix1-cm-');
  const env = { ...process.env, PATH: emptyPath() };
  const args = ['--home', home, '--dry-run', '--json', '--yes', '--agents', 'claude', '--tools', 'context-mode', '--no-gh', '--no-bun', '--profile', 'none'];
  const r = spawnSync(process.execPath, [LEAN, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const steps = JSON.parse(r.stdout).commands.filter((c) => c.tool === 'context-mode');
  const install = steps.find((c) => /^install context-mode/.test(c.desc));
  assert.ok(install, JSON.stringify(steps.map((c) => c.desc)));
  const [node, npmCli, verb, ...rest] = install.run[0];
  assert.match(node, /(^|\/)node(\.exe)?$/, JSON.stringify(install.run[0]));
  assert.match(npmCli.replace(/\\/g, '/'), /npm-cli\.js$/, install.run[0].join(' '));
  assert.equal(verb, 'install');
  assert.ok(rest.includes(npmSpec('context-mode')));
});
