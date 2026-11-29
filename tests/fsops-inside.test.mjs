// Boundary checks resolve symlinks and fail closed (#645).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInside } from '../scripts/lib/fsops.mjs';
import { envDir } from '../scripts/lib/system.mjs';
import { findNvm } from '../scripts/lib/node-runtime.mjs';

const tmp = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-inside-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const canSymlink = (t, dir) => {
  try {
    fs.symlinkSync(dir, path.join(dir, '..', `${path.basename(dir)}-probe`));
    fs.unlinkSync(path.join(dir, '..', `${path.basename(dir)}-probe`));
    return true;
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    return false;
  }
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