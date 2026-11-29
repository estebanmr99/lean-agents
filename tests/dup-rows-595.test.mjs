// #595: two tools editing one file must be one plan row (and one write), not two rows that overwrite each other.
// Temp HOMEs, --no-exec.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { plan, apply } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const INSTALL = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'copilot-usage', '--network', 'on', '--lang', 'en', '--profile', 'none'];
const lean = (home, args) => {
  const r = spawnSync(process.execPath, [ENGINE, '--home', home, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout;
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-dup-595-'));
const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const meterFile = (home) => path.join(home, '.config', 'opencode', 'plugins', 'copilot-usage-tui', 'tui.js');

// The engine repro: an old DCP entry plus a hand-made meter in cli.json. One file, one row.
test('--update --dry-run --json lists cli.json once with both edits', () => {
  const home = tmp();
  lean(home, INSTALL);
  const plugin = meterFile(home);
  put(plugin, '// lean-agents#123 hand copy\nexport default (api) => { api.command.register({}); }\n');
  put(path.join(home, '.config', 'opencode', 'cli.json'), JSON.stringify({
    plugins: ['@tarquinen/opencode-dcp@3.2.0', pathToFileURL(plugin).href],
  }, null, 2));
  const out = lean(home, ['--update', '--dry-run', '--yes', '--json', '--add-tools', 'copilot-usage', '--no-exec']);
  const rows = JSON.parse(out).files.filter((f) => f.path === '~/.config/opencode/cli.json');
  assert.equal(rows.length, 1, `cli.json must be one row, got ${rows.length}`);
  assert.match(rows[0].note, /hand-made copilot-usage/);
});

// The root cause, without the adapter's local merge: plan gets two json actions on one path.
test('plan merges same-path json actions into one row and one write', () => {
  const home = tmp();
  const file = path.join(home, '.config', 'opencode', 'cli.json');
  put(file, '{\n  "keep": true\n}\n');
  const actions = [
    { kind: 'json', path: file, note: 'first reason', edits: [{ path: ['a'], value: 1, mode: 'set' }] },
    { kind: 'json', path: file, note: 'second reason', edits: [{ path: ['b'], value: 2, mode: 'set' }] },
  ];
  const rows = plan(actions, [home]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].note, 'first reason; second reason');
  apply(rows, path.join(home, 'backup'), home, [home], []);
  assert.deepEqual(parse(fs.readFileSync(file, 'utf8')), { keep: true, a: 1, b: 2 });
});

test('install then --uninstall restores every same-file edit, cli.json included', () => {
  const home = tmp();
  const file = path.join(home, '.config', 'opencode', 'cli.json');
  const plugin = meterFile(home);
  put(plugin, '// lean-agents#123 hand copy\nexport default (api) => { api.command.register({}); }\n');
  const original = `{\n  // mine\n  "plugins": ["keep-me", ${JSON.stringify(pathToFileURL(plugin).href)}]\n}\n`;
  put(file, original);
  lean(home, INSTALL);
  assert.deepEqual(parse(fs.readFileSync(file, 'utf8')).plugins, ['keep-me']);
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});