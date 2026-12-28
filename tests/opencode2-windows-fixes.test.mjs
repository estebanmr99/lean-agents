// Step 1 regression tests: OpenCode 2.0 + Windows fixes (direct node.exe for Context Mode, case/slash-insensitive
// legacy matching, strict --agent validation, Windows instructions dedup, copilot-usage resilience, doctor checks).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { isLegacy, plan, apply, undo, OWNED_MARK } from '../scripts/lib/fsops.mjs';
import { resolveWindowsContextMode } from '../scripts/lib/node-runtime.mjs';
import { loadCore, useToolNode } from '../scripts/lib/render.mjs';
import { opencodeV2Adapter, instructionDuplicates, autoDiscoveredLegacyPlugins } from '../scripts/lib/adapters/opencode-v2.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (p = 'oc2-win-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('resolveWindowsContextMode resolves NVM_SYMLINK to concrete node.exe + global context-mode/cli.mjs', () => {
  const realNode = 'D:\\Data\\dev\\AppData\\Roaming\\nvm\\v24.22.2\\node.exe';
  const cli = 'D:\\Data\\dev\\AppData\\Roaming\\nvm\\v24.22.2\\node_modules\\context-mode\\cli.mjs';
  const r = resolveWindowsContextMode({
    platform: 'win32',
    execPath: 'C:\\nodejs\\node.exe',
    env: { NVM_HOME: 'D:\\Data\\dev\\AppData\\Roaming\\nvm', APPDATA: 'D:\\Data\\dev\\AppData\\Roaming' },
    nvm: { win: true, dir: 'D:\\Data\\dev\\AppData\\Roaming\\nvm' },
    exec: false,
    exists: (p) => p === cli,
    realpath: () => realNode,
  });
  assert.deepEqual(r, { node: realNode, modules: 'D:\\Data\\dev\\AppData\\Roaming\\nvm\\v24.22.2\\node_modules', direct: true });
  // On non-Windows it returns null.
  assert.equal(resolveWindowsContextMode({ platform: 'darwin', execPath: '/usr/local/bin/node', exists: () => true }), null);
  // On Windows with --no-exec and context-mode absent on disk it returns null (keeps existing dry/no-exec behavior).
  assert.equal(resolveWindowsContextMode({ platform: 'win32', execPath: 'C:\\nodejs\\node.exe', env: {}, exec: false, exists: () => false }), null);
  // With exec=true on Windows + nvm-windows, it predicts the target global node_modules dir even before npm i -g runs.
  const pred = resolveWindowsContextMode({
    platform: 'win32',
    execPath: 'C:\\nodejs\\node.exe',
    env: { NVM_HOME: 'C:\\nvm' },
    nvm: { win: true, dir: 'C:\\nvm' },
    exec: true,
    exists: () => false,
    realpath: () => 'C:\\nvm\\v24.22.2\\node.exe',
  });
  assert.deepEqual(pred, { node: 'C:\\nvm\\v24.22.2\\node.exe', modules: 'C:\\nvm\\v24.22.2\\node_modules', direct: true });
});

test('useToolNode with direct Windows node replaces bare npx and adds its own legacy shape', () => {
  const core = loadCore(ROOT);
  const direct = { node: 'C:\\nvm\\v24.22.2\\node.exe', modules: 'C:\\nvm\\v24.22.2\\node_modules', direct: true };
  useToolNode(core, direct, null);
  assert.deepEqual(core.mcp['context-mode'].command, [
    'C:\\nvm\\v24.22.2\\node.exe',
    'C:\\nvm\\v24.22.2\\node_modules\\context-mode\\cli.mjs',
    'server',
  ]);
  const home = tmp();
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const cfgFile = path.join(dir, 'opencode.jsonc');
  // Seed a bare npx entry from v1.3.0; rerunning the adapter upgrades it to direct node.exe + --agent opencode.
  fs.writeFileSync(cfgFile, JSON.stringify({
    mcp: { servers: { 'context-mode': { type: 'local', command: ['npx', '-y', 'context-mode@2.1.7', 'server', '--agent', 'opencode'] } } },
  }, null, 2));
  const { actions } = opencodeV2Adapter({ home, core, profile: null, opts: { tools: ['context-mode'], network: preset('on'), terminals: [], platform: 'win32', env: {}, shell: 'default' }, rulesPath: path.join(home, 'AGENTS.md') });
  const entries = apply(plan(actions, [home]), path.join(home, 'bk'), home, [home]);
  const after = parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.deepEqual(after.mcp.servers['context-mode'].command, [
    'C:\\nvm\\v24.22.2\\node.exe',
    'C:\\nvm\\v24.22.2\\node_modules\\context-mode\\cli.mjs',
    'server',
    '--agent',
    'opencode',
  ]);
  undo(entries, [home]);
  fs.rmSync(home, { recursive: true, force: true });
});

test('isLegacy matches Windows drive-letter casing and slash variants when win=true', () => {
  const legacy = [['C:\\nvm\\v{semver}\\node.exe', 'C:\\nvm\\v{semver}\\node_modules\\context-mode\\cli.mjs', 'server']];
  assert.equal(isLegacy(['c:/nvm/v24.22.2/node.exe', 'c:/nvm/v24.22.2/node_modules/context-mode/cli.mjs', 'server'], legacy, { win: true }), true);
  assert.equal(isLegacy(['c:/nvm/v24.22.2/node.exe', 'c:/nvm/v24.22.2/node_modules/context-mode/cli.mjs', 'server'], legacy, { win: false }), false);
});

test('opencodeV2Adapter replaces a Windows backslash duplicate in instructions instead of appending a second copy', () => {
  const home = tmp();
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const cfgFile = path.join(dir, 'opencode.jsonc');
  const slashRules = 'D:/Data/dev/.config/lean-agents/AGENTS.md';
  const backslashRules = 'd:\\Data\\dev\\.config\\lean-agents\\AGENTS.md';
  assert.deepEqual(instructionDuplicates({ instructions: ['mine.md', backslashRules] }, slashRules, 'win32'), [backslashRules]);
  fs.writeFileSync(cfgFile, JSON.stringify({ instructions: ['mine.md', backslashRules] }, null, 2));
  const { actions } = opencodeV2Adapter({ home, core: loadCore(ROOT), profile: null, opts: { tools: [], network: preset('on'), terminals: [], platform: 'win32', env: {}, shell: 'default' }, rulesPath: slashRules });
  apply(plan(actions, [home]), path.join(home, 'bk'), home, [home]);
  const after = parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.deepEqual(after.instructions, ['mine.md', slashRules]);
  fs.rmSync(home, { recursive: true, force: true });
});

test('doctor flags invalid --agent id, Windows bare npx, leftover 1.x plugins on disk, 1.x rtk.ts, missing subagent models, and leftover gsd agents', () => {
  const home = tmp();
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(path.join(dir, 'plugins', 'copilot-usage-tui'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), JSON.stringify({
    mcp: { servers: { 'context-mode': { type: 'local', command: ['npx', '-y', 'context-mode@2.1.7', 'server', '--agent', 'bogus'] } } },
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ plugins: [] }));
  // Unreferenced dead 1.x plugins still sitting on disk (auto-discovered by OpenCode 2).
  fs.writeFileSync(path.join(dir, 'plugins', 'copilot-usage-tui', 'tui.js'), '// lean-agents#123\nexport default (api) => { api.slots.register({}); }\n');
  fs.writeFileSync(path.join(dir, 'plugins', 'orca-status-tui-shim.js'), 'export default () => ({});\n');
  // 1.x-only rtk.ts (no setup()).
  fs.writeFileSync(path.join(dir, 'plugins', 'rtk.ts'), '// RTK OpenCode plugin\nexport const RtkOpenCodePlugin = async () => ({});\n');
  // Managed core subagent with no model: line + leftover gsd-*.md subagent while gsd is off.
  fs.writeFileSync(path.join(dir, 'agents', 'explore.md'), `---\n# ${OWNED_MARK} (tier: fast)\ndescription: Fast search\nmode: subagent\n---\nbody\n`);
  fs.writeFileSync(path.join(dir, 'agents', 'gsd-verifier.md'), '---\nmodel: github-copilot/gpt-6-luna\n---\nbody\n');

  assert.equal(autoDiscoveredLegacyPlugins(dir).length, 2);

  const state = { version: '1.4.0', commands: [], files: [], options: { agents: ['opencode-v2'], tools: ['rtk', 'context-mode', 'copilot-usage'], privacy: 'standard', network: preset('on') } };
  const rows = [];
  const ok = doctor({ home, state, exec: false, platform: 'win32', env: { Path: '' }, collect: rows });
  assert.equal(ok, false);
  assert.ok(rows.some((r) => r.item === 'context-mode agent for opencode mcp context-mode' && r.status === 'error'), 'bogus --agent id flagged');
  assert.ok(rows.some((r) => r.item === 'context-mode windows npx (context-mode)' && r.status === 'changed'), 'Windows bare npx flagged');
  assert.ok(rows.some((r) => r.item === 'leftover plugin copilot-usage-tui' && r.status === 'changed'), 'leftover copilot-usage-tui on disk flagged');
  assert.ok(rows.some((r) => r.item === 'leftover plugin orca-status-tui-shim.js' && r.status === 'changed'), 'leftover orca shim on disk flagged');
  assert.ok(rows.some((r) => r.item === 'OpenCode rtk.ts' && r.status === 'error'), '1.x-only rtk.ts flagged');
  assert.ok(rows.some((r) => r.item === 'OpenCode subagent models' && r.status === 'changed' && /explore/.test(r.detail)), 'missing subagent model flagged');
  assert.ok(rows.some((r) => r.item === 'OpenCode leftover open-gsd-core agents' && r.status === 'changed' && /1 gsd-\*\.md/.test(r.detail)), 'leftover gsd agents flagged');
  fs.rmSync(home, { recursive: true, force: true });
});
