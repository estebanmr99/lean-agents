// #840 round 5: --remove-tools edge cases and invariants:
// (1) a key the user already deleted counts as removed, not changed;
// (2) a config file the user already deleted counts as removed, not changed;
// (3) arrayRemove edits (copilot-usage meter) and untagged repairs (dcp cli.json) do not wedge;
// (4) in a superseded chain (pin bump on --update), only the latest entry decides — no older value comes back,
//     and a user-changed key keeps the entire chain from reverting;
// (5) untagged records for non-tool keys (e.g. lean's own agents.orchestrator) are never reverted by --remove-tools.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { editChanged, sha } from '../scripts/lib/fsops.mjs';
import { npmSpec } from '../scripts/lib/pins.mjs';
import { seedHome } from './helpers/playwright-mcp-28.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
// Every undo command the plan runs is replaced by a no-op that reports success, in a copy of state.json.
const run = (home, args) => {
  if (fs.existsSync(stateFile(home))) {
    const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
    for (const c of s.commands ?? []) c.undo = [[process.execPath, '-e', '0']];
    fs.writeFileSync(stateFile(home), JSON.stringify(s));
  }
  return spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], {
    encoding: 'utf8',
    env: env(home),
  });
};
const state = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });
const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-wedge-840-'));
const opencodeFile = (home) => path.join(home, '.config', 'opencode', 'opencode.jsonc');
const antigravityFile = (home) => path.join(home, '.gemini', 'config', 'mcp_config.json');
const DCP = npmSpec('opencode-dcp');
const DCP_OLD = '@tarquinen/opencode-dcp@3.0.0';
const PONYTAIL = npmSpec('ponytail');

// #777: `playwright` is the CLI + skill now; the MCP entry these files carried is the `playwright-mcp` tool's. #923: 2.9.0 writes
// none, so `playwright-mcp` in the tools means the entries and records 2.8 left (helpers/playwright-mcp-28.mjs).
function setup(t, args = ['--agents', 'opencode-v2,antigravity', '--tools', 'serena,playwright-mcp']) {
  const home = tmp();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  put(opencodeFile(home), '{\n  // mine\n  "theme": "system"\n}\n');
  const i = args.indexOf('--tools');
  const tools = i === -1 ? [] : args[i + 1].split(',');
  const now = i === -1 || !tools.includes('playwright-mcp') ? args : args.map((a, j) => (j === i + 1 ? tools.filter((x) => x !== 'playwright-mcp').join(',') : a));
  const r = run(home, ['--no-exec', '--yes', ...now]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  if (now !== args) seedHome(home, { extension: false });
  return home;
}

// 1. The user deleted `mcp.servers.serena` by hand: that edit counts as removed, not changed.
test('#840 wedge 1: a serena key the user already deleted counts as removed, and the tool goes', (t) => {
  const home = setup(t);
  const file = opencodeFile(home);
  const doc = read(file);
  delete doc.mcp.servers.serena;
  put(file, JSON.stringify(doc, null, 2));
  const r = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Removed: serena\./);
  assert.doesNotMatch(r.stdout, /changed after lean wrote it/);
  const next = state(home);
  assert.ok(!next.options.tools.includes('serena'), 'serena is no longer saved');
  assert.ok(next.options.tools.includes('playwright-mcp'), 'playwright-mcp stays');
  assert.ok(!next.files.some((f) => f.applied?.some((e) => e.path.at(-1) === 'serena')), 'no serena record is left');
  const now = read(file);
  assert.equal(now.mcp.servers.serena, undefined);
  assert.ok(now.mcp.servers.playwright, 'the playwright server stays');
  assert.equal(now.theme, 'system', 'the user key stays');
});

// 2. The user deleted a whole config file (`mcp_config.json`): its edits count as removed (revertToolEdits' `now === null` path),
// while the remaining config (`opencode.jsonc`) still loses playwright cleanly.
test('#840 wedge 2: a config file the user deleted counts as removed, not as changed', (t) => {
  const home = setup(t);
  assert.ok(fs.existsSync(antigravityFile(home)), 'the antigravity file was written');
  fs.rmSync(antigravityFile(home));
  const r = run(home, ['--remove-tools', 'playwright-mcp', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Removed: playwright-mcp\./);
  assert.doesNotMatch(r.stdout, /changed after lean wrote it/);
  assert.doesNotMatch(r.stdout, /entries lean does not own stay/);
  const next = state(home);
  assert.ok(!next.options.tools.includes('playwright-mcp'), 'playwright-mcp is no longer saved');
  assert.ok(!next.files.some((f) => f.applied?.some((e) => e.path.at(-1) === 'playwright')), 'no playwright record is left');
  assert.equal(read(opencodeFile(home)).mcp.servers.playwright, undefined, 'playwright removed from remaining config');
  assert.ok(next.options.tools.includes('serena'), 'serena stays');
});

// Round 3 guard: a file that exists and holds the user's entry still keeps the tool.
test('#840 wedge 2 guard: a file that exists and holds the user entry still keeps the tool', (t) => {
  const home = setup(t);
  const file = opencodeFile(home);
  const doc = read(file);
  doc.mcp.servers.playwright = { type: 'local', command: ['my-own'] };
  put(file, JSON.stringify(doc, null, 2));
  const r = run(home, ['--remove-tools', 'playwright-mcp', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Kept: playwright-mcp in .+opencode\.jsonc \(changed after lean wrote it\)/);
  assert.ok(state(home).options.tools.includes('playwright-mcp'));
  assert.deepEqual(read(file).mcp.servers.playwright, { type: 'local', command: ['my-own'] });
});

// 3. Unit checks on editChanged across modes, including arrayRemove, deleted keys, arrayAdd, and broken JSONC.
test('#840 wedge 3: editChanged handles arrayRemove, deleted keys, arrayAdd pins, and broken JSONC', () => {
  const rm = { path: ['plugins'], value: 'x@1', mode: 'arrayRemove' };
  assert.equal(editChanged(JSON.stringify({ plugins: ['keep'] }), rm), false, 'lean took it out and it is still out');
  assert.equal(editChanged(JSON.stringify({}), rm), false, 'the list went with the value');
  assert.equal(editChanged(JSON.stringify({ plugins: ['x@1', 'keep'] }), rm), true, 'the user put it back');
  assert.equal(editChanged('{}', { path: ['plugins'], value: ['x@1'], mode: 'set' }), false, 'a set key the user deleted');
  const add = { path: ['plugins'], value: DCP, mode: 'arrayAdd', legacy: ['@tarquinen/opencode-dcp'] };
  assert.equal(editChanged(JSON.stringify({ plugins: ['keep', DCP] }), add), false, 'arrayAdd value still present');
  assert.equal(editChanged(JSON.stringify({ plugins: ['keep'] }), add), false, 'arrayAdd value user deleted');
  assert.equal(editChanged(JSON.stringify({ plugins: ['keep', '@tarquinen/opencode-dcp@9.9.9'] }), add), true, 'user chose another version');
  assert.equal(editChanged('{ broken', { path: ['mcp', 'servers', 'serena'], value: {}, mode: 'setIfAbsent' }), true, 'broken JSONC fails closed');
});

// 3b. Shared cli.json with copilot-usage's tagged arrayRemove + dcp's untagged duplicate-removal repair.
test('#840 wedge 3: --remove-tools copilot-usage reverts its arrayRemove in a shared cli.json without wedging', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'serena,dcp']);
  const cli = path.join(home, '.config', 'opencode', 'cli.json');
  const meter = path.join(home, '.config', 'opencode', 'plugins', 'copilot-usage-tui', 'tui.js');
  const meterUrl = pathToFileURL(meter).href;
  put(meter, '// lean-agents#123 hand copy\nexport default (api) => { api.command.register({}); }\n');
  put(cli, JSON.stringify({ plugins: [DCP, meterUrl, 'keep-me'] }, null, 2));

  const add = run(home, ['--update', '--yes', '--add-tools', 'copilot-usage', '--network', 'on', '--no-exec']);
  assert.equal(add.status, 0, add.stdout + add.stderr);
  const cliRec = state(home).files.find((f) => f.path === cli);
  assert.ok(cliRec?.applied?.some((e) => e.mode === 'arrayRemove' && e.tool === 'copilot-usage'), 'copilot-usage arrayRemove is tagged on shared cli.json');
  assert.ok(cliRec?.applied?.some((e) => e.mode === 'arrayRemove' && e.label === 'DCP' && !e.tool), 'DCP repair stays untagged');
  assert.deepEqual(read(cli).plugins, ['keep-me'], 'both removed at install');

  const r = run(home, ['--remove-tools', 'copilot-usage', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Removed: copilot-usage\./);
  assert.doesNotMatch(r.stdout, /changed after lean wrote it/);
  const plugins = read(cli).plugins;
  assert.equal(plugins.length, 2, `only copilot-usage is put back:\n${fs.readFileSync(cli, 'utf8')}`);
  assert.ok(plugins.includes('keep-me'), 'user entry stays');
  assert.ok(plugins.includes(meterUrl), 'hand-made meter is restored once');
  assert.ok(!plugins.includes(DCP), 'untagged DCP repair is not reverted by copilot-usage removal');
  const next = state(home);
  assert.ok(!next.options.tools.includes('copilot-usage'));
  assert.ok(!next.files.some((f) => f.applied?.some((e) => e.tool === 'copilot-usage')), 'copilot-usage arrayRemove record is gone');
});

// 3c. --remove-tools dcp drops dcp without wedging even if the user removed dcp from opencode.jsonc plugins,
// while keeping cli.json free of the untagged duplicate repair.
test('#840 wedge 3: --remove-tools dcp does not wedge when plugins entry was removed and keeps cli.json free of duplicate', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'serena,dcp']);
  const cli = path.join(home, '.config', 'opencode', 'cli.json');
  put(cli, JSON.stringify({ plugins: [DCP, 'keep-me'] }, null, 2));
  const upd = run(home, ['--update', '--yes', '--no-exec']);
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.deepEqual(read(cli).plugins, ['keep-me'], 'update removed duplicate from cli.json');

  // User already deleted DCP from opencode.jsonc plugins by hand.
  const doc = read(opencodeFile(home));
  doc.plugins = doc.plugins.filter((p) => p !== DCP);
  put(opencodeFile(home), JSON.stringify(doc, null, 2));

  const r = run(home, ['--remove-tools', 'dcp', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Removed: dcp\./);
  assert.doesNotMatch(r.stdout, /changed after lean wrote it/);
  assert.deepEqual(read(cli).plugins, ['keep-me'], 'cli.json stays free of the duplicate DCP entry');
  assert.ok(!state(home).options.tools.includes('dcp'), 'dcp is dropped from options.tools');
});

// 3d. If the user manually added a removed copilot-usage entry back to cli.json, it is theirs: kept, one copy, never duplicated.
test('#840 wedge 3: a value the user added back to the list is theirs (kept, one copy)', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'serena,dcp']);
  const cli = path.join(home, '.config', 'opencode', 'cli.json');
  const meter = path.join(home, '.config', 'opencode', 'plugins', 'copilot-usage-tui', 'tui.js');
  const meterUrl = pathToFileURL(meter).href;
  put(meter, '// lean-agents#123 hand copy\nexport default (api) => { api.command.register({}); }\n');
  put(cli, JSON.stringify({ plugins: [DCP, meterUrl, 'keep-me'] }, null, 2));

  const add = run(home, ['--update', '--yes', '--add-tools', 'copilot-usage', '--network', 'on', '--no-exec']);
  assert.equal(add.status, 0, add.stdout + add.stderr);
  // User adds meterUrl back manually.
  put(cli, JSON.stringify({ plugins: ['keep-me', meterUrl] }, null, 2));

  const r = run(home, ['--remove-tools', 'copilot-usage', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(read(cli).plugins, ['keep-me', meterUrl], 'the value the user put back stays one copy');
  assert.match(r.stdout, /Kept: copilot-usage in .+cli\.json \(changed after lean wrote it\)/);
  assert.ok(state(home).options.tools.includes('copilot-usage'), 'copilot-usage stays while its kept edit does');
});

// Helper: build a real 2-entry superseded chain on mcp.servers.serena (install at v1, --update pin bump to v2).
function serenaChain(home, { v1, v2, firstLegacy = null, firstPrevious = undefined }) {
  const file = opencodeFile(home);
  const dir = path.join(home, 'chain');
  fs.mkdirSync(dir, { recursive: true });
  const baseDoc = read(file);
  const docWith = (val) => {
    const d = structuredClone(baseDoc);
    if (val === undefined) delete d.mcp.servers.serena;
    else d.mcp.servers.serena = val;
    return `${JSON.stringify(d, null, 2)}\n`;
  };
  const bk0 = path.join(dir, '0.json');
  const bk1 = path.join(dir, '1.json');
  put(bk0, docWith(firstPrevious));
  put(bk1, docWith(v1));
  const text1 = docWith(v1);
  const text2 = docWith(v2);

  const s = state(home);
  const idx = s.files.findIndex((f) => f.path === file);
  const orig = s.files[idx];
  const otherEdits = (orig.applied ?? []).filter((e) => e.path.at(-1) !== 'serena');
  const e1 = {
    path: ['mcp', 'servers', 'serena'],
    value: v1,
    mode: firstLegacy ? 'upgradeIf' : 'setIfAbsent',
    ...(firstLegacy ? { legacy: [firstLegacy], restorePrevious: true } : {}),
    previous: firstPrevious,
    tool: 'serena',
  };
  const e2 = {
    path: ['mcp', 'servers', 'serena'],
    value: v2,
    mode: 'upgradeIf',
    legacy: [v1],
    restorePrevious: true,
    previous: v1,
    tool: 'serena',
  };
  s.files.splice(
    idx,
    1,
    { ...orig, backup: bk0, hash: sha(text1), applied: [...otherEdits, e1] },
    { ...orig, created: false, backup: bk1, hash: sha(text2), applied: [e2] },
  );
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
  return { file, docWith };
}

// 4a. Superseded key-write chain (pin bump v1 -> v2): when file holds v2, only latest decides, and neither v1 nor v2 comes back.
test('#840 wedge 4: only the latest entry decides, and no old value comes back', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'serena']);
  const v1 = { type: 'local', command: ['uvx', 'serena@1'] };
  const v2 = { type: 'local', command: ['uvx', 'serena@2'] };
  const { file, docWith } = serenaChain(home, { v1, v2 });
  put(file, docWith(v2));

  const r = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Removed: serena\./);
  assert.doesNotMatch(r.stdout, /changed after lean wrote it/);
  assert.equal(read(file).mcp?.servers?.serena, undefined, `neither v1 nor v2 is written back:\n${fs.readFileSync(file, 'utf8')}`);
  const next = state(home);
  assert.ok(!next.options.tools.includes('serena'), 'serena is dropped from options.tools');
  assert.ok(!next.files.some((f) => f.applied?.some((e) => e.tool === 'serena')), 'all serena edits in the chain are dropped');
  assert.equal(read(file).theme, 'system', 'user keys stay');
  // Chain backups and hashes moved with the removal, so a subsequent --uninstall stays clean.
  const u = run(home, ['--uninstall', '--yes']);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.equal(read(file).mcp?.servers?.serena, undefined, 'uninstall does not restore removed serena');
  assert.equal(read(file).theme, 'system', 'user keys survive uninstall');
});

// 4b. Superseded key-write chain: a user-changed key (whether custom or downgraded to v1) blocks both entries from writing any older value back.
test('#840 wedge 4: a key the user changed keeps a later entry from writing an older value back', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'serena']);
  const v1 = { type: 'local', command: ['uvx', 'serena@1'] };
  const v2 = { type: 'local', command: ['uvx', 'serena@2'] };
  const mine = { type: 'local', command: ['my-own-serena'] };
  // Entry 0 even carries `legacy: [mine]` to prove an older superseded entry never matches or reverts the user's value.
  const { file, docWith } = serenaChain(home, { v1, v2, firstLegacy: mine, firstPrevious: undefined });

  // Case 1: user replaced v2 with their own custom command.
  put(file, docWith(mine));
  const r1 = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.deepEqual(read(file).mcp.servers.serena, mine, 'the user value stays, no older value comes back');
  assert.match(r1.stdout, /Kept: serena in .+opencode\.jsonc \(changed after lean wrote it\)/);
  assert.doesNotMatch(r1.stdout, /Removed: serena\./);
  assert.ok(state(home).options.tools.includes('serena'));

  // Case 2: user manually downgraded from v2 back to v1 (the older lean pin). Latest entry (v2) still decides -> kept!
  put(file, docWith(v1));
  const r2 = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.deepEqual(read(file).mcp.servers.serena, v1, 'a manual downgrade to v1 stays untouched');
  assert.match(r2.stdout, /Kept: serena in .+opencode\.jsonc \(changed after lean wrote it\)/);
  assert.ok(state(home).options.tools.includes('serena'));

  // Case 3: user restores v2 (lean's latest value) and retries -> whole chain removes cleanly.
  put(file, docWith(v2));
  const r3 = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r3.status, 0, r3.stdout + r3.stderr);
  assert.match(r3.stdout, /Removed: serena\./);
  assert.equal(read(file).mcp?.servers?.serena, undefined, 'serena is gone after restoring latest lean value');
  assert.ok(!state(home).options.tools.includes('serena'));
});

// 4c. Superseded arrayAdd pin-bump chain (dcp@3.0.0 -> current DCP): removes cleanly when latest stands, keeps when user downgraded.
test('#840 wedge 4: superseded arrayAdd pin bump removes cleanly and keeps a user-downgraded pin', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'dcp,ponytail']);
  const file = opencodeFile(home);
  const s = state(home);
  const idx = s.files.findIndex((f) => f.path === file);
  const orig = s.files[idx];
  const dcpEdit = orig.applied.find((e) => e.tool === 'dcp');
  const rest = orig.applied.filter((e) => e.tool !== 'dcp');
  const oldEdit = { ...dcpEdit, value: DCP_OLD };
  s.files.splice(
    idx,
    1,
    { ...orig, applied: [...rest, oldEdit] },
    { ...orig, created: false, backup: null, applied: [dcpEdit] },
  );
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));

  // Subcase A: user downgraded DCP to DCP_OLD -> latest entry is DCP, so DCP_OLD is kept (not deleted by Entry 0!).
  const downDoc = read(file);
  downDoc.plugins = [PONYTAIL, DCP_OLD];
  put(file, `${JSON.stringify(downDoc, null, 2)}\n`);
  const r1 = run(home, ['--remove-tools', 'dcp', '--yes']);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.deepEqual(read(file).plugins, [PONYTAIL, DCP_OLD], 'user downgrade is kept');
  assert.match(r1.stdout, /Kept: dcp in .+opencode\.jsonc \(changed after lean wrote it\)/);
  assert.ok(state(home).options.tools.includes('dcp'));

  // Subcase B: file holds latest DCP -> both entries drop cleanly, ponytail stays, no wedge.
  const latestDoc = read(file);
  latestDoc.plugins = [PONYTAIL, DCP];
  put(file, `${JSON.stringify(latestDoc, null, 2)}\n`);
  const r2 = run(home, ['--remove-tools', 'dcp', '--yes']);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.match(r2.stdout, /Removed: dcp\./);
  assert.doesNotMatch(r2.stdout, /changed after lean wrote it/);
  assert.deepEqual(read(file).plugins, [PONYTAIL], 'only DCP is removed; ponytail stays');
  assert.ok(!state(home).options.tools.includes('dcp'));
});

// Round 4 blocker: untagged records for a non-tool key (e.g. lean's own agents.orchestrator write) are NEVER reverted by --remove-tools.
test('#840 blocker: untagged non-tool records (agents.orchestrator) are never reverted by --remove-tools', (t) => {
  const home = setup(t, ['--agents', 'opencode-v2', '--tools', 'serena,playwright-mcp']);
  const file = opencodeFile(home);
  const doc = read(file);
  doc.agents = { orchestrator: { model: 'lean-2' } };
  put(file, `${JSON.stringify(doc, null, 2)}\n`);

  const s = state(home);
  const entry = s.files.find((f) => f.path === file);
  const e1 = { path: ['agents', 'orchestrator'], value: { model: 'lean-1' }, mode: 'upgradeIf', legacy: [{ model: 'old' }], previous: { model: 'old' } };
  const e2 = { path: ['agents', 'orchestrator'], value: { model: 'lean-2' }, mode: 'upgradeIf', legacy: [{ model: 'lean-1' }], previous: { model: 'lean-1' } };
  entry.applied.push(e1);
  s.files.push({ ...entry, created: false, backup: null, hash: sha(fs.readFileSync(file, 'utf8')), applied: [e2] });
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));

  // Part 1: agents.orchestrator holds lean's value -> --remove-tools serena removes serena ONLY, leaves agents.orchestrator untouched.
  const r1 = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.match(r1.stdout, /Removed: serena\./);
  assert.doesNotMatch(r1.stdout, /changed after lean wrote it/);
  assert.equal(read(file).mcp.servers.serena, undefined, 'serena is removed');
  assert.deepEqual(read(file).agents, { orchestrator: { model: 'lean-2' } }, 'untagged agents.orchestrator is never reverted');
  assert.ok(state(home).files.some((f) => f.path === file && f.applied?.some((e) => e.path.join('.') === 'agents.orchestrator')), 'non-tool records stay for --uninstall');

  // Part 2: user changes agents.orchestrator -> --remove-tools playwright-mcp still removes the server cleanly and does not
  // report Kept for agents.orchestrator.
  const edited = read(file);
  edited.agents = { orchestrator: { model: 'mine' } };
  put(file, `${JSON.stringify(edited, null, 2)}\n`);
  const r2 = run(home, ['--remove-tools', 'playwright-mcp', '--yes']);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.match(r2.stdout, /Removed: playwright-mcp\./);
  assert.doesNotMatch(r2.stdout, /Kept: playwright/);
  assert.equal(read(file).mcp.servers.playwright, undefined, 'playwright is removed');
  assert.deepEqual(read(file).agents, { orchestrator: { model: 'mine' } }, 'user agents.orchestrator stays untouched');
});
