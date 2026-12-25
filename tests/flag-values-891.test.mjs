// A value option followed by another flag, or by nothing, is a usage error (#891). Temp HOME and cwd, --no-exec.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

function run(args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flag-values-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = hermeticEnv(dir, { XDG_CONFIG_HOME: path.join(dir, '.config') });
  const r = spawnSync(process.execPath, [LEAN, ...args], { cwd: dir, encoding: 'utf8', env });
  return { ...r, dir };
}

test('--home --uninstall stops with a usage error and writes no --uninstall folder', () => {
  const r = run(['--home', '--uninstall', '--no-exec']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--home needs a path/);
  assert.equal(fs.existsSync(path.join(r.dir, '--uninstall')), false);
  assert.deepEqual(fs.readdirSync(r.dir).filter((n) => n.startsWith('-')), []);
});

for (const flag of ['--agents', '--tools', '--profile', '--lang', '--network', '--node']) {
  test(`${flag} followed by another flag is a usage error`, () => {
    const r = run([flag, '--dry-run', '--no-exec', '--yes']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`${flag} needs a value`));
    assert.doesNotMatch(r.stderr, /TypeError|cannot read/i);
  });
}

for (const flag of ['--home', '--project', '--custom-file', '--agents']) {
  test(`${flag} as the last argument is a usage error`, () => {
    const r = run(['--no-exec', '--dry-run', flag]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`${flag} needs a (path|value)`));
    assert.doesNotMatch(r.stderr, /TypeError|cannot read/i);
  });
}

test('a value that starts with one dash is still taken as the value', () => {
  // Only "--" marks a flag; a single-dash value (for example a folder named -x) stays allowed.
  const r = run(['--home', '-x', '--version']);
  assert.equal(r.status, 0, r.stderr);
});
