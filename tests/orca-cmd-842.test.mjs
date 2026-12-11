// A batch file that is not an npm shim, run by a real cmd.exe: the only proof of the single ^ layer. The shape is checked on every
// OS; with `LEAN_CMD_EXEC=1` (the CI test job sets it on Windows) the .cmd also runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, quiet } from '../scripts/lib/system.mjs';

const WINDOWS = process.platform === 'win32' && process.env.LEAN_CMD_EXEC === '1';
const SKIP = WINDOWS ? false : 'runs a real .cmd: set LEAN_CMD_EXEC=1 on Windows';
// #475's tricky strings; `(r)^s` is left out here, a `^` is a literal character to cmd.exe and that case lives in the shape test.
const TRICKY = ['a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\'];

test('#842: a non-shim .cmd gets one ^ layer, not the shim\'s two', () => {
  const s = spawnArgs('C:\\x\\orca.cmd', [...TRICKY, '(r)^s'], 'win32', () => { throw new Error('not called'); });
  // The same line without any `^` is what cmd.exe reads after one parse (#842: `^"` came back as a literal `^`).
  assert.equal(s.args[3].replace(/\^/g, ''), `""C:\\x\\orca.cmd" "a b & c" "x\\"y" "50%PATH%" "p|q" "back\\\\" "(r)s""`);
});

// The quoting and escaping are tested elsewhere; here only the file and `%*` have to survive.
test('#842: an orca.cmd-shaped batch file gets every argument back unchanged', { skip: SKIP }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  const cmd = path.join(dir, 'echo.cmd');
  // A temp folder with no space, and a stub that prints its argv instead of starting node.exe under it.
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(cmd, ['@echo off', 'if not exist "%~dp0echo.js" exit /b 1', 'node "%~dp0echo.js" %*', ''].join('\r\n'));
  const r = quiet([cmd, ...TRICKY]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), TRICKY);
});
