// #873: every Serena session started its own dashboard; on Windows that is `app` mode, one tray icon per session. lean launches
// Serena with --enable-web-dashboard false, and --update moves a lean-written 2.7 entry to it while leaving a user-changed one.
// #919: the launch is now lean's uv tool copy with no project at start; --update moves lean's 2.7 and 2.8 uvx entries to it.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { pinSpec } from '../scripts/lib/pins.mjs';
import { serenaBin } from '../scripts/lib/serena.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const CORE_MCP = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8')).servers;
// The core launch as an agent receives it: the pin resolved (#919: `{uvbin:serena}` stays until a HOME resolves it).
const SERENA = CORE_MCP.serena.command.map((a) => a.replace(/^\{pin:([\w-]+)\}$/, (_, k) => pinSpec(k)));
const FLAG = ['--enable-web-dashboard', 'false'];
// #919: what an adapter writes for this HOME: lean's uv tool copy, `--context <ctx>`, the dashboard flag, no project at start.
const NEW = (home, ctx) => [serenaBin(home, { realHome: false }), 'start-mcp-server', '--context', ctx, ...FLAG];
// The uvx launch 2.8 wrote, literally (the dashboard flag, then --project-from-cwd).
const V28 = (ctx) => ['uvx', '-p', '3.13', '--from', pinSpec('serena'), 'serena', 'start-mcp-server', '--context', ctx, ...FLAG, '--project-from-cwd'];
const j = path.join;
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });
const get = (doc, keys) => keys.reduce((o, k) => o?.[k], doc);
// opencode writes one `command` array; antigravity writes `command` + `args`.
const argv = (entry) => (Array.isArray(entry?.command) ? entry.command : entry ? [entry.command, ...entry.args] : []);
const hasFlag = (cmd) => cmd.slice(0, -1).some((a, i) => a === FLAG[0] && cmd[i + 1] === FLAG[1]);
// The launch as 2.7 wrote it: the same argv without the dashboard flag pair.
const withoutFlag = (cmd) => { const i = cmd.indexOf(FLAG[0]); return i < 0 ? [...cmd] : [...cmd.slice(0, i), ...cmd.slice(i + 2)]; };
// 2.7: the same launch with no dashboard flag.
const V27 = withoutFlag(V28('ide'));

function newHome() { return fs.mkdtempSync(j(os.tmpdir(), 'lean-serena-873-')); }
// --no-exec: the plan is rendered and written, no tool runs and no command is spawned.
function run(home, args) {
  return spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args],
    { encoding: 'utf8', env: hermeticEnv(home, { USERPROFILE: home, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE }) });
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
// #919: an arm starts at lean's serena binary: `"…serena(.exe)","start-mcp-server"` or antigravity's `,"args":["start-mcp-server"`.
const serenaCommands = (plan) => JSON.stringify(plan).match(/serena(?:\.exe)?"(?:,"args":\[|,)"start-mcp-server[^\]]*/g) ?? [];

test('#873 the core serena command disables the dashboard', () => {
  assert.ok(hasFlag(SERENA), `expected ${FLAG.join(' ')} in the serena command: ${SERENA.join(' ')}`);
  // #919: lean's uv tool copy, and no project at start (language servers start on activate_project).
  assert.equal(SERENA[0], '{uvbin:serena}');
  assert.ok(!SERENA.includes('--project-from-cwd'), SERENA.join(' '));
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
      assert.deepEqual(cmd, NEW(home, 'ide'), `${agent}: the new launch, in order`);
      // What actually reaches the agent: --context is inserted by its adapter, the dashboard flag is not lost.
      assert.ok(hasFlag(cmd), `${agent}: dashboard off`);
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// A real 2.7 install: the engine wrote serena on the 2.7 launch (no dashboard flag), so state.json records that as the
// entry's `applied` value and the file on disk holds it. `edit(agent, cmd)` returns the user's own launch for that agent, if any.
function install27(edit = () => null, old = V27) {
  const home = newHome();
  const r = run(home, ['--no-exec', '--yes', '--agents', 'opencode-v2,antigravity', '--tools', 'serena']);
  assert.equal(r.status, 0, r.stderr);
  const stateFile = j(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [agent, file, keys] of shared(home)) {
    const cmd = edit(agent, old) ?? old;
    const row = state.files.find((f) => f.path === file);
    const applied = row.applied.find((e) => JSON.stringify(e.path) === JSON.stringify([...keys, 'serena']));
    // state.json still records what lean wrote (2.7's launch); the file holds that, or the user's edit of it.
    const doc = read(file);
    const shape = (c) => (Array.isArray(get(doc, keys).serena.command) ? { ...get(doc, keys).serena, command: c } : { ...get(doc, keys).serena, command: c[0], args: c.slice(1) });
    applied.value = shape(old);
    get(doc, keys).serena = shape(cmd);
    fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  }
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  return home;
}

// Each case fails if a wildcard legacy pattern is re-added to an adapter: the user's edit would be overwritten (or, after
// --update, a `--remove-tools serena` run would delete it). Checked by re-adding the patterns from 042a84a and watching these fail.
for (const [agent] of shared('H')) {
  for (const [ver, old] of [['2.7', V27], ['2.8', V28('ide')]]) {
    test(`#873/#919 --update moves a lean-written ${ver} ${agent} serena entry to the installed launch`, () => {
      const home = install27(undefined, old);
      const [, file, keys] = shared(home).find(([a]) => a === agent);
      try {
        const r = run(home, ['--update', '--no-exec', '--yes']);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const cmd = argv(get(read(file), keys).serena);
        assert.deepEqual(cmd, NEW(home, 'ide'), `${agent}: the ${ver} entry lean wrote is moved to the new launch`);
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    });
  }
}

for (const [agent] of shared('H')) {
  for (const [label, edit] of [['--context', (cmd) => cmd.map((a) => (a === 'ide' ? 'desktop-app' : a))],
    ['--from', (cmd) => cmd.map((a) => (a.startsWith('git+') ? 'git+https://github.com/me/serena@main' : a))]]) {
    test(`#873 --update keeps a ${agent} serena entry the user changed with ${label}`, () => {
      let mine = null;
      const home = install27((a, cmd) => (a === agent ? (mine = edit(cmd)) : null));
      const [, file, keys] = shared(home).find(([a]) => a === agent);
      try {
        const r = run(home, ['--update', '--no-exec', '--yes']);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.deepEqual(argv(get(read(file), keys).serena), mine, 'the user-changed entry is untouched');
        // The clobber was silent on --update; the deletion came after. --remove-tools must leave the user's entry alone.
        assert.equal(run(home, ['--remove-tools', 'serena', '--no-exec', '--yes']).status, 0);
        const after = fs.existsSync(file) ? get(read(file), keys)?.serena : undefined;
        assert.deepEqual(argv(after), mine, 'the user-changed entry is not removed either');
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    });
  }
}

for (const [agent] of shared('H')) {
  test(`#873 --uninstall after --update removes the ${agent} serena entry lean wrote`, () => {
    const home = install27();
    const [, file, keys] = shared(home).find(([a]) => a === agent);
    try {
      assert.equal(run(home, ['--update', '--no-exec', '--yes']).status, 0);
      const u = run(home, ['--uninstall', '--no-exec', '--yes']);
      assert.equal(u.status, 0, u.stdout + u.stderr);
      // 2.7 created the file for lean's entry alone; --uninstall removes lean's entry, and the file it was alone in.
      const left = fs.existsSync(file) ? get(read(file), keys)?.serena : undefined;
      assert.equal(left, undefined, `${agent}: lean's serena entry is gone`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
}

test('#873 claude --update replaces a serena server lean added in 2.7, and leaves one the user changed', () => {
  const SERVER = 'serena MCP server (user scope)';
  const remove = ['claude', 'mcp', 'remove', '--scope', 'user', 'serena'];
  const add = (cmd) => ['claude', 'mcp', 'add', '--scope', 'user', 'serena', '--', ...cmd];
  // The real 2.7 Claude entry: --context claude-code, no dashboard flag. 2.8 added the flag.
  const V27C = withoutFlag(V28('claude-code'));
  // The user's own launch: 2.7's, on another client context.
  const mine = V27C.map((a) => (a === 'claude-code' ? 'desktop-app' : a));
  // `run` is a function of the HOME: #919's launch is the uv tool copy inside it.
  const cases = {
    'lean added it in 2.7': { entry: V27C, prior: true, kept: false, run: (h) => [remove, add(NEW(h, 'claude-code'))] },
    'lean added it in 2.8': { entry: V28('claude-code'), prior: true, kept: false, run: (h) => [remove, add(NEW(h, 'claude-code'))] },
    'the user changed it': { entry: mine, prior: true, kept: true, run: (h) => [add(NEW(h, 'claude-code'))], noStep: true },
    'lean recorded no serena step (a pre-lean or hand-edited entry)': { entry: V27C, prior: false, kept: true, run: (h) => [add(NEW(h, 'claude-code'))], noStep: true },
  };
  for (const [name, { entry, prior, kept, run: planOf, noStep }] of Object.entries(cases)) {
    const home = newHome();
    const plan = planOf('~'); // --dry-run --json prints the HOME as ~ (#717)
    try {
      fs.writeFileSync(j(home, '.claude.json'), JSON.stringify({ mcpServers: { serena: { type: 'stdio', command: entry[0], args: entry.slice(1) } } }));
      const stateFile = j(home, '.config', 'lean-agents', 'state.json');
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      // The step 2.7 recorded, as lean.mjs writes it: desc, ok, undo, tool. No `run`.
      const commands = prior ? [{ desc: SERVER, ok: true, undo: [remove], tool: 'serena' }] : [];
      // The saved setup 2.7 recorded, so --update keeps Claude Code and serena without repeating the flags.
      const options = { agents: ['claude'], tools: ['serena'], profile: 'none', network: preset('on'), privacy: 'standard', lang: 'en' };
      fs.writeFileSync(stateFile, JSON.stringify({ version: '2.7.0', files: [], pins: {}, harnesses: {}, options, commands }));
      const r = run(home, ['--update', '--no-exec', '--dry-run', '--json', '--yes']);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      // --dry-run --json prints the plan; the kept line goes to either stream, so the body is found between the braces.
      const out = r.stdout + r.stderr;
      const ran = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)).commands.filter((c) => c.desc === SERVER);
      // A kept entry plans no serena step at all; today's add would be skipped by `claude mcp get` anyway.
      assert.deepEqual(ran.map((c) => c.run), noStep ? [] : [plan], name);
      assert.equal(/Kept your existing Serena MCP entry/.test(out), kept, `${name}: ${kept ? 'one' : 'no'} kept line`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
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
