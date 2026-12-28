// Doctor reports what removed or rejected tools left behind, and never deletes it (#721). Temp HOME only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { staleLeftovers } from '../scripts/lib/leftovers.mjs';
import { homeRel } from '../scripts/lib/fsops.mjs';

const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-leftovers-'));
const put = (home, rel, text = 'x\n') => {
  const file = path.join(home, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const run = (home) => {
  const rows = [];
  const ok = doctor({ home, state: null, exec: false, env: { PATH: '' }, collect: rows });
  return { ok, rows: rows.filter((r) => /^(leftover (open-gsd-core|Graphify)|oh-my-openagent)$/.test(r.item)) };
};
const oc = path.join('.config', 'opencode');
const cache = path.join('.cache', 'opencode');

test('one row per tool, paths shortened to ~, nothing deleted or edited', () => {
  const home = tempHome();
  const files = [
    path.join('.claude', 'agents', 'gsd-planner.md'),
    path.join('.claude', 'skills', 'gsd-ship', 'SKILL.md'),
    path.join('.claude', 'skills', 'gsd-stats', 'SKILL.md'),
    path.join('.claude', 'hooks', 'gsd-check-update.js'),
    path.join('.claude', 'gsd-core', 'VERSION'),
    path.join('.cursor', 'hooks', 'gsd-cursor-stop.js'),
    path.join(oc, 'commands', 'gsd-quick.md'),
    path.join(oc, 'plugins', 'gsd-statusline', 'index.js'),
    path.join('.gsd', 'defaults.json'),
    path.join(cache, 'packages', '@opengsd', 'gsd-core@latest', 'package.json'),
    path.join(cache, 'packages', 'oh-my-openagent@latest', 'package.json'),
    path.join(cache, 'npm', 'oh-my-openagent@3.0.0', 'package.json'),
    path.join('.claude', 'skills', 'graphify', 'SKILL.md'),
    path.join(oc, 'skills', 'graphify', 'SKILL.md'),
  ].map((rel) => put(home, rel));
  files.push(put(home, path.join(oc, 'plugins', 'package.json'), '{"type":"commonjs"}\n'));
  const before = files.map((f) => fs.readFileSync(f, 'utf8'));

  const { rows } = run(home);
  assert.deepEqual(rows.map((r) => [r.item, r.status]).sort((a, b) => a[0].localeCompare(b[0])), [['leftover Graphify', 'note'], ['leftover open-gsd-core', 'note'], ['oh-my-openagent', 'note']]);
  const detail = (item) => rows.find((r) => r.item === item).detail;
  const shown = (...p) => homeRel(path.join(home, ...p), home);
  for (const p of [
    shown('.claude', 'agents', 'gsd-planner.md'), `${shown('.claude', 'skills', 'gsd-*')} (2)`, shown('.claude', 'gsd-core'),
    shown('.cursor', 'hooks', 'gsd-cursor-stop.js'), shown(oc, 'commands', 'gsd-quick.md'), shown(oc, 'plugins', 'package.json'),
    shown('.gsd'), shown(cache, 'packages', '@opengsd', 'gsd-core@latest'),
  ]) assert.ok(detail('leftover open-gsd-core').includes(p), p);
  assert.ok(detail('oh-my-openagent').includes(shown(cache, 'packages', 'oh-my-openagent@latest')));
  assert.ok(detail('oh-my-openagent').includes(shown(cache, 'npm', 'oh-my-openagent@3.0.0')));
  assert.ok(detail('leftover Graphify').includes(shown('.claude', 'skills', 'graphify')));
  assert.ok(detail('leftover Graphify').includes(shown(oc, 'skills', 'graphify')));
  for (const r of rows) {
    assert.match(r.detail, /delete by hand/);
    assert.match(r.detail, /check they are not your own/);
    assert.ok(!r.detail.includes(home), 'full home path not printed');
  }
  assert.deepEqual(files.map((f) => fs.readFileSync(f, 'utf8')), before);
  fs.rmSync(home, { recursive: true, force: true });
});

test('plugins/gsd-core.js is an error: it stops OpenCode from starting', () => {
  const home = tempHome();
  const plugin = put(home, path.join(oc, 'plugins', 'gsd-core.js'));
  const { ok, rows } = run(home);
  assert.equal(ok, false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'error');
  assert.match(rows[0].detail, /stops OpenCode from starting/);
  assert.ok(fs.existsSync(plugin));
  assert.deepEqual(staleLeftovers({ home }), [{ tool: 'open-gsd-core', path: plugin, breaks: true }]);
  fs.rmSync(home, { recursive: true, force: true });
});

test('a clean HOME, and look-alike user files, give no rows', () => {
  const home = tempHome();
  assert.deepEqual(run(home).rows, []);
  put(home, path.join(oc, 'plugins', 'package.json'), '{"type":"commonjs"}\n'); // no GSD file next to it: the user's own
  put(home, path.join('.claude', 'agents', 'my-gsd-notes.md'));
  put(home, path.join('.claude', 'skills', 'graph', 'SKILL.md'));
  assert.deepEqual(run(home).rows, []);
  fs.rmSync(home, { recursive: true, force: true });
});
