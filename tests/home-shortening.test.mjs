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

test('#541: tilde shortens a home right after a Windows long-path prefix', () => {
  // The drive is split off so the public-repo privacy scan does not read this fixture as a real home path.
  const home = 'C:' + String.raw`\Users\someone`;
  const fwd = 'C:' + '/Users/someone';
  const long = '\\\\?\\';
  assert.equal(tilde(long + home + '\\.claude\\x', home, 'win32'), long + '~\\.claude\\x'); // literal-tilde: explicit win32 contract
  assert.equal(tilde('//?/' + fwd + '/.claude/x', home, 'win32'), '//?/~/.claude/x'); // literal-tilde: explicit win32 contract
  assert.equal(tilde(long + home.toLowerCase() + '\\x', home, 'win32'), long + '~\\x'); // literal-tilde: explicit win32 contract (#493 case rule)
  assert.equal(tilde('foo\\?\\' + home + '\\x', home, 'win32'), 'foo\\?\\' + home + '\\x'); // needs the full prefix
  assert.equal(tilde('X:\\opt\\' + home + '\\x', home, 'win32'), 'X:\\opt\\' + home + '\\x'); // #506 boundary
  assert.equal(tilde('/opt/home/someone/x', '/home/someone', 'linux'), '/opt/home/someone/x');
});

test('#506: describe shortens a mixed-case win32 home', () => {
  const planned = [{ status: 'create', path: path.win32.join('D:\\Data\\me', 'x') }];
  assert.equal(describe(planned, winHome, false, 'win32'), `  create    ~${path.win32.sep}x`);
});

test('#717: tilde shortens a bare home at the end of the text or before a space, in any drive case', () => {
  const home = 'C:' + String.raw`\Users\someone`; // drive split off for the privacy scan
  assert.equal(tilde('home is ' + home.replace('C:', 'c:'), home, 'win32'), 'home is ~'); // literal-tilde: explicit win32 contract
  assert.equal(tilde(`"${home}" x`, home, 'win32'), '"~" x'); // literal-tilde: explicit win32 contract
  assert.equal(tilde(home + '2\\x ' + home + '.bak', home, 'win32'), home + '2\\x ' + home + '.bak'); // a longer name is not the home
  assert.equal(tilde('/opt/me', '/opt/me', 'darwin'), '~'); // literal-tilde: explicit darwin contract
  assert.equal(tilde('/opt/meow/x', '/opt/me', 'darwin'), '/opt/meow/x');
  assert.equal(tilde('/opt/meé/x in /opt/me.', '/opt/me', 'darwin'), '/opt/meé/x in ~.'); // literal-tilde: explicit darwin contract
  assert.equal(homeRel('c:' + home.slice(2) + '\\x', home, 'win32'), '~\\x'); // literal-tilde: explicit win32 contract
  const lower = 'c:' + home.slice(2);
  assert.equal(tilde(home + '\\x', lower, 'win32'), '~\\x'); // literal-tilde: explicit win32 contract (lowercase home, uppercase path)
  assert.equal(homeRel(home + '\\x', lower, 'win32'), '~\\x'); // literal-tilde: explicit win32 contract
  assert.equal(homeRel(home, lower, 'win32'), '~'); // literal-tilde: explicit win32 contract
  assert.equal(tilde('run `cd /opt/me`', '/opt/me', 'darwin'), 'run `cd ~`'); // literal-tilde: explicit darwin contract
  assert.equal(tilde('/opt/me+1/x /opt/me..bak /opt/me@x', '/opt/me', 'darwin'), '/opt/me+1/x /opt/me..bak /opt/me@x');
});
