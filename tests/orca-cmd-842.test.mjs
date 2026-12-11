// A batch file, not an npm shim, run by lean-agents' own helper, on windows-latest only. The #842 report's line on a real orca.cmd
// is the real-windows `orca` part (tests/real-terminals.ps1); the line's shape is checked without a Windows runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs } from '../scripts/lib/system.mjs';

const ARGV = ['skills', 'install', '--skill', 'orca-cli', '--skill', 'orchestration', '--skill', 'orca-computer-use', '--agent', 'claude,opencode2,antigravity,copilot', '--json'];
const TRICKY = ['a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\'];

// The command string libuv passes as `cmd.exe /d /s /c <string>`: libuv wraps it in `"` and strips exactly one trailing `"`.
// What cmd.exe reads is therefore that string minus its first and last character.
const seenByCmd = (s) => s.args[3].slice(1, -1);

test('#842: the Orca skills install line sent to cmd.exe keeps every argument in one token', () => {
  const s = spawnArgs('C:\\Programs\\orca\\resources\\bin\\orca.cmd', ARGV, 'win32', () => { throw new Error('not called'); });
  assert.equal(s.file.toLowerCase().endsWith('cmd.exe'), true);
  assert.deepEqual(s.args.slice(0, 3), ['/d', '/s', '/c']);
  // A non-shim .cmd gets one ^ layer: the path and every argument inside one quoted token, its comma kept in the argument.
  assert.equal(seenByCmd(s), `"C:\\Programs\\orca\\resources\\bin\\orca.cmd" ${ARGV.map((a) => `^"${a.replace(/,/g, "^,")}^"`).join(' ')}`);
});

// The file and %* survive; the quoting is the test above. A `^` is left out: cmd.exe reads it as the start of an escape and keeps it.
test('#842: a .cmd that only forwards %* keeps one token per argument', { skip: process.platform === 'win32' ? false : 'runs a real .cmd (windows-latest)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  const cmd = path.join(dir, 'echo.cmd');
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(cmd, ['@echo off', `node "${path.join(dir, 'echo.js')}" %*`, ''].join('\r\n'));
  // The child re-parses %*, so it gets the line as cmd.exe sees it, run by a real cmd.exe and this node on PATH.
  const s = spawnArgs(cmd, [...ARGV, ...TRICKY], 'win32', () => { throw new Error('not called'); });
  const r = spawnSync(s.file, s.args, { ...s.opts, encoding: 'utf8', env: { ...process.env, PATH: `${path.dirname(process.execPath)};${process.env.PATH}` } });
  assert.equal(r.status, 0, `ARGS=${JSON.stringify(s.args[3].slice(1, -1))}\nOUT=${JSON.stringify(r.stdout)}\nERR=${JSON.stringify(r.stderr)}`);
  assert.deepEqual(JSON.parse(r.stdout.trim().split(/\r?\n/).pop()), [...ARGV, ...TRICKY]);
});
