// #873: every Serena session started its own dashboard; on Windows that is `app` mode, one tray icon per session. lean launches
// Serena with --enable-web-dashboard false, and --update moves a lean-written 2.7 entry to it while leaving a user-changed one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { pinSpec } from '../scripts/lib/pins.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const CORE_MCP = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8')).servers;
// The core launch as an agent receives it: the pin resolved.
const SERENA = CORE_MCP.serena.command.map((a) => a.replace(/^\{pin:([\w-]+)\}$/, (_, k) => pinSpec(k)));
const FLAG = ['--enable-web-dashboard', 'false'];
// What an adapter writes: the core command with `--context <ctx>` after `start-mcp-server`.
const withContext = (ctx) => { const c = [...SERENA]; c.splice(c.indexOf('start-mcp-server') + 1, 0, '--context', ctx); return c; };
const env = { PATH: process.env.PATH, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE };
const j = path.join;
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });
const get = (doc, keys) => keys.reduce((o, k) => o?.[k], doc);
// opencode writes one `command` array; antigravity writes `command` + `args`.
const argv = (entry) => (Array.isArray(entry?.command) ? entry.command : entry ? [entry.command, ...entry.args] : []);
const hasFlag = (cmd) => cmd.slice(0, -1).some((a, i) => a === FLAG[0] && cmd[i + 1] === FLAG[1]);
// The launch as 2.7 wrote it: the same argv without the dashboard flag pair.
const withoutFlag = (cmd) => { const i = cmd.indexOf(FLAG[0]); return i < 0 ? [...cmd] : [...cmd.slice(0, i), ...cmd.slice(i + 2)]; };

function newHome() { return fs.mkdtempSync(j(os.tmpdir(), 'lean-serena-873-')); }
// --no-exec: the plan is rendered and written, no tool runs and no command is spawned.
function run(home, args) {
  return spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args],
    { encoding: 'utf8', env: { ...env, HOME: home } });
}

// The JSON files opencode-v2 and antigravity write, with the path their serena entry lives at. Claude's MCP server is a
// `claude mcp add` command, not an owned file edit: its rendered command is checked in --dry-run --json below.
const shared = (home) => [['opencode-v2', j(home, '.config', 'opencode', 'opencode.jsonc'), ['mcp', 'servers']],
  ['antigravity', j(home, '.gemini', 'config', 'mcp_config.json'), ['mcpServers']]];

const agents = ['claude', 'opencode-v2', 'antigravity'];
// Every `serena` arm the plan runs or writes, one per agent, from the plan itself.
const rendered = (home) => {
  const r = run(home, ['--no-exec', '--dry-run', '--json', '--yes', '--agents', agents.join(','), '--tools', 'serena']);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const serenaCommands = (plan) => JSON.stringify(plan).match(/"?uvx"?[^\]]*start-mcp-server[^\]]*/g) ?? [];

test('#873 the core serena command disables the dashboard', () => {
  assert.ok(hasFlag(SERENA), `expected ${FLAG.join(' ')} in the serena command: ${SERENA.join(' ')}`);
  assert.equal(SERENA.at(-1), '--project-from-cwd', '--project-from-cwd stays last');
});

test('#873 claude, opencode-v2 and antigravity render serena with --enable-web-dashboard false', () => {
  const home = newHome();
  try {
    const arms = serenaCommands(rendered(home));
    assert.equal(arms.length, 3, `one serena launch per agent: ${arms.join(' | ')}`);
    for (const arm of arms) assert.match(arm.replace(/","args":\[/, ','), /--enable-web-dashboard","false/, `dashboard off: ${arm}`);
    const r = run(home, ['--no-exec', '--yes', '--agents', agents.join(','), '--tools', 'serena']);
    assert.equal(r.status, 0, r.stderr);
    for (const [agent, file, keys] of shared(home)) {
      const cmd = argv(get(read(file), keys)?.serena);
      assert.ok(Array.isArray(cmd), `${agent}: serena entry written to ${file}`);
      assert.deepEqual(cmd, withContext('ide'), `${agent}: the new launch, in order`);
      // What actually reaches the agent: --context is inserted by its adapter, the dashboard flag is not lost.
      assert.ok(hasFlag(cmd), `${agent}: dashboard off`);
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// A 2.7 install: serena entries as lean wrote them, one of them changed by the user afterwards.
function legacy() {
  const home = newHome();
  const r = run(home, ['--no-exec', '--yes', '--agents', 'opencode-v2,antigravity', '--tools', 'serena']);
  assert.equal(r.status, 0, r.stderr);
  const old = withoutFlag(withContext('ide')); // 2.7: same launch without the dashboard flag
  for (const [, file, keys] of shared(home)) {
    const doc = read(file);
    const entry = get(doc, keys).serena;
    if (Array.isArray(entry.command)) entry.command = old;
    else entry.command = old[0], entry.args = old.slice(1);
    fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  }
  const mine = j(home, '.gemini', 'config', 'mcp_config.json');
  const doc = read(mine);
  const userArgs = [...old.slice(1).filter((a) => a !== 'ide'), 'desktop-app']; // the user's own edit
  doc.mcpServers.serena.args = userArgs;
  fs.writeFileSync(mine, JSON.stringify(doc, null, 2));
  return { home, userArgs };
}

test('#873 --update gives a lean-written 2.7 serena entry the dashboard flag and keeps a user-changed one', () => {
  const { home, userArgs } = legacy();
  try {
    const r = run(home, ['--update', '--no-exec', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const [agent, file, keys] of shared(home)) {
      const entry = get(read(file), keys).serena;
      const cmd = argv(entry);
      const userChanged = agent === 'antigravity';
      assert.equal(hasFlag(cmd), !userChanged, `${agent}: ${userChanged ? 'user-changed entry kept as is' : 'moved to the new launch'}`);
      if (userChanged) assert.deepEqual(entry.args, userArgs, 'the user-changed entry is untouched');
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#873 --doctor reports serena OK with the extra args', () => {
  const home = newHome();
  try {
    const r = run(home, ['--no-exec', '--yes', '--agents', agents.join(','), '--tools', 'serena']);
    assert.equal(r.status, 0, r.stderr);
    let out = '';
    const write = process.stdout.write;
    process.stdout.write = (s) => { out += s; return true; };
    try {
      doctor({ home, state: JSON.parse(fs.readFileSync(j(home, '.config', 'lean-agents', 'state.json'), 'utf8')),
        exec: false, json: true, network: preset('off') });
    } finally { process.stdout.write = write; }
    const report = JSON.parse(out);
    const pinRows = report.rows.filter((x) => x.item.includes('mcp serena pin'));
    assert.deepEqual(pinRows, [], `no mismatch on the new command: ${JSON.stringify(pinRows)}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
