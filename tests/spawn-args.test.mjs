// #475: child processes get their arguments unchanged, with no `shell: true` (DEP0190), on POSIX and Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spawnArgs, quiet, versionFull } from '../scripts/lib/system.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRICKY = ['a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\', '(r)^s'];

test('#475: spawnArgs on Windows runs a .cmd shim through cmd.exe with every argument escaped, never with shell', () => {
  const r = spawnArgs('npx', ['-y', 'a b & c'], 'win32', () => ['C:\\Program Files\\nodejs\\npx', 'C:\\Program Files\\nodejs\\npx.cmd'], () => true);
  assert.equal(r.file.toLowerCase().endsWith('cmd.exe'), true);
  assert.deepEqual(r.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(r.args[3], '""C:\\Program Files\\nodejs\\npx.cmd" ^^^"-y^^^" ^^^"a^^^ b^^^ ^^^&^^^ c^^^""');
  assert.equal(r.opts.windowsVerbatimArguments, true);
  assert.equal('shell' in r.opts, false);
  // A real .exe runs directly but by its absolute PATH match (#630), and every POSIX binary runs as the bare name.
  assert.deepEqual(spawnArgs('rtk', ['x y'], 'win32', () => ['C:\\bin\\rtk.exe']), { file: 'C:\\bin\\rtk.exe', args: ['x y'], opts: {} });
  assert.deepEqual(spawnArgs('C:\\bin\\rtk.exe', ['x y'], 'win32', () => { throw new Error('not called'); }), { file: 'C:\\bin\\rtk.exe', args: ['x y'], opts: {} });
  assert.deepEqual(spawnArgs('npx', ['x y'], 'linux', () => { throw new Error('not called'); }), { file: 'npx', args: ['x y'], opts: {} });
});

test('#630: spawnArgs on Windows returns the absolute .exe match, never the bare name', () => {
  const r = spawnArgs('rtk', ['check'], 'win32', () => ['D:\\tools\\rtk.exe']);
  assert.equal(r.file, 'D:\\tools\\rtk.exe');
  assert.deepEqual(r.args, ['check']);
});

test('#475: tricky arguments reach the child unchanged (a .cmd shim on Windows, a script on POSIX)', () => {
  // No spaces in the folder: the shim's own line starts node.exe under it, and cmd.exe cannot do that from a folder with a space.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-spawn-'));
  const js = path.join(dir, 'echo.js');
  fs.writeFileSync(js, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  let bin;
  if (process.platform === 'win32') {
    // An npm cmd-shim's shape, node.exe from PATH: the untrusted strings go after it, never into the batch file's own line.
    bin = path.join(dir, 'echo.cmd');
    fs.writeFileSync(bin, ['@ECHO off', 'SETLOCAL', 'CALL :find_dp0', 'endLocal & goto start 2>NUL || title %COMSPEC% & node "%dp0%echo.js" %*', ':start', 'exit /b %ERRORLEVEL%', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ''].join('\r\n'));
  } else { bin = path.join(dir, 'echo'); fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 }); }
  const r = quiet([bin, ...TRICKY]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), TRICKY);
});

test('#507: an absolute .cmd path and the same bare name produce the same Windows argv', () => {
  const npm = 'C:\\Program Files\\nodejs\\npm.cmd';
  const args = ['a b', 'x&y', 'q"r'];
  const absolute = spawnArgs(npm, args, 'win32', () => { throw new Error('not called'); }, () => true);
  const bare = spawnArgs('npm', args, 'win32', () => [npm], () => true);
  assert.deepEqual({ file: absolute.file, args: absolute.args }, { file: bare.file, args: bare.args });
  assert.equal(bare.args[3], '""C:\\Program Files\\nodejs\\npm.cmd" ^^^"a^^^ b^^^" ^^^"x^^^&y^^^" ^^^"q\\^^^"r^^^""');
});

// #842: cross-spawn's isCmdShim decides the escape: a node_modules/.bin shim gets the third parse's ^^ layer, any other .cmd does not.
test('#842: only npm cmd-shims get the double ^ escaping; another batch file gets one layer', () => {
  const full = spawnArgs('C:\\work\\node_modules\\.bin\\tool.cmd', ['a b'], 'win32', () => { throw new Error('not called'); });
  assert.equal(full.args[3], '""C:\\work\\node_modules\\.bin\\tool.cmd" ^^^"a^^^ b^^^""');
  // npm.cmd next to this node.exe, not elsewhere: cross-spawn's second test.
  const node = path.win32.dirname(process.execPath);
  const beside = (p) => spawnArgs(p, ['a b'], 'win32', () => { throw new Error('not called'); });
  assert.equal(beside(`${node}\\npm.cmd`).args[3], `""${node}\\npm.cmd" ^^^"a^^^ b^^^""`);
  assert.equal(beside('C:\\Program Files\\nodejs\\npm.cmd').args[3], '""C:\\Program Files\\nodejs\\npm.cmd" ^"a^ b^""');
  assert.equal(beside('C:\\Program Files\\nodejs\\npx.cmd').args[3], '""C:\\Program Files\\nodejs\\npx.cmd" ^"a^ b^""');
  // orca.cmd's `if "%~1"` gets the quote as-is: one ^ layer, `"` doubled for the second parse (#842). Two layers left `^"`
  // and an open quote there.
  const orca = spawnArgs('C:\\tools\\orca.cmd', ['skills', 'x=("'], 'win32', () => { throw new Error('not called'); });
  assert.equal(orca.args[3], '""C:\\tools\\orca.cmd" ^"skills^" ^"x=^(\\^"^""');
});

test('#842: a .cmd argument with a line break or NUL is refused', () => {
  const cmd = 'C:\\tools\\orca.cmd';
  for (const bad of ['a\nb', 'a\rb', 'a\0b']) {
    assert.throws(() => spawnArgs(cmd, ['skills', bad], 'win32', () => { throw new Error('not called'); }), /line break or NUL/);
  }
  // A .exe or POSIX child is untouched: cmd.exe never sees its arguments.
  assert.deepEqual(spawnArgs('C:\\bin\\rtk.exe', ['a\nb'], 'win32', () => { throw new Error('not called'); }).args, ['a\nb']);
  assert.deepEqual(spawnArgs('npx', ['a\nb'], 'linux', () => { throw new Error('not called'); }).args, ['a\nb']);
});

test('#507: versionFull reads a real .cmd shim, including from a folder with a space', { skip: process.platform !== 'win32' }, () => {
  for (const name of ['lean-cmd-', 'lean cmd ']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
    const bin = path.join(dir, 'v.cmd');
    fs.writeFileSync(bin, '@echo 9.8.7\r\n');
    assert.equal(versionFull(bin), '9.8.7');
  }
});

test('#475: no DEP0190 warning from the engine', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--dry-run', '--agents', 'claude,opencode-v2', '--all-tools', '--lang', 'en', '--profile', 'none'], { encoding: 'utf8' });
  assert.doesNotMatch(r.stderr, /DEP0190/);
});
