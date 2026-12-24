// Regression tests for #726: rules header personal-rules paths (item 18) and "All on" keeping updaters on (item 20).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'jsonc-parser';
import { renderRules } from '../scripts/lib/render.mjs';
import { preset, updaterMode } from '../scripts/lib/network.mjs';
import { sha } from '../scripts/lib/fsops.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const NET_BASE = ['--yes', '--no-exec', '--no-tools', '--no-core', '--no-gh', '--no-bun', '--lang', 'en', '--profile', 'github-copilot'];

function runLean(home, args) {
  const env = hermeticEnv(home, { DISABLE_AUTOUPDATER: undefined });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, `lean failed:\n${r.stderr}\n${r.stdout}`);
  return r.stdout;
}

test('renderRules header names each agent personal-rules location and drops core/AGENTS.md (#726)', () => {
  const rendered = renderRules(ROOT, { lang: 'en', tools: [], agents: ['claude'] });
  const firstLine = rendered.split('\n')[0];
  assert.match(firstLine, /^<!-- managed by lean-agents:/);
  assert.doesNotMatch(firstLine, /core\/AGENTS\.md/);
  assert.ok(firstLine.includes('~/.claude/CLAUDE.md'), 'names Claude personal rules file'); // literal-tilde: rendered header doc text
  assert.ok(firstLine.includes('~/.copilot/copilot-instructions.md'), 'names Copilot personal rules file'); // literal-tilde: rendered header doc text
  assert.match(firstLine, /outside/i, 'mentions outside block');
  assert.match(firstLine, /OpenCode instructions/, 'names OpenCode instructions');
  assert.ok(firstLine.includes('~/.gemini/config/rules/'), 'names Antigravity rules dir'); // literal-tilde: rendered header doc text
  assert.match(firstLine, /Cursor settings UI/, 'names Cursor settings UI');
  assert.ok(firstLine.length <= 260, `header stays short (${firstLine.length} chars)`);
});

test('updaterMode is null when autoUpdate is on and set when off (#726)', () => {
  assert.equal(updaterMode({ network: preset('on') }), null);
  assert.equal(updaterMode({ network: preset('off') }), 'set');
  assert.equal(updaterMode({ network: { telemetry: 'off', autoUpdate: 'on', outbound: 'off' } }), null);
  assert.equal(updaterMode({ network: { telemetry: 'on', autoUpdate: 'off', outbound: 'on' } }), 'set');
});

test('--network on and default --yes leave tool auto-updaters on (no DISABLE_AUTOUPDATER, no update: disable) (#726)', (t) => {
  for (const flags of [['--network', 'on'], ['--privacy', 'standard'], []]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-726-on-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    runLean(home, [...NET_BASE, '--agents', 'claude,opencode-v2', ...flags]);
    const claudeSettings = parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.equal(claudeSettings.env?.DISABLE_AUTOUPDATER, undefined, `flags ${flags.join(' ')} must not write DISABLE_AUTOUPDATER`);
    const ocConfig = parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8'));
    assert.equal(ocConfig.update, undefined, `flags ${flags.join(' ')} must not write update: disable`);
  }
});

test('--network off and --auto-update off still disable updaters and --uninstall removes them (#726)', (t) => {
  for (const flags of [['--network', 'off'], ['--auto-update', 'off']]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-726-off-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const claudePath = path.join(home, '.claude', 'settings.json');
    const ocPath = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    runLean(home, [...NET_BASE, '--agents', 'claude,opencode-v2', ...flags]);
    assert.equal(parse(fs.readFileSync(claudePath, 'utf8')).env?.DISABLE_AUTOUPDATER, '1');
    assert.equal(parse(fs.readFileSync(ocPath, 'utf8')).update, 'disable');
    runLean(home, ['--uninstall', '--yes', '--no-exec']);
    assert.equal(fs.existsSync(claudePath), false);
    assert.equal(fs.existsSync(ocPath), false);
  }
});

test('switching from --network off to --network on removes lean-written updater keys and keeps user-set ones (#726)', (t) => {
  // 1) Lean-written keys are removed when switching to --network on.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-726-switch-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const claudePath = path.join(home, '.claude', 'settings.json');
  const ocPath = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  runLean(home, [...NET_BASE, '--agents', 'claude,opencode-v2', '--network', 'off']);
  assert.equal(parse(fs.readFileSync(claudePath, 'utf8')).env?.DISABLE_AUTOUPDATER, '1');
  assert.equal(parse(fs.readFileSync(ocPath, 'utf8')).update, 'disable');
  runLean(home, [...NET_BASE, '--agents', 'claude,opencode-v2', '--network', 'on']);
  assert.equal(parse(fs.readFileSync(claudePath, 'utf8')).env?.DISABLE_AUTOUPDATER, undefined);
  assert.equal(parse(fs.readFileSync(ocPath, 'utf8')).update, undefined);

  // 2) User-set values (never written by lean-agents) stay untouched under --network on.
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-726-user-'));
  t.after(() => fs.rmSync(userHome, { recursive: true, force: true }));
  const userClaude = path.join(userHome, '.claude', 'settings.json');
  const userOc = path.join(userHome, '.config', 'opencode', 'opencode.jsonc');
  fs.mkdirSync(path.dirname(userClaude), { recursive: true });
  fs.mkdirSync(path.dirname(userOc), { recursive: true });
  fs.writeFileSync(userClaude, JSON.stringify({ env: { DISABLE_AUTOUPDATER: '1' } }, null, 2) + '\n');
  fs.writeFileSync(userOc, JSON.stringify({ update: 'disable' }, null, 2) + '\n');
  runLean(userHome, [...NET_BASE, '--agents', 'claude,opencode-v2', '--network', 'on']);
  assert.equal(parse(fs.readFileSync(userClaude, 'utf8')).env?.DISABLE_AUTOUPDATER, '1');
  assert.equal(parse(fs.readFileSync(userOc, 'utf8')).update, 'disable');
});

test('seeded older All on state with recorded updater keys: --update removes them (#726)', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-726-seeded-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const claudePath = path.join(home, '.claude', 'settings.json');
  const ocPath = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  const statePath = path.join(home, '.config', 'lean-agents', 'state.json');
  fs.mkdirSync(path.dirname(claudePath), { recursive: true });
  fs.mkdirSync(path.dirname(ocPath), { recursive: true });
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const claudeText = JSON.stringify({ model: 'sonnet', env: { DISABLE_AUTOUPDATER: '1' } }, null, 2) + '\n';
  const ocText = JSON.stringify({ update: 'disable' }, null, 2) + '\n';
  fs.writeFileSync(claudePath, claudeText);
  fs.writeFileSync(ocPath, ocText);
  const state = {
    version: '2.2.1',
    options: {
      agents: ['claude', 'opencode-v2'],
      tools: [],
      privacy: 'standard',
      network: preset('on'),
      keepUpdater: false,
      gh: false,
      terminals: [],
      lang: 'en',
      profile: 'github-copilot',
      bun: false,
      shell: 'default',
    },
    files: [
      { kind: 'json', path: claudePath, existed: false, hash: sha(claudeText), applied: [{ path: ['env', 'DISABLE_AUTOUPDATER'], had: false, value: '1' }] },
      { kind: 'json', path: ocPath, existed: false, hash: sha(ocText), applied: [{ path: ['update'], had: false, value: 'disable' }] },
    ],
    commands: [],
  };
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');

  runLean(home, ['--update', '--yes', '--no-exec']);
  assert.equal(parse(fs.readFileSync(claudePath, 'utf8')).env?.DISABLE_AUTOUPDATER, undefined);
  assert.equal(parse(fs.readFileSync(ocPath, 'utf8')).update, undefined);
  assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).options.keepUpdater, true);
});
