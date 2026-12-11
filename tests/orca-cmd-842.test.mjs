// A batch file, not an npm shim, run by lean-agents' own helper. Checks itself on every OS; on windows-latest it also runs the
// .cmd for real. The #842 report's line on a real orca.cmd is the real-windows `orca` part (tests/real-terminals.ps1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, quiet } from '../scripts/lib/system.mjs';

const SKIP = process.platform === 'win32' ? false : 'runs a real .cmd (windows-latest)';
const ARGV = ['skills', 'install', '--skill', 'orca-cli', '--skill', 'orchestration', '--skill', 'orca-computer-use', '--agent', 'claude,opencode2,antigravity,copilot', '--json'];
const TRICKY = ['a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\'];

// The command string libuv passes as `cmd.exe /d /s /c <string>`: libuv wraps it in `"` and strips exactly one trailing `"`.
// What cmd.exe reads is therefore that string minus its first and last character.
const seenByCmd = (s) => s.args[3].slice(1, -1);
const quotesBalanced = (line) => {
  let open = false;
  for (const ch of line) { if (ch === '"') open = !open; }
  return !open;
};

test('#842: the Orca skills install line sent to cmd.exe leaves no quote open', () => {
  const s = spawnArgs('C:\\Programs\\orca\\resources\\bin\\orca.cmd', ARGV, 'win32', () => { throw new Error('not called'); });
  assert.equal(s.file.toLowerCase().endsWith('cmd.exe'), true);
  assert.deepEqual(s.args.slice(0, 3), ['/d', '/s', '/c']);
  const line = seenByCmd(s);
  assert.equal(quotesBalanced(line), true, line);
  // A non-shim .cmd gets one ^ layer: the path and every argument inside one quoted token, its comma kept in the argument.
  assert.equal(line, `"C:\\Programs\\orca\\resources\\bin\\orca.cmd" ${ARGV.map((a) => `^"${a.replace(/,/g, "^,")}^"`).join(' ')}`, line);
  assert.equal(line.includes('^"claude^,opencode2^,antigravity^,copilot^"'), true, line);
});

// The file and %* survive; the quoting above. A `^` is left out: cmd.exe reads it as the start of an escape and keeps it.
test('#842: a .cmd that only forwards %* keeps one token per argument', { skip: SKIP }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  const cmd = path.join(dir, 'echo.cmd');
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(cmd, ['@echo off', `node "${path.join(dir, 'echo.js')}" %*`, ''].join('\r\n'));
  const r = quiet([cmd, ...ARGV, ...TRICKY]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), [...ARGV, ...TRICKY]);
});
