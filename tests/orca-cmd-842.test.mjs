// #842: a batch file that is not an npm shim leaves every argument as one token after cmd.exe's parse. The shape is checked on every
// OS; with `LEAN_CMD_EXEC=1` (the CI test job sets it on Windows) a real .cmd is also run and its argv checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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

// The quoting and escaping are tested elsewhere; here only the `%*` survives, each argument one token.
test('#842: a .cmd that only forwards %* keeps one token per argument', { skip: SKIP }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  const cmd = path.join(dir, 'echo.cmd');
  // A temp folder with no space, and a stub that prints its argv instead of starting node.exe under it.
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(cmd, ['@echo off', `node "${path.join(dir, 'echo.js')}" %*`, ''].join('\r\n'));
  // quiet() filters the environment and isWin passes no PATH: cmd.exe would not find node.exe without the test's own.
  const base = { PATH: process.env.PATH };
  const r = quiet([cmd, ...TRICKY], 30000, base);
  const same = quiet([cmd, ...TRICKY], 30000, base);
  const plain = (argv) => ({ encoding: 'utf8', env: { ...process.env }, windowsVerbatimArguments: true, timeout: 30000 });
  const direct = spawnSync(spawnArgs(cmd, TRICKY, 'win32', () => { throw new Error('no'); }).file, spawnArgs(cmd, TRICKY, 'win32', () => { throw new Error('no'); }).args, plain());
  const one = quiet([cmd, 'p|q'], 30000, base);
  console.error('DIAG', JSON.stringify(r.status), JSON.stringify(same.status), JSON.stringify(one.status), JSON.stringify(one.out), JSON.stringify(direct.status), JSON.stringify(String(direct.stdout) + String(direct.stderr)).slice(0, 400), JSON.stringify(line));
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), TRICKY);
});
