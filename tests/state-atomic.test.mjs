// state.json is replaced atomically: a failed write leaves the old file intact and no temp file behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writePrivateAtomic } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const posix = process.platform !== 'win32';
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-atomic-')));
const temps = (dir) => fs.readdirSync(dir).filter((n) => n.includes('.tmp'));

test('a failed rename leaves the old state.json byte-for-byte intact and no temp file', () => {
  const dir = tmp();
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file, '{"old":1}\n', { mode: 0o600 });
  assert.throws(() => writePrivateAtomic(file, '{"new":2}\n', { rename: () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } }), /disk full/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"old":1}\n');
  assert.deepEqual(temps(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failed write leaves the old state.json byte-for-byte intact and no temp file', () => {
  const dir = tmp();
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file, '{"old":1}\n', { mode: 0o600 });
  const real = fs.writeFileSync;
  // Fail when state.json gets its text; the test runner's own writes are strings.
  const patched = (target, data, ...rest) => {
    if (data === '{"new":2}\n') {
      real(target, '{"new":');
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    }
    return real(target, data, ...rest);
  };
  fs.writeFileSync = patched;
  try {
    assert.throws(() => writePrivateAtomic(file, '{"new":2}\n'), /no space left/);
  } finally {
    fs.writeFileSync = real;
  }
  assert.equal(fs.readFileSync(file, 'utf8'), '{"old":1}\n');
  assert.deepEqual(temps(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('state.json stays an intact record when the engine runs', () => {
  const home = tmp();
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  process.env.LEAN_AGENTS_NODE ??= '24.22.2';
  const run = (...args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec', ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  };
  run('--agents', 'claude,opencode-v2', '--all-tools');
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(file, 'utf8')));
  assert.deepEqual(temps(path.dirname(file)), []);
  if (posix) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.rmSync(home, { recursive: true, force: true });
});
