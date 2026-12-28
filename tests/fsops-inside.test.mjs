// Boundary checks resolve symlinks and fail closed (#645).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { digestPath, isInside, undo, unsafe } from '../scripts/lib/fsops.mjs';
import { envDir } from '../scripts/lib/system.mjs';
import { findNvm } from '../scripts/lib/node-runtime.mjs';

const tmp = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-inside-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const canSymlink = (t, dir) => {
  const probe = path.join(dir, 'probe');
  try {
    fs.symlinkSync(dir, probe);
    fs.unlinkSync(probe);
    return true;
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    return false;
  }
};
const withEnv = (t, name, value) => {
  const old = process.env[name];
  process.env[name] = value;
  t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
};

test('isInside: a prefix collision is not inside', (t) => {
  const root = tmp(t);
  fs.mkdirSync(path.join(root, 'a'));
  fs.mkdirSync(path.join(root, 'ab'));
  assert.equal(isInside(path.join(root, 'a', 'x'), path.join(root, 'ab')), false);
  assert.equal(isInside(path.join(root, 'ab', 'x'), path.join(root, 'ab')), true);
});

test('isInside: a not-yet-created child is inside its existing root', (t) => {
  const root = tmp(t);
  assert.equal(isInside(path.join(root, 'new', 'deep', 'file'), root), true);
});

test('isInside: a symlink inside the root that points outside is not inside', (t) => {
  const root = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, root)) return t.skip('symlink creation needs developer mode on Windows');
  fs.symlinkSync(outside, path.join(root, 'link'));
  assert.equal(isInside(path.join(root, 'link', 'f'), root), false);
});

test('isInside: any realpath error other than a missing path fails closed', () => {
  const realpath = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  assert.equal(isInside('/tmp/a/x', '/tmp/a', { platform: 'posix', realpath }), false);
});

test('isInside: win32 short names, case and \\\\?\\ prefixes compare canonically', () => {
  const realpath = (p) => {
    if (/^C:\\PROGRA~1\\x$/i.test(p) || /^C:\\Program Files\\x$/i.test(p)) return 'C:\\Program Files\\x';
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
  const opts = { platform: 'win32', realpath };
  assert.equal(isInside('C:\\PROGRA~1\\x\\f', 'C:\\Program Files\\x', opts), true);
  assert.equal(isInside('C:\\Program Files\\x\\f', 'c:\\program files\\x', opts), true);
  assert.equal(isInside('\\\\?\\C:\\Program Files\\x\\f', 'C:\\Program Files\\x', opts), true);
});

test('envDir: a symlink inside home that points outside falls back', (t) => {
  const home = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, home)) return t.skip('symlink creation needs developer mode on Windows');
  fs.symlinkSync(outside, path.join(home, 'link'));
  const old = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(home, 'link');
  t.after(() => { if (old === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = old; });
  assert.equal(envDir(home, 'XDG_CONFIG_HOME', path.join(home, '.config')), path.join(home, '.config'));
});

test('findNvm: NVM_DIR through a symlink inside home that points outside is not used', (t) => {
  const home = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, home)) return t.skip('symlink creation needs developer mode on Windows');
  fs.writeFileSync(path.join(outside, 'nvm.sh'), '');
  fs.symlinkSync(outside, path.join(home, 'link'));
  fs.mkdirSync(path.join(home, '.nvm'));
  fs.writeFileSync(path.join(home, '.nvm', 'nvm.sh'), '');
  assert.deepEqual(
    findNvm({ env: { NVM_DIR: path.join(home, 'link') }, home, platform: 'darwin', realHome: '/real' }),
    { win: false, dir: path.join(home, '.nvm') },
  );
});
// #678
test('envDir: a value with a `..` segment falls back, since the OS resolves it after the link', (t) => {
  const home = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, home)) return t.skip('symlink creation needs developer mode on Windows');
  fs.mkdirSync(path.join(outside, 'sub'));
  fs.symlinkSync(path.join(outside, 'sub'), path.join(home, 'link'));
  withEnv(t, 'XDG_CONFIG_HOME', [home, 'link', '..'].join(path.sep));
  assert.equal(envDir(home, 'XDG_CONFIG_HOME', path.join(home, '.config')), path.join(home, '.config'));
});

test('isInside and unsafe: a dangling symlink on the path fails closed', (t) => {
  const root = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, root)) return t.skip('symlink creation needs developer mode on Windows');
  fs.symlinkSync(path.join(outside, 'gone'), path.join(root, 'link'));
  assert.equal(isInside(path.join(root, 'link', 'f'), root), false);
  assert.equal(isInside(path.join(root, 'link'), root), false);
  assert.equal(unsafe(path.join(root, 'link', 'f'), [root]), 'outside home and project');
});

test('isInside: win32 \\\\?\\UNC\\ paths compare as \\\\server\\share', () => {
  const realpath = (p) => {
    if (/^\\\\srv\\share\\d\\?$/i.test(p)) return '\\\\?\\UNC\\srv\\share\\d';
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
  const opts = { platform: 'win32', realpath };
  assert.equal(isInside('\\\\?\\UNC\\srv\\share\\d\\f', '\\\\srv\\share\\d', opts), true);
  assert.equal(isInside('\\\\srv\\share\\d\\f', '\\\\?\\UNC\\srv\\share\\d', opts), true);
});

test('unsafe: a symlinked parent that points outside the roots is refused', (t) => {
  const root = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, root)) return t.skip('symlink creation needs developer mode on Windows');
  fs.symlinkSync(outside, path.join(root, 'link'));
  assert.equal(unsafe(path.join(root, 'link', 'f'), [root]), 'outside home and project');
  assert.equal(unsafe(path.join(root, 'f'), [root]), null);
});

test('unsafe: a parent that cannot be read (EACCES) is refused', (t) => {
  if (process.platform === 'win32') return t.skip('chmod does not deny access on Windows');
  if (process.getuid() === 0) return t.skip('root ignores folder permissions');
  const root = tmp(t);
  const locked = path.join(root, 'locked');
  fs.mkdirSync(path.join(locked, 'sub'), { recursive: true });
  fs.chmodSync(locked, 0o000);
  try {
    assert.equal(unsafe(path.join(locked, 'sub', 'f'), [root]), 'outside home and project');
  } finally { fs.chmodSync(locked, 0o700); }
});

test('findNvm: NVM_DIR with a `..` segment after a link is not used', (t) => {
  const home = tmp(t);
  const outside = tmp(t);
  if (!canSymlink(t, home)) return t.skip('symlink creation needs developer mode on Windows');
  fs.mkdirSync(path.join(outside, 'sub'));
  fs.writeFileSync(path.join(outside, 'nvm.sh'), '');
  fs.symlinkSync(path.join(outside, 'sub'), path.join(home, 'link'));
  fs.mkdirSync(path.join(home, '.nvm'));
  fs.writeFileSync(path.join(home, '.nvm', 'nvm.sh'), '');
  assert.deepEqual(
    findNvm({ env: { NVM_DIR: [home, 'link', '..'].join(path.sep) }, home, platform: 'darwin', realHome: '/real' }),
    { win: false, dir: path.join(home, '.nvm') },
  );
});

test('isInside: a root with a `..` segment is not trusted either', (t) => {
  const root = tmp(t);
  fs.mkdirSync(path.join(root, 'sub'));
  assert.equal(isInside(path.join(root, 'f'), [root, 'sub', '..'].join(path.sep)), false);
});

test('isInside: win32 UNC prefix, another server or share is outside and the prefix is case-insensitive', () => {
  const opts = { platform: 'win32', realpath: (p) => p };
  const root = '\\\\srv\\share\\d';
  assert.equal(isInside('\\\\?\\UNC\\other\\share\\d\\f', root, opts), false);
  assert.equal(isInside('\\\\?\\UNC\\srv\\other\\d\\f', root, opts), false);
  assert.equal(isInside('\\\\?\\unc\\srv\\share\\d\\f', root, opts), true);
});

test('isInside: a dangling link that points inside the root still fails closed', (t) => {
  const root = tmp(t);
  if (!canSymlink(t, root)) return t.skip('symlink creation needs developer mode on Windows');
  fs.symlinkSync(path.join(root, 'gone'), path.join(root, 'link'));
  assert.equal(isInside(path.join(root, 'link', 'f'), root), false);
});

// #728: an Orca skill folder recorded outside the roots is refused by the same guard, never removed (it is still reported).
test('undo: a recorded Orca skill folder outside the roots is left and reported, never removed', (t) => {
  const roots = [tmp(t)];
  const outside = tmp(t);
  const folder = path.join(outside, 'orca-cli');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'SKILL.md'), 'someone else\'s');
  const rows = [{ kind: 'orca-skill', path: folder, hash: digestPath(folder), home: roots[0] }];
  const report = undo(rows, roots);
  assert.deepEqual(report, [['left (outside home)', folder]]);
  assert.ok(fs.existsSync(path.join(folder, 'SKILL.md')), 'the copy outside the roots stays');
  // A row inside the roots is still removed while its digest matches.
  const inside = path.join(roots[0], '.agents', 'skills', 'orca-cli');
  fs.mkdirSync(inside, { recursive: true });
  fs.writeFileSync(path.join(inside, 'SKILL.md'), 'ours');
  assert.deepEqual(undo([{ kind: 'orca-skill', path: inside, hash: digestPath(inside), home: roots[0] }], roots), [['removed', inside]]);
  assert.ok(!fs.existsSync(inside));
});

test('undo: an Orca skill row whose path is already gone is not reported as edited', (t) => {
  const root = tmp(t);
  assert.deepEqual(undo([{ kind: 'orca-skill', path: path.join(root, '.agents', 'skills', 'gone'), hash: 'sha256:x', home: root }], [root]), []);
});

test('undo: an Orca skill row naming a root itself, or a folder holding one, is refused', (t) => {
  const home = tmp(t);
  const project = path.join(home, 'work', 'project');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'mine.txt'), 'keep');
  for (const target of [home, project, path.join(home, 'work')]) {
    const report = undo([{ kind: 'orca-skill', path: target, hash: digestPath(target), home }], [home, project]);
    assert.ok(report[0][0].startsWith('left'), `${target}: ${report[0][0]}`);
    assert.ok(fs.existsSync(path.join(project, 'mine.txt')), 'nothing was removed');
  }
});

test('undo: a recorded Orca skill link that now dangles is removed', (t) => {
  const root = tmp(t);
  if (!canSymlink(t, root)) return t.skip('symlink creation needs developer mode on Windows');
  const link = path.join(root, '.claude', 'skills', 'orca-cli');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.join(root, '.agents', 'skills', 'orca-cli'), link);
  assert.deepEqual(undo([{ kind: 'orca-skill', path: link, hash: digestPath(link), home: root }], [root]), [['removed', link]]);
  assert.equal(digestPath(link), null);
});
