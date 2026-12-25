// #848: npm cmd-shims keep double ^-escaping; a batch file that reads %1 / %~1 itself gets one layer.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, isCmdShim, quiet } from '../scripts/lib/system.mjs';

// npm's cmd-shim output (npm 10/11) and the npm.cmd next to node.exe: both forward %* and read no positional argument.
const CMD_SHIM = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\pkg\\cli.js" %*\r\n';
const NPM_CMD = ':: Created by npm, please don\'t edit manually.\r\n@ECHO OFF\r\nSETLOCAL\r\nSET "NODE_EXE=%~dp0\\node.exe"\r\nIF NOT EXIST "%NODE_EXE%" (\r\n  SET "NODE_EXE=node"\r\n)\r\nSET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"\r\n"%NODE_EXE%" "%NPM_CLI_JS%" %*\r\n';
// A guard like Orca 1.4.299's orca.cmd: it reads %~1 itself before it forwards anything.
const GUARD = '@echo off\r\nif /I "%~1"=="orchestration" (\r\n  "%~dp0orca.exe" %*\r\n  exit /b\r\n)\r\n"%~dp0orca.exe" %*\r\n';

test('#848: isCmdShim tells an npm shim from a batch file that reads its own arguments', () => {
  assert.equal(isCmdShim(CMD_SHIM), true);
  assert.equal(isCmdShim(NPM_CMD), true);
  assert.equal(isCmdShim('@"C:\\node.exe" "%~dp0echo.js" %*\r\n'), true);
  assert.equal(isCmdShim(GUARD), false);
  assert.equal(isCmdShim('@echo off\r\necho %1\r\n'), false);
  assert.equal(isCmdShim('@echo 9.8.7\r\n'), false, 'no %*: nothing is re-parsed');
  // Unreadable file: the escaping every .cmd had before #848.
  assert.equal(isCmdShim(null), true);
});

test('#848: spawnArgs escapes a shim twice and a guard batch file once', () => {
  const at = 'C:\\tools\\x.cmd';
  const shim = spawnArgs('x', ['a b'], 'win32', () => [at], () => CMD_SHIM);
  assert.equal(shim.args[3], '""C:\\tools\\x.cmd" ^^^"a^^^ b^^^""');
  const guard = spawnArgs('x', ['orchestration', 'a b'], 'win32', () => [at], () => GUARD);
  assert.equal(guard.args[3], '""C:\\tools\\x.cmd" ^"orchestration^" ^"a^ b^""');
  assert.equal(guard.opts.windowsVerbatimArguments, true);
});

test('#848: a real batch file that reads %~1 in an if gets its argument as typed', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean cmd-848 '));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'guard.cmd');
  fs.writeFileSync(bin, '@echo off\r\nif /I "%~1"=="orchestration" (echo guard-ok) else (echo guard-miss)\r\necho second=%~2\r\n');
  const r = quiet([bin, 'orchestration', 'worker start']);
  assert.equal(r.ok, true, r.out);
  assert.match(r.out, /guard-ok/);
  assert.match(r.out, /second=worker start/);
  assert.doesNotMatch(r.out, /syntax of the command is incorrect/i);
});
