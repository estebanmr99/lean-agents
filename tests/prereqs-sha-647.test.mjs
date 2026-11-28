// #647: the nvm and uv installer scripts are pinned by SHA256 and verified before they run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planPrereqs } from '../scripts/lib/prereqs.mjs';
import { PINS } from '../scripts/lib/pins.mjs';

const VERIFY = fileURLToPath(new URL('../scripts/lib/verify-sha256.mjs', import.meta.url));
const bare = (platform, extra = {}) => ({ platform, arch: 'x64', home: platform === 'win32' ? 'D:\\tools\\home' : '/tmp/x', has: {}, ...extra });
const by = (steps, id) => steps.find((s) => s.id === id);

// Index of the verify command in a step; the run command must come right after it.
const verifyAt = (step) => step.commands.findIndex((argv) => argv.includes(VERIFY) || argv.some((a) => /verify-sha256\.mjs$/.test(a)));
const assertVerifiedThenRun = (step, sha, runBins) => {
  const i = verifyAt(step);
  assert.notEqual(i, -1, `${step.id}: a verify-sha256.mjs command is planned`);
  assert.ok(step.commands[i].includes(sha), `${step.id}: the pinned sha256 rides along`);
  assert.ok(runBins.includes(step.commands[i + 1][0]), `${step.id}: the run command follows the verify`);
};

test('Linux without a package manager: nvm and uv scripts are hash-checked before they run', () => {
  const steps = planPrereqs(bare('linux'));
  assertVerifiedThenRun(by(steps, 'nvm'), PINS['nvm-installer'].sha256, ['env', 'bash']);
  assertVerifiedThenRun(by(steps, 'uv'), PINS['uv-installer'].sha256, ['sh']);
});

test('macOS without brew or nvm: the nvm script is hash-checked before it runs', () => {
  const steps = planPrereqs(bare('darwin'));
  assertVerifiedThenRun(by(steps, 'nvm'), PINS['nvm-installer'].sha256, ['env', 'bash']);
  assert.match(by(steps, 'nvm').commands[0].at(-1), /nvm-sh\/nvm\/v0\.41\.0\/install\.sh$/);
});

test('Windows: the nvm-windows setup is still hash-checked before it runs', () => {
  const nvm = by(planPrereqs(bare('win32', { has: { winget: true } })), 'nvm');
  assert.match(nvm.commands[1].join(' '), /[0-9a-f]{64}/);
  assert.match(nvm.commands[1].join(' '), /verify-sha256\.mjs/i);
  assert.match(nvm.commands[2][0], /nvm-setup\.exe$/);
});

test('verify-sha256: tampered content exits 1, deletes the file and names the mismatch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-sha647-'));
  const file = path.join(dir, 'uv-install.sh');
  fs.writeFileSync(file, 'tampered installer');
  const r = spawnSync(process.execPath, [VERIFY, file, PINS['uv-installer'].sha256], { encoding: 'utf8', env: {} });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /SHA256 mismatch/);
  assert.equal(fs.existsSync(file), false, 'the bad download is deleted');
});

test('verify-sha256: matching content exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-sha647-'));
  const file = path.join(dir, 'hello.txt');
  fs.writeFileSync(file, 'hello');
  const r = spawnSync(process.execPath, [VERIFY, file, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'], { encoding: 'utf8', env: {} });
  assert.equal(r.status, 0);
  assert.ok(fs.existsSync(file));
});