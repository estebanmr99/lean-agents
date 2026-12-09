// #814: a Windows PATH that `where.exe` answers for: an 8.3 short entry, and a shim listed before the runnable file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { whereFirst, whereFirstIn } from '../scripts/lib/system.mjs';

const PATHEXT = '.COM;.EXE;.BAT;.CMD';

// A Windows layout, spelled both ways: the PATH holds `PROGRA~1`, `where.exe` prints `Program Files`.
// macOS is case-insensitive, so the short form is a symlink to the long folder (a file under it resolves either way).
// The stub is fs.realpathSync.native on the path with its `/` swapped back, in Windows form: it throws for a path that is not on disk (macOS does, same as Windows).
function shortLong(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-814-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'Program Files', 'Orca', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(path.join(base, 'Program Files'), path.join(base, 'PROGRA~1'), 'dir');
  const win = (p) => p.split(path.sep).join('\\');
  return {
    short: `${win(base)}\\PROGRA~1\\Orca\\bin`,
    long: `${win(base)}\\Program Files\\Orca\\bin`,
    dir,
    touch: (name) => fs.writeFileSync(path.join(dir, name), '@echo off\n'),
  };
}
const realNative = (p) => fs.realpathSync.native(p.replace(/\\/g, '/')).split('/').join('\\');

test('8.3: a PATH entry in short form resolves the same as the long form `where.exe` prints', (t) => {
  const { short, long, touch } = shortLong(t);
  touch('orca.cmd');
  const env = { Path: `${short};C:\\Windows`, PATHEXT };
  assert.equal(whereFirstIn(`${long}\\orca.cmd`, env, true, realNative), `${short}\\orca.cmd`, 'both forms hold the same folder');
  assert.equal(whereFirst('orca', env, { win: true, all: () => [`${long}\\orca.cmd`], realpath: realNative }), `${short}\\orca.cmd`, 'a lookup finds it too');
  assert.equal(whereFirstIn(`${long}\\orca.cmd`, { ...env, Path: 'C:\\Windows' }, true, realNative), null, 'a folder outside the PATH is not an answer');
});

// `where.exe orca` prints the extension-less file before the `orca.cmd` that can run.
test('where.exe: a non-runnable file listed first does not hide the runnable .cmd', (t) => {
  const { short, long, touch } = shortLong(t);
  touch('orca.cmd');
  const env = { Path: `${short};C:\\Windows`, PATHEXT };
  const got = whereFirst('orca', env, { win: true, all: () => [`${short}\\orca`, `${long}\\orca.cmd`, `${long}\\orca.js`], realpath: realNative });
  assert.equal(got, `${short}\\orca.cmd`, 'the runnable file is picked, in the PATH\'s spelling');
});

// The shipped default has to work on any host: macOS is not Windows, and a Windows path does not exist there.
test('a Windows lookup without a realpath stub works on macOS', (t) => {
  const { short, long, touch } = shortLong(t);
  touch('orca.cmd');
  const env = { Path: `${short};C:\\Windows`, PATHEXT };
  assert.equal(whereFirstIn(`${long}\\orca.cmd`, env, true), `${short}\\orca.cmd`);
  assert.equal(whereFirst('orca', env, { win: true, all: () => [`${long}\\orca.cmd`] }), `${short}\\orca.cmd`);
});
