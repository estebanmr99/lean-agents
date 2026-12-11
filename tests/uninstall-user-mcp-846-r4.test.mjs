// #846 fix round 4: superseded chains on --uninstall. Each test drives scripts/lean.mjs in a temp HOME (--no-exec), never the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-r4-846-'));
const write = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`); };
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], {
  encoding: 'utf8',
  env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') },
});
const CUSTOM = (h) => path.join(h, '.config', 'lean-agents', 'custom.json');
const MCP = (h) => path.join(h, '.gemini', 'config', 'mcp_config.json');
const ok = (r) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r; };
const setTeam = (home, v) => write(CUSTOM(home), { servers: [{ name: 'team', command: 'team-mcp', args: [`--${v}`] }] });
const keptLines = (r) => r.stdout.split('\n').filter((l) => l.startsWith('Kept:'));

test('#846 round 4 blocker 1: an oscillating chain v1 -> v2 -> v3 -> v2 is judged once against the newest record', () => {
  const home = temp();
  setTeam(home, 'v1');
  ok(run(home, ['--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'rtk']));
  for (const v of ['v2', 'v3', 'v2']) { setTeam(home, v); ok(run(home, ['--update', '--yes', '--no-exec'])); }
  const d = readJson(MCP(home));
  assert.deepEqual(d.mcpServers.team.args, ['--v2']);
  const v3 = { command: 'team-mcp', args: ['--v3'], env: {} };
  d.mcpServers.team = v3;
  write(MCP(home), d);
  const r = ok(run(home, ['--uninstall', '--yes']));
  assert.equal(fs.existsSync(MCP(home)), true, `the file stays:\n${r.stdout}`);
  assert.deepEqual(readJson(MCP(home)).mcpServers.team, v3, `the user's value stays:\n${r.stdout}`);
  assert.equal(keptLines(r).length, 1, `one Kept line:\n${r.stdout}`);
  fs.rmSync(home, { recursive: true, force: true });
});

test('#846 round 4 blocker 2: a second --uninstall never resurrects v1 from a superseded record backup', () => {
  const home = temp();
  const mine = { command: 'mine' };
  write(MCP(home), { mcpServers: { myServer: mine } });
  setTeam(home, 'v1');
  ok(run(home, ['--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'rtk']));
  setTeam(home, 'v2');
  ok(run(home, ['--update', '--yes', '--no-exec']));
  const edited = { command: 'team-mcp', args: ['--mine'], env: {} };
  const d = readJson(MCP(home));
  d.mcpServers.team = edited;
  write(MCP(home), d);
  for (let i = 0; i < 2; i++) {
    const r = ok(run(home, ['--uninstall', '--yes']));
    const now = readJson(MCP(home));
    assert.deepEqual(now.mcpServers.myServer, mine, `run ${i + 1}: myServer kept:\n${r.stdout}`);
    assert.deepEqual(now.mcpServers.team, edited, `run ${i + 1}: user's team value kept:\n${r.stdout}`);
    assert.ok(!JSON.stringify(now).includes('--v1'), `run ${i + 1}: no v1:\n${JSON.stringify(now)}`);
  }
  // The user puts lean's v2 value back: the next --uninstall takes it out and returns the file to its pre-lean state, never v1.
  const back = readJson(MCP(home));
  back.mcpServers.team = { command: 'team-mcp', args: ['--v2'], env: {} };
  write(MCP(home), back);
  const r3 = ok(run(home, ['--uninstall', '--yes']));
  assert.deepEqual(readJson(MCP(home)), { mcpServers: { myServer: mine } }, `pre-lean state, no v1:\n${r3.stdout}`);
  fs.rmSync(home, { recursive: true, force: true });
});
