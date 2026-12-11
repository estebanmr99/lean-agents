// #842: Orca's `skills install` argv reaches orca.cmd intact on Windows (an `if "%~1"` re-reads the quotes it was given, so the
// line sent to a non-shim .cmd must survive exactly one more parse).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, quiet } from '../scripts/lib/system.mjs';

const WINDOWS = process.platform === 'win32' && process.env.LEAN_CMD_EXEC === '1';
const SKIP = WINDOWS ? false : 'runs a real .cmd: set LEAN_CMD_EXEC=1 on Windows';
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

// The real run: a .cmd that only forwards %* has to hand every argument on as one token, and cmd.exe's `^` only held one back.
test('#842: a .cmd that only forwards %* keeps one token per argument', { skip: SKIP }, () => {
  // Anything with a `^` in it is left out: cmd.exe keeps it as a literal `^` in front of the next character, as it escapes a quote,
  // and no native tool splits on it.
  const argv = [...ARGV, 'a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\'];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  const cmd = path.join(dir, 'echo.cmd');
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(cmd, ['@echo off', `node "${path.join(dir, 'echo.js')}" %*`, ''].join('\r\n'));
  // quiet() filters the environment and isWin passes no PATH: cmd.exe would not find node.exe without the test's own.
  const r = quiet([cmd, ...argv], 30000, { PATH: process.env.PATH });
  console.error('DIAG', JSON.stringify(argv), JSON.stringify(spawnArgs(cmd, argv, 'win32', () => { throw new Error('no'); }).args[3]), JSON.stringify(r.status), JSON.stringify(r.out), JSON.stringify(fs.readFileSync(cmd, 'utf8')));
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), argv);
});
