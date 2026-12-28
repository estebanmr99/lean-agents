// #713: a harness step that failed in an earlier run is a note once that harness works, and stays an error while it does not.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const lean = path.join(import.meta.dirname, '..', 'scripts', 'lean.mjs');

test('doctor: an old failed agy update is a note while agy is installed, an error when it is gone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-713-'));
  try {
    const run = (...a) => spawnSync(process.execPath, [lean, '--home', home, '--yes', '--no-exec', ...a], {
      encoding: 'utf8',
      input: '',
      env: hermeticEnv(tempRoot()),
    });
    assert.equal(run('--agents', 'claude', '--tools', 'caveman', '--privacy', 'standard', '--lang', 'en').status, 0);
    const file = path.join(home, '.config', 'lean-agents', 'state.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    const desc = 'update Antigravity CLI 1.5.3 (pinned Windows zip)';
    state.commands.push({ desc, ok: false, harness: 'antigravity', harnessSource: 'zip', undo: [] });
    const rowFor = (agy, extra = {}) => {
      state.harnesses = agy ? { antigravity: { version: '1.5.25', path: '/x/agy', source: 'zip', owner: 'lean', ...extra } } : {};
      fs.writeFileSync(file, JSON.stringify(state));
      return JSON.parse(run('--doctor', '--json').stdout).rows.find((r) => r.item === desc);
    };
    assert.deepEqual([rowFor(true).status, rowFor(true).detail], ['note', 'failed in an earlier run; antigravity 1.5.25 is installed now']);
    assert.equal(rowFor(false).status, 'error');
    // A copy that is not lean's own zip install (yours, or another source) does not hide the failure.
    assert.equal(rowFor(true, { owner: 'yours' }).status, 'error');
    assert.equal(rowFor(true, { source: 'npm' }).status, 'error');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
