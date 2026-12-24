import './helpers/temp-cleanup.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { run } from '../scripts/run-tests.mjs';

function fixture(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  return file;
}

test('run-tests points temp dirs at a run root and removes it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-run-tests-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const pass = fixture(dir, 'pass.test.mjs', `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-x-'));
assert.match(path.basename(os.tmpdir()), /^lean-test-run-/);
fs.rmSync(dir, { recursive: true, force: true });
`);

  const { status, root } = run([pass]);
  assert.equal(status, 0);
  assert.equal(fs.existsSync(root), false);
});

test('run-tests removes the run root after a failing test', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-run-tests-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const fail = fixture(dir, 'fail.test.mjs', `
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
assert.match(path.basename(os.tmpdir()), /^lean-test-run-/);
assert.fail('fixture failure');
`);

  const { status, root } = run([fail]);
  assert.notEqual(status, 0);
  assert.equal(fs.existsSync(root), false);
});