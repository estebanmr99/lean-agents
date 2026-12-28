// `--dry-run --json` is a read-only plan, so it needs no --yes and must not open menus (#6). Temp HOME, no commands run.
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
const lean = (home, args) => spawnSync(process.execPath, [LEAN, '--home', home, '--no-exec', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: hermeticEnv(home) });

test('--dry-run --json without --yes exits 0 and prints JSON', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-dry-json-'));
  const r = lean(home, ['--dry-run', '--json', '--agents', 'claude', '--no-tools']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotThrow(() => JSON.parse(r.stdout));
});

test('--json without --dry-run still needs --yes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-json-guard-'));
  const r = lean(home, ['--json', '--agents', 'claude', '--no-tools']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--json needs --yes/);
});

test('#717: --dry-run --json never prints the home, even with the drive letter in the other case', { skip: process.platform !== 'win32' }, () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-json-case-'));
  const home = real[0] === real[0].toLowerCase() ? real[0].toUpperCase() + real.slice(1) : real[0].toLowerCase() + real.slice(1);
  const r = lean(home, ['--dry-run', '--json', '--agents', 'claude,opencode-v2', '--all-tools']);
  assert.equal(r.status, 0, r.stderr);
  const text = JSON.stringify(JSON.parse(r.stdout)).replace(/\\\\/g, '\\').toLowerCase();
  for (const h of [real, real.replace(/\\/g, '/')]) assert.ok(!text.includes(h.toLowerCase()), `home leaked: ${h}`);
  const applied = lean(home, ['--yes', '--json', '--agents', 'claude', '--no-tools']); // printApplied path
  assert.equal(applied.status, 0, applied.stderr);
  const text2 = JSON.stringify(JSON.parse(applied.stdout)).replace(/\\\\/g, '\\').toLowerCase();
  for (const h of [real, real.replace(/\\/g, '/')]) assert.ok(!text2.includes(h.toLowerCase()), `home leaked: ${h}`);
});
