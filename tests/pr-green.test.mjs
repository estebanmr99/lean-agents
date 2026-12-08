import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, report, GH_FIELDS } from '../scripts/pr-green.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' });
const check = (name, bucket) => ({ name, bucket, state: bucket.toUpperCase() });

test('pr-green: no checks fails', () => {
  assert.equal(judge([]).ok, false);
});

test('pr-green: a pending check fails and is named', () => {
  const v = judge([check('build', 'pass'), check('e2e', 'pending')]);
  assert.equal(v.ok, false);
  assert.match(report(v, 2).join('\n'), /not green: e2e \(pending\)/);
});

test('pr-green: a failed check fails and is named', () => {
  const v = judge([check('build', 'pass'), check('windows', 'fail')]);
  assert.equal(v.ok, false);
  assert.match(report(v, 2).join('\n'), /not green: windows \(fail\)/);
});

test('pr-green: a cancelled check fails and is named', () => {
  const v = judge([check('build', 'cancel')]);
  assert.equal(v.ok, false);
  assert.match(report(v, 1).join('\n'), /not green: build \(cancel\)/);
});

test('pr-green: all passing is ok', () => {
  const v = judge([check('build', 'pass'), check('windows', 'pass')]);
  assert.equal(v.ok, true);
  assert.deepEqual(report(v, 2), ['2 check(s) green']);
});

test('pr-green: pass with skipping is ok and warns', () => {
  const v = judge([check('build', 'pass'), check('macos', 'skipping')]);
  assert.equal(v.ok, true);
  assert.deepEqual(report(v, 2), ['::warning::skipped: macos', '2 check(s) green, 1 skipped']);
});

test('pr-green: an unknown bucket fails closed', () => {
  assert.equal(judge([check('build', 'weird')]).ok, false);
});

test('pr-green: only fields listed by gh pr checks are requested', () => {
  assert.equal(GH_FIELDS, 'name,bucket,state');
});

test('pr-green: usage errors exit 2', () => {
  const r = cli([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node scripts\/pr-green\.mjs <pr>/);
  assert.equal(cli(['1', '2']).status, 2);
});
