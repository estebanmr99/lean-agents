// #842: Orca's `skills install` argv reaches orca.cmd intact on Windows (the .cmd re-parses its %*, and an `if "%~1"` re-parses
// the quotes again, so the line sent to it must keep both balanced).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, quiet } from '../scripts/lib/system.mjs';

const BIN = 'C:\\Users\\<user>\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.cmd';
const ARGV = ['skills', 'install', '--skill', 'orca-cli', '--skill', 'orchestration', '--skill', 'orca-computer-use', '--agent', 'claude,opencode2,antigravity,copilot', '--json'];

// The command string libuv passes as `cmd.exe /d /s /c <string>`: libuv wraps it in `"` and strips exactly one trailing `"`.
// What cmd.exe reads is therefore that string minus its first and last character.
const seenByCmd = (s) => s.args[3].slice(1, -1);
const quotesBalanced = (line) => {
  let open = false;
  for (const ch of line) { if (ch === '"') open = !open; }
  return !open;
};

test('#842: the Orca skills install line sent to cmd.exe leaves no quote open', () => {
  const s = spawnArgs(BIN, ARGV, 'win32', () => { throw new Error('not called'); });
  assert.equal(s.file.toLowerCase().endsWith('cmd.exe'), true);
  assert.deepEqual(s.args.slice(0, 3), ['/d', '/s', '/c']);
  const line = seenByCmd(s);
  assert.equal(quotesBalanced(line), true, line);
  // The whole command, as cmd.exe reads it: the path and every argument inside one quoted token, ^-escaped once for this line.
  assert.equal(line, `"${BIN}" ${ARGV.map((a) => `^"${a.replace(/,/g, "^,")}^"`).join(' ')}`, line);
  // One `--agent` value: the comma joins the agents inside that argument and never splits the command.
  assert.equal(line.includes('^"claude^,opencode2^,antigravity^,copilot^"'), true, line);
});

// The orca.cmd shipped with Orca 1.4.x (resources/win32/bin/orca.cmd, 2026-12-10): `if /I "%~1"` decides before %* reaches the
// native launcher. `nodeOrca` swaps the launcher for a stub that prints its argv, inside the batch file.
const orcaCmd = (nodeOrca) => [
  '@echo off',
  'setlocal',
  'set "SCRIPT_DIR=%~dp0"',
  'set "LAUNCHER=%SCRIPT_DIR%orca.exe"',
  '',
  'if not exist "%LAUNCHER%" (',
  '  echo Unable to locate the native Orca CLI launcher at "%LAUNCHER%" 1>&2',
  '  exit /b 1',
  ')',
  '',
  'REM Why: cmd.exe reparses %%* and can execute/truncate embedded newlines. The',
  'REM native launcher is the supported path for orchestration message bodies.',
  'if /I "%~1"=="orchestration" if /I "%~2"=="send" goto :unsafe_body',
  'if /I "%~1"=="orchestration" if /I "%~2"=="reply" goto :unsafe_body',
  '',
  nodeOrca,
  'exit /b %ERRORLEVEL%',
  '',
  ':unsafe_body',
  'echo orca.cmd cannot safely forward orchestration message bodies. Use "%LAUNCHER%" instead. 1>&2',
  'exit /b 2',
  '',
].join('\r\n');

// An npm cmd-shim as npm writes one on Windows (#475's shape): node.exe is chosen with IF EXIST, and %* follows the tool name.
// npm's shim starts node through PATH rather than %~dp0: cmd.exe cannot start a program under a folder with a space.
const SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  `IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\echo.js" %*`,
  '',
].join('\r\n');

// The argv from the report plus the tricky strings of #475: quotes, `%VAR%` and a trailing backslash have to survive every parse.
const TRICKY = ['a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\', '(r)^s'];
const runCmd = (name, body, argv = [...ARGV, ...TRICKY]) => {
  // No spaces in this folder: a stub's own `cmd.exe` lines see them unquoted, and a real shim would not live there.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const cmd = path.join(dir, name);
  fs.writeFileSync(cmd, body);
  const r = quiet([cmd, ...argv]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), argv);
};

// The native launcher: node.exe, then the Orca CLI. `%*` is the batch file's only second parse.
test('#842: an orca.cmd-shaped batch file gets every argument back unchanged', { skip: process.platform !== 'win32' }, () => {
  runCmd('orca.cmd', orcaCmd(`"${process.execPath}" "%~dp0echo.js" %*`));
});

// #475's .cmd shim shape: the program is chosen with IF EXIST, and %* follows the tool name on a second line. No ^ layer at all.
test('#842: a .cmd whose %* is the last thing on the line gets every argument back unchanged', { skip: process.platform !== 'win32' }, () => {
  runCmd('plain.cmd', SHIM);
});
