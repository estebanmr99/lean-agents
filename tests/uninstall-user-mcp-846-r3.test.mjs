// #846 fix round 3: --uninstall judges every MCP entry by exact value, once per slot, and keeps one record per kept slot.
// Each test drives scripts/lean.mjs in a temp HOME (--no-exec), never the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { valueChanged, editChanged } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-r3-846-'));
const write = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : `${JSON.stringify(v, null, 2)}\n`); };
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], {
  encoding: 'utf8',
  env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') },
});
const CUSTOM = (h) => path.join(h, '.config', 'lean-agents', 'custom.json');
const MCP = (h) => path.join(h, '.gemini', 'config', 'mcp_config.json');
const OPENCODE = (h) => path.join(h, '.config', 'opencode', 'opencode.jsonc');
const stateFile = (h) => path.join(h, '.config', 'lean-agents', 'state.json');
const install = (home, servers, agents = 'antigravity') => {
  write(CUSTOM(home), { servers });
  const r = run(home, ['--yes', '--no-exec', '--agents', agents, '--tools', 'serena']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
};
const uninstall = (home) => {
  const r = run(home, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r;
};
const keptLines = (r) => r.stdout.split('\n').filter((l) => l.startsWith('Kept:'));
const leftLines = (r, basename) => r.stdout.split('\n').filter((l) => l.includes('left (changed after lean wrote it)') && l.includes(basename));

test('#846 round 3 blocker 1: valueChanged flags keys or items added inside lean values at any depth, allowing only top-level sibling keys', () => {
  assert.equal(valueChanged({ secret: 1 }, {}), true);
  assert.equal(valueChanged({ outer: { env: { SECRET: '1' } } }, { outer: { env: {} } }), true);
  assert.equal(valueChanged({ command: 'lean', args: [], env: { MODE: 'prod', SECRET: '1' } }, { command: 'lean', args: [], env: { MODE: 'prod' } }), true);
  assert.equal(valueChanged({ command: 'lean', args: [], env: { S: '1' } }, { command: 'lean', args: [], env: {} }), true);
  assert.equal(valueChanged({ args: ['--x'] }, { args: [] }), true);
  assert.equal(valueChanged([1], []), true);
  // Unchanged: exact deep-equal, or a tool's extra sibling key at the top level of lean's non-empty object.
  assert.equal(valueChanged({}, {}), false);
  assert.equal(valueChanged([], []), false);
  assert.equal(valueChanged({ command: 'lean', args: [], env: {} }, { command: 'lean', args: [], env: {} }), false);
  assert.equal(valueChanged({ command: 'lean', args: [], env: {}, installLocation: 'x' }, { command: 'lean', args: [], env: {} }), false);
  assert.equal(valueChanged({ command: 'lean', args: [], env: { S: '1' }, installLocation: 'x' }, { command: 'lean', args: [], env: {} }), true);
  assert.equal(editChanged(JSON.stringify({ s: { outer: { env: { SECRET: '1' } } } }), { path: ['s'], value: { outer: { env: {} } }, mode: 'setIfAbsent' }), true);
});

test('#846 round 3 blocker 1: --uninstall keeps antigravity servers when the user adds keys inside env or items inside empty args', () => {
  const home = temp();
  install(home, [
    { name: 'team', command: 'team-mcp', env: { MODE: '${MODE}' } },
    { name: 'empty-env', command: 'env-mcp' },
    { name: 'empty-args', command: 'args-mcp' },
  ]);
  const d = readJson(MCP(home));
  assert.deepEqual(d.mcpServers.team.env, { MODE: '${MODE}' });
  assert.deepEqual(d.mcpServers['empty-env'].env, {});
  assert.deepEqual(d.mcpServers['empty-args'].args, []);
  d.mcpServers.team.env.SECRET = '1';
  d.mcpServers['empty-env'].env.SECRET = '1';
  d.mcpServers['empty-args'].args = ['--mine'];
  write(MCP(home), d);
  const r = uninstall(home);
  const now = readJson(MCP(home)).mcpServers;
  assert.equal(now.serena, undefined, 'unchanged lean server goes');
  assert.deepEqual(now.team, { command: 'team-mcp', args: [], env: { MODE: '${MODE}', SECRET: '1' } }, `added key inside env stays:\n${r.stdout}`);
  assert.deepEqual(now['empty-env'], { command: 'env-mcp', args: [], env: { SECRET: '1' } }, `filled empty env stays:\n${r.stdout}`);
  assert.deepEqual(now['empty-args'], { command: 'args-mcp', args: ['--mine'], env: {} }, `filled empty args stays:\n${r.stdout}`);
  assert.equal(keptLines(r).length, 1, r.stdout);
  assert.equal(leftLines(r, 'mcp_config.json').length, 1, r.stdout);
  fs.rmSync(home, { recursive: true, force: true });
});

test('#846 round 3 blocker 1: --uninstall keeps an opencode-v2 server when the user adds a key inside lean\'s environment', () => {
  const home = temp();
  install(home, [{ name: 'team', command: 'team-mcp', env: { MODE: '${MODE}' } }], 'opencode-v2');
  const d = readJson(OPENCODE(home));
  const leanEnv = { ...d.mcp.servers.team.environment };
  assert.ok(Object.hasOwn(leanEnv, 'MODE'), `lean wrote MODE in environment: ${JSON.stringify(leanEnv)}`);
  d.mcp.servers.team.environment.SECRET = '1';
  write(OPENCODE(home), d);
  const r = uninstall(home);
  const now = readJson(OPENCODE(home));
  assert.equal(now.mcp.servers.serena, undefined, 'unchanged lean server goes');
  assert.deepEqual(now.mcp.servers.team?.environment, { ...leanEnv, SECRET: '1' }, `added key inside environment stays:\n${r.stdout}`);
  assert.equal(keptLines(r).length, 1, r.stdout);
  assert.equal(leftLines(r, 'opencode.jsonc').length, 1, r.stdout);
  fs.rmSync(home, { recursive: true, force: true });
});

// Exact repros from blocker 1 driven through the real --uninstall engine (state.json records a value lean wrote as {} or nested {}).
for (const [name, lean, user] of [
  ['a value lean wrote as {}', {}, { secret: 1 }],
  ['an empty object nested two levels down', { outer: { env: {} } }, { outer: { env: { SECRET: '1' } } }],
]) {
  test(`#846 round 3 blocker 1: --uninstall keeps ${name} that the user filled`, () => {
    const home = temp();
    install(home, [{ name: 'team', command: 'team-mcp' }]);
    const state = readJson(stateFile(home));
    const edit = state.files.flatMap((f) => f.applied ?? []).find((e) => e.path.join('.') === 'mcpServers.team');
    edit.value = lean;
    write(stateFile(home), state);
    const d = readJson(MCP(home));
    d.mcpServers.team = user;
    write(MCP(home), d);
    const r = uninstall(home);
    assert.deepEqual(readJson(MCP(home)).mcpServers.team, user, `the user's value stays:\n${r.stdout}`);
    assert.equal(keptLines(r).length, 1, r.stdout);
    assert.equal(leftLines(r, 'mcp_config.json').length, 1, r.stdout);
    fs.rmSync(home, { recursive: true, force: true });
  });
}

test('#846 round 3 blocker 2: after --update, a user rollback to the exact v1 value (with env: {}) stays, with its file, and is judged once', () => {
  const home = temp();
  install(home, [{ name: 'team', command: 'team-mcp', args: ['--v1'] }]);
  write(CUSTOM(home), { servers: [{ name: 'team', command: 'team-mcp', args: ['--v2'] }] });
  const u = run(home, ['--update', '--yes', '--no-exec']);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const d = readJson(MCP(home));
  assert.deepEqual(d.mcpServers.team, { command: 'team-mcp', args: ['--v2'], env: {} }, '--update moved lean\'s server to v2');
  // Exact v1 value including `env: {}` (finding 2(b) with env: {} present): matches the older v1 record, differs from newest v2.
  const v1 = { command: 'team-mcp', args: ['--v1'], env: {} };
  d.mcpServers.team = v1;
  write(MCP(home), d);
  const r = uninstall(home);
  assert.equal(fs.existsSync(MCP(home)), true, `the file stays:\n${r.stdout}`);
  assert.deepEqual(readJson(MCP(home)).mcpServers.team, v1, `the user's rollback stays:\n${r.stdout}`);
  assert.equal(readJson(MCP(home)).mcpServers.serena, undefined, 'lean\'s untouched serena goes');
  assert.equal(keptLines(r).length, 1, `one Kept line:\n${r.stdout}`);
  assert.equal(leftLines(r, 'mcp_config.json').length, 1, `one left line:\n${r.stdout}`);
  const rec = readJson(stateFile(home)).files.filter((f) => f.path === MCP(home));
  assert.deepEqual(rec.flatMap((f) => f.applied.map((e) => e.path.join('.'))), ['mcpServers.team'], 'one kept record for the slot');
  assert.deepEqual(rec.at(-1).applied[0].value.args, ['--v2'], 'the record that stays is the newest');
  // Once the user restores lean's v2, a second --uninstall removes the entry, deletes the lean-created file, and archives state.
  const d2 = readJson(MCP(home));
  d2.mcpServers.team = { command: 'team-mcp', args: ['--v2'], env: {} };
  write(MCP(home), d2);
  const r2 = uninstall(home);
  assert.equal(fs.existsSync(MCP(home)), false, `second uninstall removes lean-created file:\n${r2.stdout}`);
  assert.ok(fs.readdirSync(path.dirname(stateFile(home))).some((f) => f.startsWith('state.uninstalled-')), 'state is archived');
  fs.rmSync(home, { recursive: true, force: true });

  // Guard: on a pre-existing file edited between install and --update, an untouched v2 is removed cleanly (intermediate backup never restores v1).
  const home2 = temp();
  write(OPENCODE(home2), { theme: 'system' });
  install(home2, [{ name: 'team', command: 'team-mcp', args: ['--v1'] }], 'opencode-v2');
  const oc = readJson(OPENCODE(home2));
  oc.theme = 'dark';
  write(OPENCODE(home2), oc);
  write(CUSTOM(home2), { servers: [{ name: 'team', command: 'team-mcp', args: ['--v2'] }] });
  assert.equal(run(home2, ['--update', '--yes', '--no-exec']).status, 0);
  const r3 = uninstall(home2);
  assert.equal(readJson(OPENCODE(home2)).mcp?.servers?.team, undefined, `untouched v2 is removed, v1 never comes back:\n${r3.stdout}`);
  assert.equal(readJson(OPENCODE(home2)).theme, 'dark', 'user edit survives');
  assert.equal(keptLines(r3).length, 0, r3.stdout);
  fs.rmSync(home2, { recursive: true, force: true });

  // Guard: when an older slot (first) was edited before --update bumped another slot (second), --uninstall keeps first and removes second without restoring v1.
  const home3 = temp();
  install(home3, [{ name: 'first', command: 'first-mcp', args: ['--v1'] }, { name: 'second', command: 'second-mcp', args: ['--v1'] }]);
  const m3 = readJson(MCP(home3));
  m3.mcpServers.first = { command: 'mine-first' };
  write(MCP(home3), m3);
  write(CUSTOM(home3), { servers: [{ name: 'first', command: 'first-mcp', args: ['--v1'] }, { name: 'second', command: 'second-mcp', args: ['--v2'] }] });
  assert.equal(run(home3, ['--update', '--yes', '--no-exec']).status, 0);
  const r4 = uninstall(home3);
  assert.deepEqual(readJson(MCP(home3)).mcpServers, { first: { command: 'mine-first' } }, `first stays and second goes:\n${r4.stdout}`);
  assert.deepEqual(readJson(stateFile(home3)).files.filter((f) => f.path === MCP(home3)).flatMap((f) => f.applied.map((e) => e.path.join('.'))), ['mcpServers.first']);
  assert.equal(keptLines(r4).length, 1, r4.stdout);
  assert.equal(leftLines(r4, 'mcp_config.json').length, 1, r4.stdout);
  fs.rmSync(home3, { recursive: true, force: true });
});

test('#846 round 3 blocker 3: two kept servers (install then --update) are recorded once each, oldest first, and printed once', () => {
  const home = temp();
  install(home, [{ name: 'first', command: 'first-mcp', args: ['--v1'] }]);
  write(CUSTOM(home), { servers: [{ name: 'first', command: 'first-mcp', args: ['--v1'] }, { name: 'second', command: 'second-mcp', args: ['--v1'] }] });
  const u = run(home, ['--update', '--yes', '--no-exec']);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const d = readJson(MCP(home));
  assert.ok(d.mcpServers.second, '--update added the second server');
  d.mcpServers.first = { command: 'mine-first' };
  d.mcpServers.second = { command: 'mine-second' };
  write(MCP(home), d);
  const r = uninstall(home);
  assert.deepEqual(readJson(MCP(home)).mcpServers.first, { command: 'mine-first' });
  assert.deepEqual(readJson(MCP(home)).mcpServers.second, { command: 'mine-second' });
  const rec = readJson(stateFile(home)).files.filter((f) => f.path === MCP(home));
  assert.deepEqual(rec.flatMap((f) => f.applied.map((e) => e.path.join('.'))), ['mcpServers.first', 'mcpServers.second'], `each once, oldest first: ${JSON.stringify(rec)}`);
  assert.deepEqual(rec.at(-1).applied.map((e) => e.path.join('.')), ['mcpServers.second'], 'newest record stays at .at(-1)');
  assert.equal(keptLines(r).length, 1, `Kept printed once:\n${r.stdout}`);
  assert.equal(leftLines(r, 'mcp_config.json').length, 1, `left printed once per file:\n${r.stdout}`);
  fs.rmSync(home, { recursive: true, force: true });
});

test('#846 round 3 blocker 3: a superseded kept server plus an added kept server keeps one record per slot, not per historical record', () => {
  const home = temp();
  install(home, [{ name: 'first', command: 'first-mcp', args: ['--v1'] }]);
  write(CUSTOM(home), { servers: [{ name: 'first', command: 'first-mcp', args: ['--v2'] }, { name: 'second', command: 'second-mcp', args: ['--v1'] }] });
  const u = run(home, ['--update', '--yes', '--no-exec']);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const d = readJson(MCP(home));
  d.mcpServers.first = { command: 'mine-first' };
  d.mcpServers.second = { command: 'mine-second' };
  write(MCP(home), d);
  const r = uninstall(home);
  const rec = readJson(stateFile(home)).files.filter((f) => f.path === MCP(home));
  assert.deepEqual(rec.flatMap((f) => f.applied.map((e) => e.path.join('.'))), ['mcpServers.first', 'mcpServers.second'], `one record per slot, oldest first: ${JSON.stringify(rec)}`);
  assert.deepEqual(rec.at(-1).applied[0].value.args, ['--v2'], 'kept first carries its newest record');
  assert.equal(keptLines(r).length, 1, `Kept printed once:\n${r.stdout}`);
  assert.equal(leftLines(r, 'mcp_config.json').length, 1, `left printed once per file:\n${r.stdout}`);
  fs.rmSync(home, { recursive: true, force: true });
});
