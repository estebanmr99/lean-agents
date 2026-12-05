// `--dry-run --json` is a read-only plan, so it needs no --yes and must not open menus (#6). Temp HOME, no commands run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const lean = (home, args) => spawnSync(process.execPath, [LEAN, '--home', home, '--no-exec', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home } });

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
