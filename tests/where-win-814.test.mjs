// #814: the Windows PATH cases `where.exe` answers for: an 8.3 short entry, a shim listed before the runnable file, and a
// stub realpath that cannot resolve one of the two spellings. All three already hold in `whereFirstIn`; the tests lock them.
// None needs a change in `scripts/lib/system.mjs`: the third fails only when its `try`/`catch` is removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { whereFirst, whereFirstIn } from '../scripts/lib/system.mjs';

const PATHEXT = '.COM;.EXE;.BAT;.CMD';
const env = (pathVar) => ({ Path: pathVar, PATHEXT });
// NTFS names `PROGRA~1` and the long folder as one; the stub says so, since the in-tree tests run on macOS.
const short = (p) => p.replace(/PROGRA~1/gi, 'Program Files');

test('8.3: a PATH entry in short form is the long path `where.exe` prints', () => {
  assert.equal(
    whereFirstIn('C:\\Program Files\\Orca\\bin\\orca.cmd', env('C:\\PROGRA~1\\Orca\\bin'), true, short),
    'C:\\PROGRA~1\\Orca\\bin\\orca.cmd',
    'the answer comes back in the PATH\'s own spelling',
  );
  assert.equal(whereFirstIn('C:\\Program Files\\Other\\orca.cmd', env('C:\\PROGRA~1\\Orca\\bin'), true, short), null, 'a folder outside the PATH is not an answer');
});

// `where.exe orca` prints an extension-less line, `orca.js` and `orca.cmd`: only the last one can run.
test('where.exe: a shim listed before the runnable .cmd does not hide it', () => {
  const all = () => ['C:\\Tools\\orca', 'C:\\Tools\\orca.cmd', 'C:\\Tools\\orca.js'];
  assert.equal(whereFirst('orca', env('C:\\Tools;C:\\Windows'), { win: true, all, realpath: short }), 'C:\\Tools\\orca.cmd');
});

// `whereFirstIn` realpaths with one call per folder; the stub here answers only a `/` spelling, so the PATH entry and the `where.exe` answer are one folder only because a throw falls back to the path as written.
test('a realpath that cannot resolve one spelling keeps the match', () => {
  const onlySlash = (p) => { if (!p.includes('/')) throw new Error('cannot resolve'); return p.replace(/\/bin$/, '/BIN'); };
  assert.equal(whereFirstIn('C:\\Tools\\bin\\orca.cmd', env('C:\\Tools\\BIN'), true, onlySlash), 'C:\\Tools\\BIN\\orca.cmd', 'the throwing spelling still matches the other one');
  assert.equal(whereFirstIn('C:\\Tools\\bin\\orca.cmd', env('C:\\Windows'), true, onlySlash), null, 'a folder outside the PATH is still not an answer when realpath throws');
});

