// #872: PowerShell does not expand ~ in an argument, so the engine expands a leading ~ in its path flags itself.
// Temp home, no real HOME, --no-exec only.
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
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tilde-'));
const custom = { servers: [{ name: 'docs', command: 'docs-mcp' }] };

function write(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(custom));
}

function lean(h, args) {
  const env = hermeticEnv(h, { USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config') });
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
}

const dry = ['--yes', '--no-exec', '--dry-run', '--agents', 'claude'];

for (const spelling of ['~/x.json', '~\\x.json']) {
  test(`--custom-file ${spelling} resolves under --home`, () => {
    const h = home();
    write(path.join(h, 'x.json'));
    const r = lean(h, [...dry, '--custom-file', spelling]);
    assert.equal(r.status, 0, r.stderr);
  });
}

test('--home ~ is the real home and a missing file is named there', () => {
  // Fresh HOME env: os.homedir() follows it, so the real home is never read or written.
  const real = home();
  const env = hermeticEnv(real, { USERPROFILE: real, XDG_CONFIG_HOME: path.join(real, '.config') });
  const r = spawnSync(process.execPath, [LEAN, '--home', '~', '--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--custom-file', '~/x.json'], { encoding: 'utf8', env });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes(path.join(real, 'x.json')), r.stderr);
});

test('--custom-file ./ and an absolute path are unchanged', () => {
  const h = home();
  write(path.join(h, 'x.json'));
  const env = hermeticEnv(h, { USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config') });
  for (const value of ['./x.json', path.join(h, 'x.json')]) {
    const r = spawnSync(process.execPath, [LEAN, '--home', h, ...dry, '--custom-file', value], { encoding: 'utf8', cwd: h, env });
    assert.equal(r.status, 0, `${value}: ${r.stderr}`);
  }
});

test('--custom-file ./ resolves against the cwd, not --home', () => {
  const h = home();
  const cwd = fs.realpathSync(home());
  assert.notEqual(cwd, h);
  write(path.join(cwd, 'x.json'));
  const env = hermeticEnv(h, { USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config') });
  const r = spawnSync(process.execPath, [LEAN, '--home', h, ...dry, '--custom-file', './x.json'], { encoding: 'utf8', cwd, env });
  assert.equal(r.status, 0, r.stderr);
});

test('--project ./ resolves against the cwd, not --home', () => {
  const h = fs.realpathSync(home());
  const cwd = fs.realpathSync(home());
  assert.notEqual(cwd, h);
  const env = hermeticEnv(h, { USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config') });
  const args = [LEAN, '--home', h, '--yes', '--no-exec', '--project', './repo'];
  // Base reports a missing ./repo as a cwd path; that is the absolute form of the same resolution.
  fs.mkdirSync(path.join(cwd, 'repo'));
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', cwd, env });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(cwd, 'repo', 'AGENTS.md')), 'wrote AGENTS.md into the cwd repo');
  assert.ok(!fs.existsSync(path.join(h, 'repo')), 'nothing written under --home');
});

test('--project with no value fails instead of resolving the cwd', () => {
  const h = home();
  const r = lean(h, [...dry, '--project']);
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('--project'), r.stderr);
});

test('--project ~/repo resolves under the home it is written into', () => {
  const h = fs.realpathSync(home());
  fs.mkdirSync(path.join(h, 'repo'));
  const r = lean(h, ['--yes', '--no-exec', '--project', '~/repo', '--no-tools', '--lang', 'en']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(h, 'repo', 'AGENTS.md')), 'wrote AGENTS.md into the expanded repo');
});
