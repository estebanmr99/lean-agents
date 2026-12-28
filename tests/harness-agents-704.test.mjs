// Regression tests for #704: --install-harness configures installed agents and empty prior.agents is not printed.
import './helpers/temp-cleanup.mjs';
import './stub-orca.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { which, quiet } from '../scripts/lib/system.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-704-'));
  try {
    return fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function runLean(home, args, extraEnv = {}) {
  const emptyBin = path.join(home, 'empty-bin');
  fs.mkdirSync(emptyBin, { recursive: true });
  const env = hermeticEnv(home, {
    XDG_CONFIG_HOME: path.join(home, '.config'),
    PATH: emptyBin,
    ...extraEnv,
  });
  return spawnSync(process.execPath, [LEAN, '--home', home, ...args], { cwd: ROOT, encoding: 'utf8', env });
}

test('--install-harness claude,opencode-v2 with no state and nothing on PATH configures both agents', () => {
  withTempHome((home) => {
    const jsonRes = runLean(home, ['--no-exec', '--dry-run', '--json', '--yes', '--install-harness', 'claude,opencode-v2']);
    assert.equal(jsonRes.status, 0, jsonRes.stderr || jsonRes.stdout);
    const plan = JSON.parse(jsonRes.stdout);
    assert.deepEqual(plan.agents, ['claude', 'opencode-v2']);
    assert.ok(plan.files.some((f) => f.path.endsWith(path.join('.claude', 'CLAUDE.md'))), 'claude rules action planned');
    assert.ok(plan.files.some((f) => f.path.endsWith(path.join('opencode', 'opencode.jsonc'))), 'opencode-v2 config action planned');

    const textRes = runLean(home, ['--no-exec', '--dry-run', '--yes', '--install-harness', 'claude,opencode-v2']);
    assert.equal(textRes.status, 0, textRes.stderr || textRes.stdout);
    assert.doesNotMatch(textRes.stdout, /plan for no agents/);
    assert.doesNotMatch(textRes.stdout, /No supported agent found/);
  });
});

test('--install-harness antigravity --antigravity-app --yes plans antigravity and the App step (#898)', () => {
  withTempHome((home) => {
    const jsonRes = runLean(home, ['--no-exec', '--dry-run', '--json', '--yes', '--install-harness', 'antigravity', '--antigravity-app']);
    assert.equal(jsonRes.status, 0, jsonRes.stderr || jsonRes.stdout);
    const plan = JSON.parse(jsonRes.stdout);
    assert.deepEqual(plan.agents, ['antigravity']);
    assert.ok(plan.files.some((f) => f.path.includes('.gemini')), 'antigravity config action planned');

    const hostHasApp = fs.existsSync('/Applications/Antigravity.app') || fs.existsSync('/Library/Application Support/Antigravity/admin_settings.json');
    if (process.platform === 'darwin' && !hostHasApp && which('brew') && !quiet(['brew', 'list', '--cask', 'antigravity']).ok) {
      const execDry = runLean(home, ['--dry-run', '--json', '--yes', '--install-harness', 'antigravity', '--antigravity-app'], { PATH: path.dirname(which('brew')) });
      assert.equal(execDry.status, 0, execDry.stderr || execDry.stdout);
      const execPlan = JSON.parse(execDry.stdout);
      assert.ok(execPlan.commands.some((c) => c.desc === 'install the Antigravity App'), 'App install step planned');
    }
  });
});

test('--agents claude --install-harness opencode-v2 includes both agents', () => {
  withTempHome((home) => {
    const res = runLean(home, ['--no-exec', '--dry-run', '--json', '--yes', '--agents', 'claude', '--install-harness', 'opencode-v2']);
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const plan = JSON.parse(res.stdout);
    assert.deepEqual(plan.agents, ['claude', 'opencode-v2']);
  });
});

test('saved-setup note is omitted when prior.agents is empty and shown when non-empty', () => {
  withTempHome((home) => {
    const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const writeState = (agents) => fs.writeFileSync(stateFile, JSON.stringify({
      version: '2.1.1',
      options: { agents, tools: [], profile: null },
      files: [],
      commands: [],
    }));

    writeState([]);
    const emptyPrior = runLean(home, ['--no-exec', '--dry-run', '--yes', '--agents', 'claude']);
    assert.equal(emptyPrior.status, 0, emptyPrior.stderr || emptyPrior.stdout);
    assert.doesNotMatch(emptyPrior.stdout, /saved setup is/);

    writeState(['claude']);
    const nonEmptyPrior = runLean(home, ['--no-exec', '--dry-run', '--yes', '--agents', 'opencode-v2']);
    assert.equal(nonEmptyPrior.status, 0, nonEmptyPrior.stderr || nonEmptyPrior.stdout);
    assert.match(nonEmptyPrior.stdout, /Note: your saved setup is claude with profile none; this run changes it\./);
  });
});
