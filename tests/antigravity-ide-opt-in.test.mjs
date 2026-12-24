// The Antigravity IDE is opt-in (--antigravity-ide); the default no longer installs the agent platform app either (#1). Temp HOME only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { antigravityPrereqs } from '../scripts/lib/system.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agy-opt-in-'));
const WINGET_ABSENT = () => ({ ok: false, failed: false, status: 0x8A150014 });

// The IDE is missing on this machine: neither app folder exists, whatever the host has installed.
const NO_APPS = () => false;
test('IDE on macOS: brew installs the antigravity-ide cask, with an uninstall undo', () => {
  const ide = antigravityPrereqs('brew', 'darwin', tmp(), true, undefined, NO_APPS).filter((c) => c.run?.some((r) => r.includes('antigravity-ide')));
  assert.equal(ide.length, 1);
  assert.deepEqual(ide[0].run, [['brew', 'install', '--cask', 'antigravity-ide']]);
  assert.deepEqual(ide[0].undo, [['brew', 'uninstall', '--cask', 'antigravity-ide']]);
});

test('IDE on Windows: winget installs Google.AntigravityIDE at user scope, with an uninstall undo', () => {
  const ide = antigravityPrereqs('winget', 'win32', tmp(), true, WINGET_ABSENT, NO_APPS).find((c) => c.run?.some((r) => r.includes('Google.AntigravityIDE')));
  assert.ok(ide, 'IDE step planned');
  assert.ok(ide.run[0].includes('--scope') && ide.run[0].includes('user'));
  assert.deepEqual(ide.undo, [['winget', 'uninstall', '--id', 'Google.AntigravityIDE', '-e']]);
});

test('default: neither the IDE nor the agent platform app is planned on macOS or Windows', () => {
  for (const [pm, platform] of [['brew', 'darwin'], ['winget', 'win32']]) {
    const text = JSON.stringify(antigravityPrereqs(pm, platform, tmp()));
    assert.doesNotMatch(text, /antigravity-ide|AntigravityIDE|--cask","antigravity"|Google\.Antigravity"/, platform);
  }
});

// --no-exec plans skip prerequisite steps entirely (lean.mjs prereqCommands runs only with exec), so the plan shows no IDE line either way.
test('dry run: default plan has no IDE line; --antigravity-ide is accepted', () => {
  const home = tmp();
  const run = (extra) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--no-exec', '--yes', '--dry-run', '--agents', 'claude,antigravity', '--all-tools', ...extra], { encoding: 'utf8', env: hermeticEnv(home) });
  const plain = run([]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout + plain.stderr, /antigravity-ide|AntigravityIDE|Antigravity IDE/);
  const ide = run(['--antigravity-ide']);
  assert.equal(ide.status, 0, ide.stderr);
});
