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

// orca.cmd as Orca ships it (resources/win32/bin/orca.cmd, 2026-12-10): an `if "%~1"` before the native launcher gets %*.
// The stub keeps both reads: `%~1`/`%~2` for the if, %* for the arguments. The argv is the one from the report plus the
// tricky strings of #475, so the quotes, `%VAR%` and trailing backslash have to survive both parses.
test('#842: an orca.cmd-shaped batch file gets every argument back unchanged', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean orca-'));
  const js = path.join(dir, 'echo.js');
  fs.writeFileSync(js, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const cmd = path.join(dir, 'orca.cmd');
  fs.writeFileSync(cmd, [
    '@echo off',
    'setlocal',
    'set "LAUNCHER=%TEMP%\\echo.js"',
    `copy /y "%~dp0echo.js" "%LAUNCHER%" >nul`,
    'if /I "%~1"=="orchestration" if /I "%~2"=="send" goto :unsafe',
    'if /I "%~1"=="skills" goto :ok',
    'exit /b 2',
    ':ok',
    `"${process.execPath}" "%LAUNCHER%" %*`,
    'exit /b %ERRORLEVEL%',
    ':unsafe',
    'exit /b 3',
    '',
  ].join('\r\n'));
  const argv = [...ARGV, 'a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\', '(r)^s'];
  const r = quiet([cmd, ...argv]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), argv);
});
