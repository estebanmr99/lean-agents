// #842: a batch file that is not an npm shim, run by a real cmd.exe: every argument reaches the child as one token. The shape is
// checked on every OS; the round trip only on windows-latest.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, quiet } from '../scripts/lib/system.mjs';

const ARGV = ['skills', 'install', '--skill', 'orca-cli', '--skill', 'orchestration', '--skill', 'orca-computer-use', '--agent', 'claude,opencode2,antigravity,copilot', '--json'];
const SKIP = process.platform === 'win32' ? false : 'runs a real .cmd (windows-latest)';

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

// The file and %* survive; the quoting is the test above. Nothing with a `^` in it: cmd.exe reads that as the start of an escape and
// keeps it, so no .cmd can carry one through. The report's argv is the shape a real orca.cmd gets in real-windows (`orca` part).
test('#842: a .cmd that only forwards %* keeps one token per argument', { skip: SKIP }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  const cmd = path.join(dir, 'echo.cmd');
  // A temp folder with no space, and the child starts node.exe from PATH rather than from %~dp0: cmd.exe cannot do either here.
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(cmd, `node "${path.join(dir, 'echo.js')}" %*\r\n`);
  const argv = [...ARGV.slice(0, 4), 'a b & c', 'x"y', '50%PATH%', 'p|q', 'back\\'];
  const r = quiet([cmd, ...argv]);
  assert.equal(r.ok, true, r.out);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), argv);
});
