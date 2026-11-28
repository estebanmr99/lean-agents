// #506: home shortening is case-insensitive on Windows at every call site, never matches a home inside a longer
// path, and stays byte-identical for ordinary POSIX paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { homeRel, tilde, describe } from '../scripts/lib/fsops.mjs';

const winHome = path.win32.join('D:\\Data', 'me'); // D:\Data\me
const winFile = path.win32.join(winHome, 'x.json');

test('#506: tilde only shortens the home at the start of a path, never one inside a longer path', () => {
  assert.equal(tilde('/opt/x/home/me/a /opt/me/b', '/opt/me', 'darwin'), '/opt/x/home/me/a ~/b'); // literal-tilde: explicit platform contract
  assert.equal(tilde('/opt/x/home/me/a', '/home/me', 'darwin'), '/opt/x/home/me/a');
  assert.equal(tilde('$ x d:\\data\\me\\a D:/Data/me/b', winHome, 'win32'), '$ x ~\\a ~/b'); // literal-tilde: explicit win32 contract
  assert.equal(tilde('/opt/me/a', '/opt/me', 'darwin'), '~/a'); // literal-tilde: explicit darwin contract
  assert.equal(tilde('file:///opt/me/x --a=/opt/me/y', '/opt/me', 'darwin'), 'file://~/x --a=~/y'); // literal-tilde: explicit darwin contract
  assert.equal(homeRel('/opt/me/a', '/opt/me', 'darwin'), '~/a'); // literal-tilde: explicit darwin contract
  assert.equal(homeRel('/opt/ME/a', '/opt/me', 'darwin'), '/opt/ME/a');
  assert.equal(homeRel(winFile.toLowerCase(), winHome, 'win32'), '~\\x.json'); // literal-tilde: explicit win32 contract
});

test('#506: describe shortens a mixed-case win32 home', () => {
  const planned = [{ status: 'create', path: path.win32.join('D:\\Data\\me', 'x') }];
  assert.equal(describe(planned, winHome, false, 'win32'), `  create    ~${path.win32.sep}x`);
});
