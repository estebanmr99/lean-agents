// The OpenCode 1 side-by-side install of 1.2.x, retired in 2.0 (#720). Temp HOME only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { leftovers, removeLeftovers } from '../scripts/lib/opencode1-legacy.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MARK = 'managed by lean-agents: OpenCode 1.x on its own frozen copy of the data (#80); removed by --uninstall';
const BASE = ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];

function lean(home, args) {
  const env = hermeticEnv(home, { XDG_CONFIG_HOME: undefined, XDG_DATA_HOME: undefined, COPILOT_HOME: undefined });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}

function layOut(home) {
  const root = path.join(home, '.local', 'share', 'lean-agents', 'opencode1');
  const record = { version: '1.19.0', dir: path.join(root, '1.19.0'), binary: path.join(root, '1.19.0', 'opencode'), binDir: path.join(root, 'bin'), pathEntry: false };
  for (const d of ['1.19.0', 'bin', 'data', 'state', 'config']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(record.binary, 'bin');
  fs.writeFileSync(path.join(root, 'data', 'keep'), 'sessions');
  return { root, record, shim: path.join(record.binDir, 'opencode1') };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-oc1-'));
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const row = (home) => JSON.parse(lean(home, ['--doctor', '--json', '--no-exec']).stdout).rows.find((r) => r.item.startsWith('opencode1'));

function installed() {
  const home = tmp();
  const r = lean(home, BASE);
  assert.equal(r.status, 0, r.out);
  return home;
}

test('--update keeps the record, --doctor notes it, --uninstall removes the binary and keeps the data (#720)', () => {
  const home = installed();
  const { root, record, shim } = layOut(home);
  fs.writeFileSync(shim, `#!/bin/sh\n# ${MARK}\n`);
  fs.writeFileSync(stateFile(home), JSON.stringify({ ...readState(home), opencode1: record }));

  const up = lean(home, ['--update', '--yes', '--no-exec']);
  assert.equal(up.status, 0, up.out);
  assert.deepEqual(readState(home).opencode1, record);

  const r = row(home);
  assert.equal(r?.status, 'note');
  assert.match(r.detail, /--uninstall` removes/);

  // The fixture's shim has no state.files record (as after a pruned record): removeLeftovers removes the marked file.
  const un = lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(un.status, 0, un.out);
  for (const gone of [record.binary, record.dir, shim, record.binDir]) assert.ok(!fs.existsSync(gone), `${gone} should be gone`);
  for (const kept of ['data', 'state', 'config']) assert.ok(fs.existsSync(path.join(root, kept)), kept);
  assert.ok(fs.existsSync(path.join(root, 'data', 'keep')));
});

test('--uninstall with a recorded PATH entry and --no-exec keeps the record on Windows (#720)', { skip: process.platform !== 'win32' }, () => {
  const home = installed();
  const { record } = layOut(home);
  fs.writeFileSync(stateFile(home), JSON.stringify({ ...readState(home), opencode1: { ...record, pathEntry: true } }));
  const un = lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(un.status, 1, un.out);
  assert.equal(readState(home).opencode1.pathEntry, true);
});

test('a hand-edited record outside the layout removes nothing (#720)', () => {
  const home = tmp();
  const { root, record } = layOut(home);
  const outside = path.join(home, 'mine');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'opencode'), 'user');
  fs.writeFileSync(path.join(root, 'data', 'opencode'), 'db');
  fs.writeFileSync(path.join(root, '..', 'opencode'), 'other');
  fs.writeFileSync(path.join(record.binDir, 'x'), '');
  const calls = [];
  for (const dir of [outside, path.join(root, 'data'), `${root}${path.sep}..`]) {
    const bad = { dir, binary: `${dir}${path.sep}opencode`, binDir: outside, pathEntry: true };
    const res = removeLeftovers(bad, { home, platform: 'win32', runPs: (...a) => { calls.push(a); return true; } });
    assert.deepEqual(res, { report: [], failed: false });
    assert.ok(fs.existsSync(bad.binary), bad.binary);
  }
  assert.equal(calls.length, 0);
});

test('without a record the doctor says delete by hand and --uninstall removes nothing (#720)', () => {
  const home = installed();
  const { record, shim } = layOut(home);
  fs.writeFileSync(shim, `#!/bin/sh\n# ${MARK}\n`);
  const r = row(home);
  assert.equal(r?.status, 'note');
  assert.match(r.detail, /by hand/);
  const un = lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(un.status, 0, un.out);
  assert.ok(fs.existsSync(record.binary));
  assert.ok(fs.existsSync(shim));
});

test('leftovers: nothing to report on a clean home or when only the data is left (#720)', () => {
  const home = tmp();
  assert.deepEqual(leftovers({ home, state: null }).paths, []);
  const { record } = layOut(home);
  fs.rmSync(record.dir, { recursive: true });
  assert.deepEqual(leftovers({ home, state: null }).paths, []);
});

test('Windows removes the PATH entry only when it was recorded for <root>/bin (#720)', () => {
  const home = tmp();
  const { record } = layOut(home);
  const calls = [];
  const go = (extra, platform = 'win32', ok = true) => removeLeftovers({ ...record, ...extra }, { home, platform, runPs: (script, dir) => { calls.push({ script, dir }); return ok; } });
  go({ pathEntry: false });
  go({ pathEntry: true, binDir: path.join(home, 'elsewhere') });
  go({ pathEntry: true }, 'darwin');
  assert.equal(calls.length, 0);
  const res = go({ pathEntry: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].dir, record.binDir);
  assert.match(calls[0].script, /OpenSubKey\('Environment'/);
  assert.equal(res.failed, false);
  assert.equal(go({ pathEntry: true }, 'win32', false).failed, true);
});
