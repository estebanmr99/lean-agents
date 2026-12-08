// Regression tests for #726: rules header personal-rules paths (item 18) and "All on" keeping updaters on (item 20).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'jsonc-parser';
import { renderRules } from '../scripts/lib/render.mjs';
import { preset, updaterMode } from '../scripts/lib/network.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const NET_BASE = ['--yes', '--no-exec', '--no-tools', '--no-core', '--no-gh', '--no-bun', '--lang', 'en', '--profile', 'anthropic-api'];

function runLean(home, args) {
  const env = { ...process.env, HOME: home };
  delete env.DISABLE_AUTOUPDATER;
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
    runLean(home, [...NET_BASE, '--agents', 'claude,opencode-v2', ...flags]);
    const claudeSettings = parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.equal(claudeSettings.env?.DISABLE_AUTOUPDATER, '1');
    const ocConfig = parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8'));
    assert.equal(ocConfig.update, 'disable');
    runLean(home, ['--uninstall', '--yes', '--no-exec']);
    const afterClaude = path.join(home, '.claude', 'settings.json');
    if (fs.existsSync(afterClaude)) assert.equal(parse(fs.readFileSync(afterClaude, 'utf8')).env?.DISABLE_AUTOUPDATER, undefined);
    const afterOc = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    if (fs.existsSync(afterOc)) assert.equal(parse(fs.readFileSync(afterOc, 'utf8')).update, undefined);
  }
});

test('existing machine with prior recorded DISABLE_AUTOUPDATER: --update leaves it in place, --uninstall removes it (#726)', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-726-existing-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  // Seed a machine that previously had DISABLE_AUTOUPDATER=1 and update: "disable" written by an older "All on" run.
  runLean(home, [...NET_BASE, '--agents', 'claude,opencode-v2', '--auto-update', 'off']);
  const statePath = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  state.options.network = preset('on');
  state.options.privacy = 'standard';
  state.options.keepUpdater = false;
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  // Re-running --update uses the new plan (no updater edits) and naturally leaves the prior recorded keys in place.
  runLean(home, ['--update', '--yes', '--no-exec']);
  assert.equal(parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).env?.DISABLE_AUTOUPDATER, '1');
  assert.equal(parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8')).update, 'disable');
  // --uninstall still reverts the earlier recorded edits cleanly.
  runLean(home, ['--uninstall', '--yes', '--no-exec']);
  const afterClaude = path.join(home, '.claude', 'settings.json');
  if (fs.existsSync(afterClaude)) assert.equal(parse(fs.readFileSync(afterClaude, 'utf8')).env?.DISABLE_AUTOUPDATER, undefined);
  const afterOc = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  if (fs.existsSync(afterOc)) assert.equal(parse(fs.readFileSync(afterOc, 'utf8')).update, undefined);
});
