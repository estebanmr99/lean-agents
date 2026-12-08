// Rows from the 2.4.0 audit (#759) for the OpenCode 2 adapter: dangling meter entries, a duplicate json action
// fed to fsops.plan, localServer called without a Context Mode client, and Windows paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { loadCore } from '../scripts/lib/render.mjs';
import { plan } from '../scripts/lib/fsops.mjs';
import { npmSpec, PINS } from '../scripts/lib/pins.mjs';

import {
  opencodeV2Adapter, copilotMeterEntries, dcpTuiActions, dcpPluginEdit, serverDcpSpecs, profileEdits,
  configPath, localServer,
} from '../scripts/lib/adapters/opencode-v2.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';
import { cursorServers } from '../scripts/lib/adapters/cursor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const DCP = PINS['opencode-dcp'].source;

const tmp = (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-rows-759-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};

// A tiny in-memory fs for path-shape tests; keys are whatever path.win32.join produces.
const memfs = (files) => ({
  files,
  existsSync: (p) => Object.hasOwn(files, p),
  readFileSync: (p) => { if (!Object.hasOwn(files, p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return files[p]; },
});

// Row 1: a meter entry whose target is gone still names copilot-usage-tui, but the hit must never point at a missing file.
test('copilot meter with a missing target: entry is removed and the hit carries no dangling file', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ plugins: ['/old/copilot-usage-tui/index.js'] }, null, 2));
  const hits = copilotMeterEntries(dir, { home: dir });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].entry, '/old/copilot-usage-tui/index.js');
  assert.equal(hits[0].file, null);
});

test('copilot meter with a missing target: the editor action removes it from cli.json', (t) => {
  const home = tmp(t);
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const cli = path.join(dir, 'cli.json');
  fs.writeFileSync(cli, JSON.stringify({ plugins: ['/old/copilot-usage-tui', 'keep-me'] }, null, 2));
  const { actions } = opencodeV2Adapter({
    home, core: CORE, profile: null,
    opts: { tools: ['copilot-usage'], network: { outbound: 'off' }, terminals: [] },
    rulesPath: path.join(home, 'AGENTS.md'),
  });
  const planned = plan(actions, [home]).find((a) => a.path === cli);
  assert.ok(planned.applied.some((e) => e.mode === 'arrayRemove' && e.value === '/old/copilot-usage-tui'));
});

// Row 2: the DCP repair in cli.json and the adapter's own cli.json edit used to reach plan as two json actions.
test('DCP duplicate in cli.json merges into the adapter cli.json action', (t) => {
  const home = tmp(t);
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const cli = path.join(dir, 'cli.json');
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), JSON.stringify({ plugin: [npmSpec('opencode-dcp')] }, null, 2));
  fs.writeFileSync(cli, JSON.stringify({ plugins: [DCP, 'keep-me'] }, null, 2));
  const { actions } = opencodeV2Adapter({
    home, core: CORE, profile: null,
    opts: { tools: ['dcp'], network: { outbound: 'off' }, terminals: [] },
    rulesPath: path.join(home, 'AGENTS.md'),
  });
  assert.equal(actions.filter((a) => a.kind === 'json' && a.path === cli).length, 1);
  assert.doesNotThrow(() => plan(actions, [home]));
  const planned = plan(actions, [home]).find((a) => a.path === cli);
  assert.ok(planned.applied.some((e) => e.mode === 'arrayRemove' && e.value === DCP));
});

// Row 3: antigravity and cursor call localServer without a client. The splice lands after `start-mcp-server`;
// `--project-from-cwd` must stay last.
test('localServer without a client keeps serena args intact', () => {
  const want = [...CORE.mcp.serena.command];
  const at = want.indexOf('--context');
  if (at >= 0) want.splice(at, 2, '--context', CORE.mcp.serena.context.default);
  else want.splice(want.indexOf('start-mcp-server') + 1, 0, '--context', CORE.mcp.serena.context.default);
  assert.deepEqual(localServer(CORE, 'serena').command, want);
  assert.deepEqual(localServer(CORE, 'context-mode').command, CORE.mcp['context-mode'].command);
});

test('antigravity keeps serena args intact: --project-from-cwd stays after --context <value>', (t) => {
  const home = tmp(t);
  const { actions } = antigravityAdapter({
    home, core: CORE, profile: null, rules: '',
    opts: { tools: ['serena'], network: { outbound: 'off' }, terminals: [] },
  });
  const value = actions.find((a) => a.kind === 'json').edits[0].value;
  const want = localServer(CORE, 'serena').command;
  assert.deepEqual(value, { command: 'uvx', args: want.slice(1) });
  assert.equal(value.args.at(-1), '--project-from-cwd');
  assert.deepEqual(value.args.slice(-3, -1), ['--context', CORE.mcp.serena.context.default]);
});

test('cursor serena entry splits the shared localServer command into command and args', () => {
  const [edit] = cursorServers(CORE, ['serena']);
  const [command, ...args] = localServer(CORE, 'serena').command;
  assert.deepEqual(edit.value, { command, args });
  assert.deepEqual(args.slice(-3), ['--context', CORE.mcp.serena.context.default, '--project-from-cwd']);
});

// Row 4: Windows paths through the pure helpers.
test('Windows configPath prefers opencode.jsonc, then opencode.json, then jsonc', () => {
  const dir = path.win32.join('C:', 'Users', 'dev', '.config', 'opencode');
  const both = { existsSync: () => true };
  assert.equal(configPath(dir, both), path.join(dir, 'opencode.jsonc'));
  const onlyJson = { existsSync: (p) => p === path.join(dir, 'opencode.json') };
  assert.equal(configPath(dir, onlyJson), path.join(dir, 'opencode.json'));
  assert.equal(configPath(dir, { existsSync: () => false }), path.join(dir, 'opencode.jsonc'));
});

test('Windows serverDcpSpecs reads opencode.jsonc then opencode.json and keeps matching specs', (t) => {
  const dir = path.join(tmp(t), 'opencode');
  const jsonc = path.join(dir, 'opencode.jsonc');
  const json = path.join(dir, 'opencode.json');
  const fsx = memfs({ [jsonc]: JSON.stringify({ plugin: [`${DCP}@1.2.3`, DCP, 'other@1'] }) });
  assert.deepEqual(serverDcpSpecs(dir, fsx), [`${DCP}@1.2.3`, DCP]);
  // A present but DCP-free opencode.jsonc is the answer; opencode.json is only read when jsonc is missing.
  const jsoncFirst = memfs({ [jsonc]: JSON.stringify({ plugin: ['other@1'] }), [json]: JSON.stringify({ plugins: [`${DCP}@2.0.0`] }) });
  assert.deepEqual(serverDcpSpecs(dir, jsoncFirst), []);
  assert.deepEqual(serverDcpSpecs(dir, memfs({ [json]: JSON.stringify({ plugins: [`${DCP}@2.0.0`] }) })), [`${DCP}@2.0.0`]);
  assert.deepEqual(serverDcpSpecs(dir, memfs({})), []);
});

test('Windows dcpPluginEdit targets the plugins key with the pinned spec', () => {
  const edit = dcpPluginEdit('plugins');
  assert.deepEqual(edit.path, ['plugins']);
  assert.equal(edit.value, npmSpec('opencode-dcp'));
  assert.deepEqual(edit.legacy, [`${DCP}@latest`, DCP]);
});

test('Windows profileEdits writes only the keys it has: no model, no agents entry', () => {
  assert.deepEqual(profileEdits(null), []);
  assert.deepEqual(profileEdits({ context_window: 200000 }), []);
  assert.deepEqual(profileEdits({ main_model: 'p/quota' }), [{ path: ['model'], value: 'p/quota', mode: 'setIfAbsent' }]);
});

// Server paths can differ from the adapter's on macOS (case-insensitive fs, symlinks), so join the server dir from the
// directory the adapter was handed.
const fakeFs = (dir, files) => {
  const out = {};
  for (const [f, text] of Object.entries(files)) out[path.join(dir, f)] = text;
  return memfs(out);
};

test('Windows dcpTuiActions repairs every file holding the duplicate', (t) => {
  const dir = path.join(tmp(t), 'opencode');
  const acts = dcpTuiActions(dir, {
    fsx: fakeFs(dir, {
      'opencode.jsonc': JSON.stringify({ plugin: [npmSpec('opencode-dcp')] }),
      'cli.json': JSON.stringify({ plugins: [DCP, 'keep'] }),
      'tui.json': JSON.stringify({ plugin: [DCP] }),
    }),
  });
  assert.deepEqual(acts.map((a) => path.basename(a.path)), ['cli.json', 'tui.json']);
  assert.deepEqual(acts[0].edits.map((e) => [e.path, e.value]), [[['plugins'], DCP]]);
  assert.deepEqual(acts[1].edits.map((e) => [e.path, e.value]), [[['plugin'], DCP]]);
});
