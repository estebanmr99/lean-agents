// The how-to-use summary page (#181, back in 2.2.0).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { renderSummary, canOpen } from '../scripts/lib/summary-html.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const lean = path.join(import.meta.dirname, '..', 'scripts', 'lean.mjs');

test('renderSummary: escapes, hides the home path, lists failures, picks the language', () => {
  const home = '/Users/someone';
  const state = { options: { agents: ['claude'], tools: ['rtk'], lang: 'es' }, files: [{ path: `${home}/.claude/CLAUDE.md` }], commands: [{ desc: 'install <x>', ok: true }, { desc: `rm ${home}/y`, ok: false }] };
  const html = renderSummary({ state, version: '2.2.0', home });
  assert.match(html, /<html lang="es">/);
  assert.match(html, /install &lt;x&gt;/);
  assert.match(html, /class="bad"/);
  assert.doesNotMatch(html, /\/Users\/someone/);
  assert.doesNotMatch(html, /<script|https?:\/\//);
});

test('canOpen: never under CI, --json, a dry run or without a terminal', () => {
  assert.equal(canOpen({ tty: true, env: {} }), true);
  assert.equal(canOpen({ tty: true, env: { CI: 'true' } }), false);
  assert.equal(canOpen({ tty: true, json: true, env: {} }), false);
  assert.equal(canOpen({ tty: true, dryRun: true, env: {} }), false);
  assert.equal(canOpen({ tty: false, env: {} }), false);
});

test('install writes summary.html in the state dir; --uninstall removes it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-summary-'));
  try {
    const run = (...a) => spawnSync(process.execPath, [lean, '--home', home, '--yes', '--no-exec', ...a], {
      encoding: 'utf8',
      input: '',
      env: hermeticEnv(tempRoot()),
    });
    const r = run('--agents', 'claude', '--tools', 'caveman', '--privacy', 'standard', '--lang', 'en');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const file = path.join(home, '.config', 'lean-agents', 'summary.html');
    assert.ok(fs.existsSync(file), r.stdout);
    assert.match(fs.readFileSync(file, 'utf8'), /How to use/);
    assert.equal(run('--uninstall').status, 0);
    assert.ok(!fs.existsSync(file));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
