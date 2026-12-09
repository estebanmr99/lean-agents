import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAvailable, plan, skipNote, STEPS, stepArgs } from '../scripts/check.mjs';

test('check-script: every tool present runs every step in order', () => {
  const { run, skipped } = plan(['node', 'bash', 'shellcheck'], 'linux');
  assert.deepEqual(run.map((s) => s.name), ['lint-workflows', 'check-private', 'shellcheck', 'changelog', 'check-claims', 'check-stale', 'test']);
  assert.equal(skipped.length, 0);
});

test('check-script: without shellcheck the step is skipped with a note', () => {
  const { run, skipped } = plan(['node', 'bash'], 'linux');
  assert.deepEqual(run.map((s) => s.name), ['lint-workflows', 'check-private', 'changelog', 'check-claims', 'check-stale', 'test']);
  assert.deepEqual(skipped.map((s) => s.name), ['shellcheck']);
  assert.equal(skipNote(skipped[0], 'shellcheck'), 'skip shellcheck: shellcheck not installed');
});

test('check-script: without bash check-private is skipped with a note', () => {
  const { run, skipped } = plan(['node', 'shellcheck'], 'linux');
  assert.ok(!run.some((s) => s.needs === 'bash'), 'a step needs bash but bash is missing');
  assert.match(skipNote(skipped.find((s) => s.name === 'check-private'), 'bash'), /^skip check-private: bash not installed/);
});

test('check-script: on win32 check-private is skipped with a note even when bash exists (WSL)', () => {
  const { run, skipped } = plan(['node', 'bash', 'shellcheck'], 'win32');
  assert.deepEqual(run.map((s) => s.name), ['lint-workflows', 'shellcheck', 'changelog', 'check-claims', 'check-stale', 'test']);
  assert.match(skipNote(skipped.find((s) => s.name === 'check-private'), ''), /^skip check-private: Windows is not supported/);
});

test('check-script: with neither bash nor shellcheck the node steps still run', () => {
  const { run } = plan(['node'], 'linux');
  assert.deepEqual(run.map((s) => s.name), ['lint-workflows', 'changelog', 'check-claims', 'check-stale', 'test']);
  assert.equal(STEPS.length, 7);
});

test('check-script: a tool whose probe exits non-zero is not available', () => {
  const probe = () => ({ status: 1 });
  assert.equal(isAvailable('bash', probe), false);
  assert.equal(isAvailable('bash', () => ({ status: 0 })), true);
  assert.equal(isAvailable('bash', () => ({ error: new Error('ENOENT') })), false);
});

test('check-script: shellcheck gets the expanded list of shell files, no globs left', () => {
  const args = stepArgs(STEPS.find((s) => s.name === 'shellcheck'));
  assert.ok(args.includes('install.sh'));
  assert.ok(args.some((f) => /scripts[\\/].+\.sh$/.test(f)), args.join(' '));
  assert.ok(args.some((f) => /tests[\\/].+\.sh$/.test(f)), args.join(' '));
  assert.ok(!args.some((f) => f.includes('*')));
});

test('check-script: the gate runs check-claims and the #815 tests with node, no shell', () => {
  const claims = STEPS.find((s) => s.name === 'check-claims');
  assert.deepEqual([claims.cmd, claims.args, claims.needs], [null, ['scripts/check-claims.mjs'], 'node']);
  const test = STEPS.find((s) => s.name === 'test');
  assert.deepEqual([test.cmd, test.args, test.needs], [null, ['scripts/run-tests.mjs'], 'node']);
  assert.ok(STEPS.findIndex((s) => s.name === 'check-claims') < STEPS.findIndex((s) => s.name === 'test'));
});
