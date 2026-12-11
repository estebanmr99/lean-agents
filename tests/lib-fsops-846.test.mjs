// #846 fix round 1: the engine's own undo rules, called directly on a temp HOME, for the findings that a real install cannot
// reach (state.json or a tool's file edited by hand between runs). Never the real HOME.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { plan, apply, undo, editChanged, valueChanged } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-f846-'));
const write = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : `${JSON.stringify(v, null, 2)}\n`); };
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
// One JSON edit planned and applied onto disk, as an install does; the `applied` edits are what state.json records.
function install(file, edits, prior = []) {
  const home = path.dirname(file);
  const planned = plan([{ kind: 'json', path: file, edits }], [], prior);
  apply(planned, path.join(home, 'backups'), home);
  return planned.flatMap((p) => p.applied ?? []);
}
// The state.json entry undo takes: a file lean did not create, with the edits of the run.
const record = (file, applied) => ({ path: file, kind: 'json', created: false, backup: null, hash: '', applied });

test('#846 finding 1: valueChanged does not match by substring', () => {
  // `digest({ env: {} })` was "[]": a substring of any args list, so a user command with empty args looked like lean's.
  assert.equal(valueChanged({ command: 'my-own', args: [] }, { command: 'lean', env: {} }), true, 'a different command with args: [] is the user\'s');
  assert.equal(editChanged(JSON.stringify({ s: { command: 'my-own', args: [] } }), { path: ['s'], value: { command: 'lean', env: {} }, mode: 'setIfAbsent' }), true);
  // `digest(null)` was "null": any string holding "null" matched.
  assert.equal(valueChanged({ note: 'null' }, null), true, 'a note holding "null" is not lean\'s null');
  // Nested: every key lean wrote must be there with the same value, and nothing else.
  assert.equal(valueChanged({ a: { b: {} } }, { a: {} }), true, 'an empty object is not a substring of another');
  assert.equal(valueChanged({ a: { b: {} } }, { a: { b: {} } }), false);
  // An object lean wrote still matches an object a later run filled with more keys; a lean key inside it must not change.
  assert.equal(valueChanged({ command: 'lean', env: {}, installLocation: 'x' }, { command: 'lean', env: {} }), false);
  assert.equal(valueChanged({ command: 'mine', env: {}, installLocation: 'x' }, { command: 'lean', env: {} }), true);
  assert.equal(valueChanged({ command: 'lean', env: { A: '2' } }, { command: 'lean', env: { A: '1' } }), true);
  assert.equal(valueChanged([1, 2, 3], [1, 2]), true, 'arrays are compared whole');
  assert.equal(valueChanged([1, 2], [1, 2]), false);
});

test('#846 finding 1: --uninstall keeps a server the user wrote with args: [] and removes one of lean\'s', () => {
  const home = temp();
  const file = path.join(home, 'cfg.json');
  const lean = { command: 'lean', env: {} };
  write(file, { servers: { a: { command: 'my-own', args: [] }, b: lean, c: { note: 'null' } } });
  undo([record(file, [
    { path: ['servers', 'a'], value: lean, mode: 'setIfAbsent' },
    { path: ['servers', 'b'], value: lean, mode: 'setIfAbsent' },
    { path: ['servers', 'c'], value: null, mode: 'setIfAbsent' },
  ])], [home]);
  const now = readJson(file).servers;
  assert.deepEqual(now.a, { command: 'my-own', args: [] }, 'the user server stays');
  assert.equal(now.b, undefined, 'lean\'s server goes');
  assert.deepEqual(now.c, { note: 'null' }, 'the user note stays');
  fs.rmSync(home, { recursive: true, force: true });
});

const PIN = (ref) => ({ path: ['extraKnownMarketplaces', 'pt', 'source', 'ref'], value: ref, mode: 'set', marketplace: 'pt', keepIfChanged: true });
const refOf = (text) => JSON.parse(text).extraKnownMarketplaces.pt.source.ref;
test('#846 finding 3: a run that declares a new value on an untouched keepIfChanged entry writes it', () => {
  const home = temp();
  const file = path.join(home, 'settings.json');
  write(file, { extraKnownMarketplaces: { pt: { source: { source: 'github', repo: 'lean/plugins', ref: 'v1' } } } });
  // v1's record, as the run that wrote that ref leaves it: it filled the key in, and the baseline was a whole source.
  const base = { source: 'github', repo: 'lean/plugins', ref: 'v1' };
  const chain = [record(file, [{ ...PIN('v1'), previous: { source: base }, keepUser: false }])];
  const [p2] = plan([{ kind: 'json', path: file, edits: [PIN('v2')] }], [], chain);
  assert.notEqual(p2.status, 'unchanged', 'the plan writes the new value, not "unchanged"');
  assert.equal(refOf(p2.after), 'v2', 'lean\'s v2 is planned');
  // The user replaced the ref in place (same repo): lean's own entry, but their value, so it stays.
  write(file, { extraKnownMarketplaces: { pt: { source: { source: 'github', repo: 'lean/plugins', ref: 'mine' } } } });
  const [p3] = plan([{ kind: 'json', path: file, edits: [PIN('v1')] }], [], chain);
  assert.equal(refOf(p3.after), 'mine', 'the user ref stays');
  fs.rmSync(home, { recursive: true, force: true });
});

// An engine run in a temp HOME: every real tool is a no-op, as the installer does with --no-exec.
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') } });
const CUSTOM = (h) => path.join(h, '.config', 'lean-agents', 'custom.json');
const MCP = (h) => path.join(h, '.gemini', 'config', 'mcp_config.json');
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const TWO = { servers: [{ name: 'team', command: 'team-mcp', args: ['--v1'] }, { name: 'two', command: 'two-mcp', args: ['--v1'] }] };
function installed() {
  const home = temp();
  write(CUSTOM(home), TWO);
  const r = run(home, ['--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'serena']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return home;
}

test('#846 finding 4: --uninstall removes lean\'s file when a tool only added sibling keys inside lean\'s objects', () => {
  const home = installed();
  const file = MCP(home);
  // `claude plugin marketplace add` and a refresh add fields inside lean's own objects; the user changed nothing.
  const d = readJson(file);
  d.mcpServers.team.installLocation = '/somewhere';
  d.mcpServers.two.hash = 'refreshed';
  write(file, d);
  const r = run(home, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(file), false, `lean's file is removed, not left behind:\n${r.stdout}`);
  assert.doesNotMatch(r.stdout, /^Kept:/m, r.stdout);
  fs.rmSync(home, { recursive: true, force: true });
});

test('#846 finding 4: --uninstall keeps a lean-created MCP file when the user changed one of lean\'s entries', () => {
  const home = installed();
  const file = MCP(home);
  const d = readJson(file);
  d.mcpServers.team.installLocation = '/somewhere';
  d.mcpServers.two = { command: 'mine' };
  write(file, d);
  const r = run(home, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readJson(file).mcpServers.team, undefined, 'lean\'s untouched entry goes');
  assert.deepEqual(readJson(file).mcpServers.two, { command: 'mine' }, 'the user entry stays');
  fs.rmSync(home, { recursive: true, force: true });
});

test('#846 finding 2: after --update, only the latest record of a server decides, and no old value comes back', () => {
  const three = { servers: [{ name: 'team', command: 'team-mcp', args: ['--v1'] }, { name: 'two', command: 'two-mcp', args: ['--v1'] }] };
  const server = (home) => (fs.existsSync(MCP(home)) ? readJson(MCP(home)).mcpServers.team : undefined);
  const updated = () => {
    const home = temp();
    write(CUSTOM(home), three);
    assert.equal(run(home, ['--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'serena']).status, 0);
    write(CUSTOM(home), { servers: [{ ...three.servers[0], args: ['--v2'] }, three.servers[1]] });
    const r = run(home, ['--update', '--yes', '--no-exec']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(server(home)?.args, ['--v2'], '--update moved lean\'s server to v2');
    return home;
  };

  // (a) user replaces v2, --uninstall keeps it; the user restores v2, --uninstall again removes it and never writes v1 back.
  const a = updated();
  const d = readJson(MCP(a));
  d.mcpServers.team = { command: 'mine' };
  write(MCP(a), d);
  const r1 = run(a, ['--uninstall', '--yes']);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.deepEqual(server(a), { command: 'mine' }, 'the user value stays');
  assert.match(r1.stdout, /^Kept:/m, r1.stdout);
  const d2 = readJson(MCP(a));
  d2.mcpServers.team = { command: 'team-mcp', args: ['--v2'], env: {} };
  write(MCP(a), d2);
  const r2 = run(a, ['--uninstall', '--yes']);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.equal(server(a), undefined, `the entry goes: ${r2.stdout}`);
  const text = fs.existsSync(MCP(a)) ? fs.readFileSync(MCP(a), 'utf8') : '';
  assert.doesNotMatch(text, /--v1/, 'an older record never writes v1 back');
  fs.rmSync(a, { recursive: true, force: true });

  // (b) user rolls back to v1 by hand, --uninstall keeps their value and their record; no backup restore wipes it.
  const b = updated();
  const d3 = readJson(MCP(b));
  d3.mcpServers.team = { command: 'team-mcp', args: ['--v1'] };
  write(MCP(b), d3);
  const r3 = run(b, ['--uninstall', '--yes']);
  assert.equal(r3.status, 0, r3.stdout + r3.stderr);
  assert.deepEqual(server(b), { command: 'team-mcp', args: ['--v1'] }, 'the user rollback stays');
  assert.match(r3.stdout, /^Kept:/m, r3.stdout);
  fs.rmSync(b, { recursive: true, force: true });
});

test('#846 finding 5: every kept entry is recorded oldest-first, and the kept line is printed once', () => {
  const home = temp();
  write(CUSTOM(home), { servers: [...TWO.servers, { name: 'three', command: 'three-mcp', args: ['--v1'] }] });
  assert.equal(run(home, ['--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'serena']).status, 0);
  const file = MCP(home);
  const d = readJson(file);
  d.mcpServers.team = { command: 'mine-team' };
  d.mcpServers.two = { command: 'mine-two' };
  d.mcpServers.three = { command: 'mine-three' };
  write(file, d);
  const r = run(home, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const kept = readJson(stateFile(home)).files.filter((f) => f.path === file);
  assert.deepEqual(kept.flatMap((f) => f.applied.map((e) => e.path.join('.'))), ['mcpServers.team', 'mcpServers.two', 'mcpServers.three'], `oldest first: ${JSON.stringify(kept)}`);
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('Kept:'));
  assert.equal(lines.length, 1, `one kept line:\n${r.stdout}`);
  fs.rmSync(home, { recursive: true, force: true });
});
