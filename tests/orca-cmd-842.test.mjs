// #842: a batch file that is not an npm shim leaves every argument as one token after cmd.exe's parse. The shape is checked on every
// OS; with `LEAN_CMD_EXEC=1` (the CI test job sets it on Windows) a real .cmd is also run and its argv checked.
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
  const probes = ['x"y', 'p|q', '50%PATH%', 'a b & c', 'back\\'].map((v) => [v, quiet([cmd, v], 30000, base)]);
  const narrow = (list) => {
    if (list.length <= 1) return JSON.stringify([list, quiet([cmd, ...list], 30000, base).stderr]);
    const half = list.length >> 1;
    for (const part of [list.slice(0, half), list.slice(half)]) {
      if (!quiet([cmd, ...part], 30000, base).ok) return narrow(part);
    }
    return `PAIR ${JSON.stringify(list)} => ${JSON.stringify(quiet([cmd, ...list], 30000, base).stderr)}`;
  };
  console.error('DIAG', JSON.stringify(r.out), JSON.stringify(probes.map(([v, x]) => [v, x.ok, x.stderr])), narrow(TRICKY));
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), TRICKY);
});
