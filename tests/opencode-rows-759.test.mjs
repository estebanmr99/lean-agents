// Rows from the 2.4.0 audit (#759) for the OpenCode 2 adapter: dangling meter entries, a duplicate json action
// fed to fsops.plan, localServer called without a Context Mode client, Windows path shapes, and --APPDATA isolation.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadCore } from '../scripts/lib/render.mjs';
import { plan } from '../scripts/lib/fsops.mjs';
import { npmSpec, PINS } from '../scripts/lib/pins.mjs';

import {
  opencodeV2Adapter, copilotMeterEntries, dcpTuiActions, dcpPluginEdit, serverDcpSpecs, profileEdits,
  configPath, localServer,
} from '../scripts/lib/adapters/opencode-v2.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';
import { cursorServers } from '../scripts/lib/adapters/cursor.mjs';
import { vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { winAppData } from '../scripts/lib/trust.mjs';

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

// Row 2: a hand-made meter and the DCP duplicate both repair cli.json, so the adapter emits two json actions there
// unless mergeJsonActions joins them before fsops.plan (which rejects one file twice).
const meterAction = (cli, where) => ({ kind: 'json', path: cli, edits: [{ path: ['plugins'], value: where, mode: 'arrayRemove' }] });
const twoForOne = (actions) => actions.filter((a) => a.kind === 'json').length - new Set(actions.filter((a) => a.kind === 'json').map((a) => a.path)).size;

test('two json actions for one cli.json reach plan merged into one', (t) => {
  const home = tmp(t);
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const cli = path.join(dir, 'cli.json');
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), JSON.stringify({ plugin: [npmSpec('opencode-dcp')] }, null, 2));
  const meter = path.join(dir, 'plugins', 'copilot-usage-tui', 'tui.js');
  fs.mkdirSync(path.dirname(meter), { recursive: true });
  fs.writeFileSync(meter, '// lean-agents#123 hand-made meter\n');
  fs.writeFileSync(cli, JSON.stringify({ plugins: [DCP, meter] }, null, 2));

  // The unmerged shape plan rejects, built from the same repair the adapter makes.
  const dup = {
    existsSync: (p) => fs.existsSync(p),
    readFileSync: (p) => fs.readFileSync(p, 'utf8'),
  };
  const unmerged = [meterAction(cli, meter), ...dcpTuiActions(dir, { fsx: dup })];
  assert.equal(twoForOne(unmerged), 1);
  assert.throws(() => plan(unmerged, [home]), /two json actions/);

  const { actions } = opencodeV2Adapter({
    home, core: CORE, profile: null,
    opts: { tools: ['dcp', 'copilot-usage'], network: { outbound: 'off' }, terminals: [] },
    rulesPath: path.join(home, 'AGENTS.md'),
  });
  assert.equal(twoForOne(actions), 0);
  assert.equal(actions.filter((a) => a.kind === 'json' && a.path === cli).length, 1);
  const planned = plan(actions, [home]).find((a) => a.path === cli);
  assert.ok(planned.applied.some((e) => e.mode === 'arrayRemove' && e.value === DCP));
  assert.ok(planned.applied.some((e) => e.mode === 'arrayRemove' && e.value === meter));
});

// Row 3: NOT REPRODUCED. serena never used `client` (only context-mode does), so antigravity's and cursor's
// localServer(core, name) call was always right. This keeps it that way.
test('localServer without a client keeps serena args intact', () => {
  const want = [...CORE.mcp.serena.command];
  want.splice(want.indexOf('start-mcp-server') + 1, 0, '--context', CORE.mcp.serena.context.default);
  assert.deepEqual(localServer(CORE, 'serena').command, want);
  assert.deepEqual(localServer(CORE, 'context-mode').command, CORE.mcp['context-mode'].command);
});

test('antigravity keeps serena args intact: --context, then the dashboard flag, no project at start', (t) => {
  const home = tmp(t);
  const { actions } = antigravityAdapter({
    home, core: CORE, profile: null, rules: '',
    opts: { tools: ['serena'], network: { outbound: 'off' }, terminals: [] },
  });
  const value = actions.find((a) => a.kind === 'json').edits[0].value;
  const want = localServer(CORE, 'serena').command;
  assert.deepEqual(value, { command: want[0], args: want.slice(1) });
  // #873: --context follows start-mcp-server, then the dashboard flag. #919: no --project-from-cwd, so no language server
  // starts before the agent calls activate_project.
  assert.deepEqual(value.args, ['start-mcp-server', '--context', CORE.mcp.serena.context.default, '--enable-web-dashboard', 'false']);
});

test('cursor serena entry splits the shared localServer command into command and args', () => {
  const [edit] = cursorServers(CORE, ['serena']);
  const [command, ...args] = localServer(CORE, 'serena').command;
  assert.deepEqual(edit.value, { command, args });
  assert.deepEqual(args, ['start-mcp-server', '--context', CORE.mcp.serena.context.default, '--enable-web-dashboard', 'false']);
});

// Row 5 (P3): %APPDATA% must follow the real home, and isolate() moves HOME before adapters run, so comparing
// os.homedir() at call time sent a temp --home run to the real %APPDATA%. The probe child imports the real os module
// and sets HOME/USERPROFILE before it loads the helper, so the captured home is not the one the adapters see.
test('winAppData compares the home captured at import, not the one isolate() moved', async (t) => {
  const scratch = tmp(t);
  const appData = path.join(tmp(t), 'AppData'); // outside the temp home, like a real %APPDATA%
  const home = path.join(scratch, 'home');
  const mkdtemp = path.join(scratch, 'prefix');
  const probe = path.join(scratch, 'probe.mjs');
  fs.writeFileSync(probe, `
    import os from 'node:os'; import path from 'node:path';
    const trustUrl = ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'trust.mjs')).href)};
    process.env.HOME = process.env.USERPROFILE = ${JSON.stringify(mkdtemp)}; // a --home prefix of its own, so captured !== APPDATA
    const captured = os.homedir();
    if (process.env.APPDATA === captured) process.exit(2); // the fixture would not prove anything
    const winAppData = (await import(trustUrl)).winAppData;
    const home = ${JSON.stringify(home)};
    const real = { home: captured, env: process.env };
    process.env.HOME = process.env.USERPROFILE = home; // isolate() runs before the adapters
    console.log(JSON.stringify({ real: winAppData(real), temp: winAppData({ home, env: process.env }) }));
  `);
  const { execFileSync } = await import('node:child_process');
  const out = JSON.parse(execFileSync(process.execPath, [probe], {
    env: { ...process.env, APPDATA: appData }, // Windows needs SystemRoot/WINDIR/TEMP from the parent
  }));
  assert.deepEqual(out, { real: appData, temp: path.join(home, 'AppData', 'Roaming') });
});

// Stubbed platform: the Windows branch of each writer, as the engine calls it after isolate(). The probe test above
// covers isolate() itself; this one only checks where the writers land.
const win32Env = (t, appData) => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  const saved = process.env.APPDATA;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  process.env.APPDATA = appData;
  t.after(() => {
    Object.defineProperty(process, 'platform', descriptor);
    if (saved === undefined) delete process.env.APPDATA; else process.env.APPDATA = saved;
  });
};

const writers = (home) => {
  const { actions } = opencodeV2Adapter({
    home, core: CORE, profile: null,
    opts: { tools: ['ponytail'], network: { outbound: 'off' }, terminals: [], ponytailMode: 'lite' },
    rulesPath: path.join(home, 'AGENTS.md'),
  });
  return { ponytail: actions.find((a) => a.path.endsWith(path.join('ponytail', 'config.json'))).path, vscode: vscodeUserDir(home) };
};

test('win32 writers put ponytail and VS Code under an %APPDATA% inside the temp home', (t) => {
  const home = tmp(t);
  // A sentinel, not winAppData's own fallback, so the writers must really use %APPDATA%.
  const appData = path.join(home, 'sentinel-appdata');
  win32Env(t, appData);
  assert.deepEqual(writers(home), { ponytail: path.join(appData, 'ponytail', 'config.json'), vscode: path.join(appData, 'Code', 'User') });
});

test('win32 writers ignore an %APPDATA% outside the temp home', (t) => {
  const home = tmp(t);
  // An %APPDATA% outside --home is the real one: a writer that reads it raw would write there.
  win32Env(t, path.join(tmp(t), 'real-appdata'));
  const fallback = path.join(home, 'AppData', 'Roaming');
  assert.deepEqual(writers(home), { ponytail: path.join(fallback, 'ponytail', 'config.json'), vscode: path.join(fallback, 'Code', 'User') });
});

// Row 4: Windows path shapes through the pure helpers. Extra coverage: none of these was broken.
const WIN_DIR = path.win32.join('C:', 'Users', 'dev', '.config', 'opencode');

test('win32 configPath prefers opencode.jsonc, then opencode.json, then jsonc', (t) => {
  // configPath probes the real fs, so the files exist on disk; assert the file it picked, separator-agnostic.
  const dir = tmp(t);
  const names = () => configPath(dir).split(/[\\/]/).at(-1);
  assert.equal(names(), 'opencode.jsonc');
  fs.writeFileSync(path.join(dir, 'opencode.json'), '{}');
  assert.equal(names(), 'opencode.json');
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), '{}');
  assert.equal(names(), 'opencode.jsonc');
  assert.equal(configPath(WIN_DIR), path.join(WIN_DIR, 'opencode.jsonc'));
});

test('win32 serverDcpSpecs reads opencode.jsonc then opencode.json and keeps matching specs', () => {
  const dir = path.join(WIN_DIR, 'client');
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

test('win32 dcpPluginEdit targets the plugins key with the pinned spec', () => {
  const edit = dcpPluginEdit('plugins');
  assert.deepEqual(edit.path, ['plugins']);
  assert.equal(edit.value, npmSpec('opencode-dcp'));
  assert.deepEqual(edit.legacy, [`${DCP}@latest`, DCP]);
});

// A model carrying the config path of a Windows dir comes back byte for byte; edit.path stays a JSON key path.
test('win32 profileEdits writes only the keys it has: no model, no agents entry', () => {
  const model = path.win32.join(WIN_DIR, 'models', 'local');
  assert.deepEqual(profileEdits(null), []);
  assert.deepEqual(profileEdits({ context_window: 200000 }), []);
  assert.deepEqual(profileEdits({ main_model: model, primary: {} }), [{ path: ['model'], value: model, mode: 'setIfAbsent' }]);
});

// Server paths can differ from the adapter's on macOS (case-insensitive fs, symlinks), so join the server dir from the
// directory the adapter was handed.
const fakeFs = (dir, files) => {
  const out = {};
  for (const [f, text] of Object.entries(files)) out[path.join(dir, f)] = text;
  return memfs(out);
};

test('win32 dcpTuiActions repairs every file holding the duplicate', () => {
  const dir = path.join(WIN_DIR, 'tui');
  const acts = dcpTuiActions(dir, {
    fsx: fakeFs(dir, {
      'opencode.jsonc': JSON.stringify({ plugin: [npmSpec('opencode-dcp')] }),
      'cli.json': JSON.stringify({ plugins: [DCP, 'keep'] }),
      'tui.json': JSON.stringify({ plugin: [DCP] }),
    }),
  });
  assert.deepEqual(acts.map((a) => path.win32.basename(a.path)), ['cli.json', 'tui.json']);
  assert.deepEqual(acts[0].edits.map((e) => [e.path, e.value]), [[['plugins'], DCP]]);
  assert.deepEqual(acts[1].edits.map((e) => [e.path, e.value]), [[['plugin'], DCP]]);
});

