import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { terminalCommands, installedAppVersions, appUpdateTarget, gitBashPath } from '../scripts/lib/terminals.mjs';

// The Orca scripts below are POSIX shell: the engine runs them as ['bash', '-c', script, script, ...args], and on Windows
// users run it through Git Bash (the engine's gitBashPresent row). These tests swap only the interpreter for the same
// script and stubs on PATH, so a Linux or Windows runner runs them on bash; without Git Bash they skip with that reason.
// The macOS DMG path skips off macOS (see dmgSkip). args[0] stays as the script's $0 (it is not the program name).
const POSIX_SHELL = process.platform !== 'win32'
  ? 'bash'
  : (process.env.MSYSTEM ? 'bash' : gitBashPath() ?? (spawnSync('bash', ['-c', 'exit 0']).status === 0 ? 'bash' : null));
// The Orca run/undo commands below install and update macOS: a DMG, hdiutil, ditto and a .app swap. Linux and Windows
// users never run that path, so these tests skip there rather than proving a script nobody runs; without Git Bash the
// interpreter swap would be missing anyway. (#789)
const dmgSkip = process.platform !== 'darwin'
  ? 'the Orca install/update script under test is the macOS DMG path'
  : (POSIX_SHELL ? false : 'needs bash on PATH (Git Bash on Windows)');
const runScript = (args, opts) => spawnSync(POSIX_SHELL, ['-c', ...args.slice(1)], opts);

test('terminalCommands: installTerminals with system false gives no install commands', () => {
  const commands = terminalCommands({
    home: '/tmp/x',
    terminals: [],
    installTerminals: ['warp', 'orca'],
    agents: [],
    platform: 'win32',
    system: false,
  });

  assert.deepEqual(commands, []);
});

test('terminalCommands: installTerminals with system true on win32 gives install commands with skipIfExists', () => {
  const commands = terminalCommands({
    home: '/tmp/x',
    terminals: [],
    installTerminals: ['warp', 'orca'],
    agents: [],
    platform: 'win32',
    system: true,
    env: { LOCALAPPDATA: 'D:\\localappdata', TEMP: 'D:\\temp' },
  });

  const warp = commands.find((c) => c.tool === 'warp');
  const orca = commands.find((c) => c.tool === 'orca');

  assert.ok(warp);
  assert.equal(warp.manual, undefined);
  assert.deepEqual(warp.skipIfExists, ['D:\\localappdata\\Programs\\Warp']);
  assert.ok(warp.run.length > 0);
  const undo = warp.undo[0].at(-1);
  assert.match(undo, /Get-Process -Name warp/);
  assert.match(undo, /exit 1/);
  assert.match(undo, /unins000\.exe/);

  assert.ok(orca);
  assert.equal(orca.manual, undefined);
  assert.deepEqual(orca.skipIfExists, ['D:\\localappdata\\Programs\\Orca']);
  assert.ok(orca.run.length > 0);
  // The NSIS uninstaller returns before it is done: the undo waits for it.
  assert.match(orca.undo[0].at(-1), /-Wait; for \(\$i = 0; \$i -lt 60 -and \(Test-Path \$u\)/);
});

test('terminalCommands: installTerminals with system true on linux gives no install commands', () => {
  const commands = terminalCommands({
    home: '/tmp/x',
    terminals: [],
    installTerminals: ['warp', 'orca'],
    agents: [],
    platform: 'linux',
    system: true,
  });

  assert.deepEqual(commands, []);
});

test('terminalCommands: a managed app behind its pin reinstalls even when present', () => {
  const commands = terminalCommands({
    home: '/tmp/x',
    terminals: [],
    installTerminals: ['orca'],
    updateApps: ['orca'],
    agents: [],
    platform: 'win32',
    system: true,
    env: { LOCALAPPDATA: 'D:\\localappdata', TEMP: 'D:\\temp' },
  });

  const orca = commands.find((c) => c.tool === 'orca');
  assert.equal(orca.skipIfExists, undefined);
});

test('terminalCommands: an adopted app keeps its install command but has no undo', () => {
  const commands = terminalCommands({
    home: '/tmp/x',
    terminals: [],
    installTerminals: ['orca'],
    updateApps: ['orca'],
    adoptedTerminals: ['orca'],
    agents: [],
    platform: 'win32',
    system: true,
    env: { LOCALAPPDATA: 'D:\\localappdata', TEMP: 'D:\\temp' },
  });

  const orca = commands.find((c) => c.tool === 'orca');
  assert.deepEqual(orca.undo, []);
});

test('terminalCommands: Warp on macOS installs with brew install and updates with brew upgrade', () => {
  const base = { home: '/opt/x', terminals: [], installTerminals: ['warp'], agents: [], platform: 'darwin', system: true };
  const install = terminalCommands(base).find((c) => c.tool === 'warp');
  assert.match(install.run[0].join(' '), /brew install --cask warp/);
  assert.doesNotMatch(install.run[0].join(' '), /brew upgrade/);

  const update = terminalCommands({ ...base, updateApps: ['warp'] }).find((c) => c.tool === 'warp');
  // `brew install` is a silent no-op when Warp is already there; an update needs `brew upgrade`.
  assert.match(update.run[0].join(' '), /brew upgrade --cask warp/);
  assert.doesNotMatch(update.run[0].join(' '), /brew install/);
  assert.equal(update.skipIfExists, undefined);
});

test('terminalCommands: an Orca update replaces the app where it was found and refuses while it runs', () => {
  const home = '/opt/x';
  const install = terminalCommands({ home, terminals: [], installTerminals: ['orca'], agents: [], platform: 'darwin', system: true }).find((c) => c.tool === 'orca');
  const [, , installScript, , installTarget] = install.run[0];
  assert.equal(installTarget, path.join(home, 'Applications', 'Orca.app'));
  assert.doesNotMatch(installScript, /pgrep -x Orca/);

  const found = path.join('/Applications', 'Orca.app');
  const update = terminalCommands({ home, terminals: [], installTerminals: ['orca'], updateApps: ['orca'], appPaths: { orca: found }, agents: [], platform: 'darwin', system: true }).find((c) => c.tool === 'orca');
  const [, , script, , target] = update.run[0];
  assert.equal(target, found, 'the stale /Applications copy is replaced in place');
  assert.match(script, /pgrep -x Orca/);
  assert.deepEqual(update.undo, [['rm', '-rf', found]]);
});

test('terminalCommands: an Orca update copies to .new before removing the old app', () => {
  const home = '/opt/x';
  const target = '$TARGET';
  const script = terminalCommands({ home, terminals: [], installTerminals: ['orca'], updateApps: ['orca'], agents: [], platform: 'darwin', system: true }).find((c) => c.tool === 'orca').run[0][2];

  const removeNew = script.indexOf(`rm -rf "${target}.new"`, script.indexOf('MOUNTED=1'));
  const copy = script.indexOf(`ditto "$MOUNT/Orca.app" "${target}.new"`);
  const removeTarget = script.indexOf(`rm -rf "${target}"`);
  const move = script.indexOf(`mv "${target}.new" "${target}"`);

  assert.ok(copy >= 0, 'ditto copies into .new');
  assert.ok(removeNew >= 0 && removeNew < copy, 'a stale .new is removed before the copy');
  assert.ok(copy < removeTarget, 'the old app is removed only after the new copy is complete');
  assert.ok(removeTarget < move, 'the new copy replaces the old app after the removal');

  const cleanup = script.slice(script.indexOf('cleanup()'), script.indexOf('trap cleanup'));
  assert.ok(cleanup.includes(`rm -rf "${target}.new"`), 'the cleanup trap removes a leftover .new');
});

test('terminalCommands: the Orca update script keeps the old app when the copy fails and swaps it when it works', { skip: dmgSkip }, () => {
  const run = (ditto) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agents-orca-'));
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    const target = path.join(root, 'Applications', 'Orca.app');
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'marker'), 'old');
    const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    stub('curl', 'while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; echo dmg > "$1"; fi; shift; done');
    stub('node', 'exit 0');
    stub('pgrep', 'exit 1');
    stub('hdiutil', 'while [ $# -gt 0 ]; do if [ "$1" = "-mountpoint" ]; then shift; mkdir -p "$1/Orca.app"; echo new > "$1/Orca.app/marker"; fi; shift; done');
    stub('ditto', ditto);
    const [, ...args] = terminalCommands({ home: root, terminals: [], installTerminals: ['orca'], updateApps: ['orca'], agents: [], platform: 'darwin', system: true }).find((c) => c.tool === 'orca').run[0];
    const result = runScript(args, { cwd: root, env: { PATH: [bin, process.env.PATH].join(path.delimiter), HOME: root }, encoding: 'utf8' });
    return { root, target, result };
  };

  const failed = run('exit 1');
  assert.notEqual(failed.result.status, 0, 'a failed copy fails the script');
  assert.ok(fs.existsSync(path.join(failed.target, 'marker')), 'the old app is still there');
  assert.equal(fs.readFileSync(path.join(failed.target, 'marker'), 'utf8').trim(), 'old');
  assert.ok(!fs.existsSync(`${failed.target}.new`), 'no partial .new is left behind');

  const copied = run('cp -R "$1" "$2"');
  assert.equal(copied.result.status, 0, copied.result.stderr);
  assert.equal(fs.readFileSync(path.join(copied.target, 'marker'), 'utf8').trim(), 'new', 'the new app replaces the old one');
  assert.ok(!fs.existsSync(`${copied.target}.new`), 'no .new is left after the swap');
});

test('terminalCommands: a failed fresh Orca install leaves no partial .new, a failed swap keeps the complete one', { skip: dmgSkip }, () => {
  const run = ({ fresh, ditto, move }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agents-orca-'));
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    const target = path.join(root, 'Applications', 'Orca.app');
    if (!fresh) {
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(target, 'marker'), 'old');
    }
    const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    stub('curl', 'while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; echo dmg > "$1"; fi; shift; done');
    stub('node', 'exit 0');
    stub('pgrep', 'exit 1');
    stub('hdiutil', 'while [ $# -gt 0 ]; do if [ "$1" = "-mountpoint" ]; then shift; mkdir -p "$1/Orca.app"; echo new > "$1/Orca.app/marker"; fi; shift; done');
    stub('ditto', ditto);
    if (move) stub('mv', move);
    const opts = { home: root, terminals: [], installTerminals: ['orca'], agents: [], platform: 'darwin', system: true };
    const [, ...args] = terminalCommands(fresh ? opts : { ...opts, updateApps: ['orca'] }).find((c) => c.tool === 'orca').run[0];
    const result = runScript(args, { cwd: root, env: { PATH: [bin, process.env.PATH].join(path.delimiter), HOME: root }, encoding: 'utf8' });
    return { target, result };
  };

  const brokenCopy = run({ fresh: true, ditto: 'mkdir -p "$2"; echo partial > "$2/marker"; exit 1', move: 'exit 1' });
  assert.notEqual(brokenCopy.result.status, 0, 'a failed fresh copy fails the script');
  assert.ok(!fs.existsSync(`${brokenCopy.target}.new`), 'no partial .new is left after a failed fresh install');

  const brokenSwap = run({ fresh: false, ditto: 'cp -R "$1" "$2"', move: 'exit 1' });
  assert.notEqual(brokenSwap.result.status, 0, 'a failed swap fails the script');
  assert.ok(fs.existsSync(`${brokenSwap.target}.new`), 'the complete .new survives a failed swap');
  assert.equal(fs.readFileSync(path.join(`${brokenSwap.target}.new`, 'marker'), 'utf8').trim(), 'new');

  const swapped = run({ fresh: true, ditto: 'cp -R "$1" "$2"', move: null });
  assert.equal(swapped.result.status, 0, swapped.result.stderr);
  assert.equal(fs.readFileSync(path.join(swapped.target, 'marker'), 'utf8').trim(), 'new');
  assert.ok(!fs.existsSync(`${swapped.target}.new`), 'no .new is left after a successful install');
});

test('terminalCommands: Orca update cleans up on every failure and detaches the DMG once it is attached', { skip: dmgSkip }, () => {
  const fetchOk = 'while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; echo dmg > "$1"; fi; shift; done';
  const mountNew = 'while [ $# -gt 0 ]; do if [ "$1" = "-mountpoint" ]; then shift; mkdir -p "$1/Orca.app"; echo new > "$1/Orca.app/marker"; fi; shift; done';
  const run = ({ curl = fetchOk, verify = 'exit 0', attach = mountNew, ditto = 'cp -R "$1" "$2"' }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agents-orca-'));
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    const target = path.join(root, 'Applications', 'Orca.app');
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'marker'), 'old');
    const log = path.join(root, 'hdiutil.log');
    const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    stub('curl', curl);
    stub('node', verify);
    stub('pgrep', 'exit 1');
    stub('hdiutil', `echo "$*" >> '${log}'\n${attach}`);
    stub('ditto', ditto);
    const opts = { home: root, terminals: [], installTerminals: ['orca'], updateApps: ['orca'], agents: [], platform: 'darwin', system: true };
    const [, ...args] = terminalCommands(opts).find((c) => c.tool === 'orca').run[0];
    const result = runScript(args, { cwd: root, env: { PATH: [bin, process.env.PATH].join(path.delimiter), HOME: root }, encoding: 'utf8' });
    return { target, result, hdiutil: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
  };
  const assertCleanFailure = (c, label) => {
    assert.notEqual(c.result.status, 0, `${label}: the script fails`);
    assert.ok(!fs.existsSync(`${c.target}.new`), `${label}: no Orca.app.new is left`);
    assert.equal(fs.readFileSync(path.join(c.target, 'marker'), 'utf8').trim(), 'old', `${label}: the old app is untouched`);
  };

  const shaMismatch = run({ verify: 'exit 1' });
  assertCleanFailure(shaMismatch, 'sha mismatch');
  assert.ok(!/^detach /m.test(shaMismatch.hdiutil), 'nothing is attached before the sha check passes');

  const download = run({ curl: 'exit 1' });
  assertCleanFailure(download, 'download failure');
  assert.ok(!/^detach /m.test(download.hdiutil), 'nothing is attached when the download fails');

  const attachFails = run({ attach: 'exit 1' });
  assertCleanFailure(attachFails, 'hdiutil attach failure');
  assert.ok(/^attach /m.test(attachFails.hdiutil), 'hdiutil attach was tried');
  assert.ok(!/^detach /m.test(attachFails.hdiutil), 'no detach when the attach itself failed');

  const copyFails = run({ ditto: 'mkdir -p "$2"; echo partial > "$2/marker"; exit 1' });
  assertCleanFailure(copyFails, 'failed copy on update');
  assert.ok(/^detach /m.test(copyFails.hdiutil), 'the attached DMG is detached after a failed copy');
});

test('appUpdateTarget: home app updates in place, /Applications needs write access, running Orca is refused', () => {
  const local = path.join('/opt/x', 'Applications', 'Orca.app');
  assert.deepEqual(appUpdateTarget({ home: '/opt/x', app: 'orca', platform: 'darwin', system: false, exists: (p) => p === local }), { path: local });

  const systemApp = path.join('/Applications', 'Orca.app');
  const at = (extra) => appUpdateTarget({ home: '/opt/x', app: 'orca', platform: 'darwin', system: true, exists: (p) => p === systemApp, ...extra });
  assert.deepEqual(at({ writable: () => true }), { path: systemApp });
  const blocked = at({ writable: () => false });
  assert.equal(blocked.path, systemApp);
  assert.match(blocked.blocked, /\/Applications.*needs sudo/);
  assert.match(at({ writable: () => true, running: true }).blocked, /Orca is running/);
});

test('installedAppVersions: reads CFBundleShortVersionString, and a missing app or system:false reads nothing', () => {
  const home = '/opt/x';
  const app = path.join(home, 'Applications', 'Orca.app');
  const calls = [];
  const versions = installedAppVersions({
    home, platform: 'darwin', system: false, exists: (p) => p === app,
    run: (argv) => { calls.push(argv); return { ok: true, out: '1.4.257\n' }; },
  });
  assert.deepEqual(versions, { orca: '1.4.257' });
  assert.deepEqual(calls[0].slice(0, 2), ['defaults', 'read']);
  assert.ok(calls[0][2].endsWith(path.join('Contents', 'Info.plist')));

  assert.deepEqual(installedAppVersions({ home, platform: 'darwin', exists: () => false, run: () => assert.fail('no probe') }), {});
  assert.deepEqual(installedAppVersions({ home, platform: 'win32', system: false, run: () => assert.fail('no registry read') }), {});
  // system:false skips /Applications too.
  assert.deepEqual(installedAppVersions({ home, platform: 'darwin', system: false, exists: (p) => p === path.join('/Applications', 'Orca.app'), run: () => assert.fail('no /Applications read') }), {});
  // The CI fake probe works on every platform, including the Linux runner.
  assert.deepEqual(installedAppVersions({ home, platform: 'linux', env: { LEAN_AGENTS_APP_VERSIONS: '{"orca":"1.4.257"}' } }), { orca: '1.4.257' });
});
