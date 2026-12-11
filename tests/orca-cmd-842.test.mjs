// #842: Orca's `skills install` argv reaches orca.cmd intact on Windows (an `if "%~1"` re-reads the quotes it was given, so the
// line sent to a non-shim .cmd must survive exactly one more parse).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnArgs } from '../scripts/lib/system.mjs';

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

// No second ^ layer: a non-shim .cmd hands %* on after one more re-parse, so an argument that already holds a `^` keeps one
// more and nothing else. The line never shows `^^^`, the shape two escape passes in a row would give it.
test('#842: the orca.cmd line is escaped once, not twice', () => {
  const s = spawnArgs(BIN, [...ARGV, '(r)^s'], 'win32', () => { throw new Error('not called'); });
  const line = seenByCmd(s);
  // A plain argument's quotes stay `^"`; `(r)^s` instead reaches the batch file as `(r^)^s` inside one pair of quotes.
  assert.equal(line.endsWith(' ^"^(r^)^^s^"'), true, JSON.stringify(line.slice(-13)));
  assert.equal(line.includes('^^^'), false, line);
  assert.equal(quotesBalanced(line), true, line);
});
