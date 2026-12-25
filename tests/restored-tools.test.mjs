// Tools restored after the 2.0.0 prune: DCP, Ponytail, i-have-adhd, Codeburn and the terminal app installers.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { parse } from 'jsonc-parser';
import { PINS, npmSpec } from '../scripts/lib/pins.mjs';
import { appUpdateRows, appRowLine, appAdoptAction, appAdoptHint, compareAppVersions } from '../scripts/lib/update-plan.mjs';
import { terminalCommands } from '../scripts/lib/terminals.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--no-exec', ...args], { encoding: 'utf8', env: env(home) });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-restored-'));
const oc = (home) => path.join(home, '.config', 'opencode');
const plugins = (home) => parse(fs.readFileSync(path.join(oc(home), 'opencode.jsonc'), 'utf8')).plugins;
const dcp = PINS['opencode-dcp'].source;

test('app rows: a managed app behind its pin updates, a user-installed one is left alone, equal or newer is skipped', () => {
  const pinned = PINS['orca-app'].version;
  const rows = appUpdateRows({ pins: PINS, platform: 'win32', installed: { orca: '1.0.0' }, managed: ['orca'] });
  assert.deepEqual(rows.map((r) => [r.app, r.action]), [['orca', 'update']]);
  assert.equal(appRowLine(rows[0]), `orca app 1.0.0 -> ${pinned}`);
  const [own] = appUpdateRows({ pins: PINS, platform: 'win32', installed: { orca: '1.0.0' }, managed: [] });
  assert.equal(own.action, 'own');
  assert.equal(appAdoptHint(own), `! Orca app 1.0.0 -> ${pinned} is not managed: run --update --install-terminal orca to update it`);
  assert.equal(appAdoptAction({ row: own, canAsk: true, declined: ['orca'] }), 'hint', 'a remembered no is not asked again');
  assert.equal(appAdoptAction({ row: own, canAsk: true, declined: ['orca'], requested: ['orca'] }), 'adopt');
  assert.deepEqual(appUpdateRows({ pins: PINS, platform: 'win32', installed: { orca: pinned }, managed: ['orca'] }), []);
  assert.equal(compareAppVersions('0.2026.11.04.08.17.stable_01', '0.2026.11.04.08.17.stable_06'), -1);
});

test('app installers: only on a real home, pinned url and sha256, adopted apps are never uninstalled', () => {
  const winEnv = { LOCALAPPDATA: 'D:\\home\\AppData\\Local' };
  const base = { home: 'D:\\home', terminals: ['orca'], installTerminals: ['orca'], agents: [], platform: 'win32', env: winEnv, readEnv: () => null };
  assert.equal(terminalCommands({ ...base, system: false }).filter((c) => /Install Orca app/.test(c.desc)).length, 0);
  const [orca] = terminalCommands(base).filter((c) => /Install Orca app/.test(c.desc));
  const argv = orca.run.flat();
  assert.ok(argv.includes(PINS['orca-app'].url['windows-x64']));
  assert.ok(argv.includes(PINS['orca-app'].sha256['windows-x64']));
  assert.equal(orca.undo.length, 1);
  const [adopted] = terminalCommands({ ...base, adoptedTerminals: ['orca'] }).filter((c) => /Orca app/.test(c.desc));
  assert.deepEqual(adopted.undo, []);
});

test('dcp is skipped without opencode-v2, and --ponytail-mode rejects unknown modes', () => {
  const home = tmp();
  const r = run(home, ['--yes', '--dry-run', '--json', '--agents', 'claude', '--tools', 'dcp,ponytail']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /dcp skipped: it only works with opencode-v2/);
  assert.deepEqual(JSON.parse(r.stdout).tools.filter((t) => ['dcp', 'ponytail'].includes(t)), ['ponytail']);
  const bad = run(home, ['--yes', '--dry-run', '--agents', 'claude', '--tools', 'ponytail', '--ponytail-mode', 'loud']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /--ponytail-mode/);
});

test('extra DCP TUI entry: doctor flags the cli.json entry, --update removes it, --uninstall puts it back', () => {
  const home = tmp();
  assert.equal(run(home, ['--yes', '--agents', 'opencode-v2', '--tools', 'dcp']).status, 0);
  const cli = path.join(oc(home), 'cli.json');
  const before = `{ "plugins": ["${dcp}@3.1.15", "mine"] }\n`;
  fs.writeFileSync(cli, before);
  assert.match(run(home, ['--doctor']).stdout, /DCP extra TUI entry.*cli\.json/);
  assert.equal(run(home, ['--update', '--yes']).status, 0);
  assert.deepEqual(parse(fs.readFileSync(cli, 'utf8')).plugins, ['mine']);
  assert.doesNotMatch(run(home, ['--doctor']).stdout, /DCP extra TUI entry/);
  assert.equal(run(home, ['--uninstall', '--yes']).status, 0);
  assert.equal(fs.readFileSync(cli, 'utf8'), before);
});

test('--remove-tools dcp,ponytail drops only their plugin entries from a shared opencode.jsonc', () => {
  const home = tmp();
  fs.mkdirSync(oc(home), { recursive: true });
  const mine = '{\n  // mine\n  "plugins": ["my-plugin"]\n}\n';
  fs.writeFileSync(path.join(oc(home), 'opencode.jsonc'), mine);
  assert.equal(run(home, ['--yes', '--agents', 'opencode-v2', '--tools', 'dcp,ponytail,codeburn']).status, 0);
  assert.deepEqual(plugins(home), ['my-plugin', npmSpec('ponytail'), npmSpec('opencode-dcp')]);
  const r = run(home, ['--yes', '--remove-tools', 'dcp,ponytail']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(plugins(home), ['my-plugin']);
  assert.ok(!fs.existsSync(path.join(oc(home), 'dcp.jsonc')));
  const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.ok(state.options.tools.includes('codeburn') && !state.options.tools.includes('dcp'));
  assert.equal(run(home, ['--uninstall', '--yes']).status, 0);
  assert.equal(fs.readFileSync(path.join(oc(home), 'opencode.jsonc'), 'utf8'), mine);
});
