// #842: Orca's `skills install` argv reaches orca.cmd intact on Windows (the .cmd re-parses its %*, so quotes must balance).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, quiet } from '../scripts/lib/system.mjs';

const BIN = 'C:\\Users\\<user>\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.cmd';
const ARGV = ['skills', 'install', '--skill', 'orca-cli', '--skill', 'orchestration', '--skill', 'orca-computer-use', '--agent', 'claude,opencode2,antigravity,copilot', '--json'];

// The command string libuv passes as `cmd.exe /d /s /c <string>`: libuv wraps it in `"` and strips exactly one trailing `"`.
// What cmd.exe reads is therefore that string minus its first and last character. A batch file re-parses its %*, so this line
// may not lean on ^ escapes: every quote it holds must pair up, and the arguments must sit inside plain double quotes.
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
  // The whole command, as cmd.exe reads it: the path and every argument inside one plain quoted token.
  assert.equal(line, [`"${BIN}"`, ...ARGV.map((a) => `"${a}"`)].join(' '), line);
  // One `--agent` value: the comma joins the agents inside that argument and never splits the command.
  assert.equal(line.includes('"claude,opencode2,antigravity,copilot"'), true, line);
});

test('#842: a .cmd with the Orca argv gets every argument back unchanged', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean orca-'));
  const js = path.join(dir, 'echo.js');
  fs.writeFileSync(js, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const cmd = path.join(dir, 'orca.cmd');
  fs.writeFileSync(cmd, `@"${process.execPath}" "%~dp0echo.js" %*\r\n`);
  const r = quiet([cmd, ...ARGV]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), ARGV);
});
