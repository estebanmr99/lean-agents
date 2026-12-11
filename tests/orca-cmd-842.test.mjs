// #842: a batch file that is not an npm shim, run by a real cmd.exe, hands each plain argument on unchanged. The shape of the
// report's own line is checked on every OS; the report's line on a real orca.cmd is the real-windows `orca` part.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnArgs, spawnFor } from '../scripts/lib/system.mjs';

const ARGV = ['skills', 'install', '--skill', 'orca-cli', '--skill', 'orchestration', '--skill', 'orca-computer-use', '--agent', 'claude,opencode2,antigravity,copilot', '--json'];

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

// cmd.exe is the child: a temp folder with no space, and node.exe from spawnFor's own environment, as a tool install has it.
test('#842: a .cmd that only forwards %* hands each plain argument on unchanged', { skip: process.platform === 'win32' ? false : 'runs a real .cmd (windows-latest)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
  fs.writeFileSync(path.join(dir, 'echo.js'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(path.join(dir, 'echo.cmd'), `node "${path.join(dir, 'echo.js')}" %*\r\n`);
  // SpawnSync's own environment (spawnFor), not quiet()'s: on Windows quiet() keeps no PATH, and node.exe would be missing.
  const r = spawnFor([path.join(dir, 'echo.cmd'), ...ARGV], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split(/\r?\n/).pop()), ARGV);
});
