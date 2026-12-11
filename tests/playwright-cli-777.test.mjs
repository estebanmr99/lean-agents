// #777: `playwright` is the Playwright CLI + its skill for Claude Code, OpenCode 2 and Antigravity, and the MCP server is the
// opt-in `playwright-mcp` tool. These tests pin the four promises: a fresh install writes the CLI and the skill (no MCP entry), an
// --update migrates an unchanged lean entry and keeps one the user changed, --uninstall / --remove-tools undo the skill and only
// lean's CLI, and --doctor reads the CLI version. Every engine run is --home (a temp dir); commands are undone by no-ops.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { PINS } from '../scripts/lib/pins.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { cliCommands, skillCommand } from '../scripts/lib/playwright-cli.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const CLI = 'playwright-cli';
const TEAM = ['claude', 'opencode-v2', 'antigravity'];
const PIN = PINS[CLI].version.replace(/\./g, '\\.');

// The engine's own file reads follow HOME (only the commands it runs get --home), and the skill folders are read from it
// (playwright-cli.mjs). Each test points HOME and XDG_CONFIG_HOME at its sandbox, so no real folder is read or written.
const savedEnv = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
const setHome = (home) => { process.env.HOME = home; process.env.XDG_CONFIG_HOME = path.join(home, '.config'); };
test.after(() => Object.assign(process.env, savedEnv));
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const writeState = (home, s) => fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
const opencodeFile = (home) => path.join(home, '.config', 'opencode', 'opencode.jsonc');
const open = (f) => parse(fs.readFileSync(f, 'utf8'), [], { allowTrailingComma: true });
const core = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8'));

// Every planned command is replaced by a no-op right before each engine run (in state.json, and for older engines in the state the
// engine writes itself, which would otherwise record the real argv): this file never starts npm, npx or a client CLI.
const NOOP = [process.execPath, '-e', '0'];
// No pins and version 2.6.0: the engine never skips a step for a pin the state lacks, and the update path leaves the files be.
const record = { version: '2.6.0', installedAt: new Date().toISOString(), files: [], commands: [], pins: {} };
const options = { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard', lang: 'en', profile: 'none', terminals: [], network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' } };
const stubState = (home) => {
  const s = fs.existsSync(stateFile(home)) ? readState(home) : { ...record, options };
  for (const c of s.commands ?? []) if (c.undo?.length) c.undo = [NOOP];
  fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true });
  writeState(home, s);
};
// The engine discovers tools on PATH (node, npm, claude, opencode, agy, uvx, ...). PATH stays real, HOME does not.
const env = { PATH: process.env.PATH, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE, LEAN_AGENTS_APP_VERSIONS: '{}' };
const sandbox = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-777-'));
// A spawn failure is reported as its error instead of throwing, so an assertion shows what the engine printed; the no-op undos
// the state carries keep every real command (npm, npx, a client CLI) from starting. `stub: false` is for a --no-exec run that
// only plans: it reads the state's own undo.
const run = (home, args, { stub = true } = {}) => {
  setHome(home);
  if (stub) stubState(home);
  const r = childProcess.spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', ...args], { encoding: 'utf8', env: { ...env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.error ? { status: 1, stdout: '', stderr: String(r.error) } : r;
};
const base = (home, agents = 'opencode-v2') => {
  const r = run(home, ['--agents', agents, '--tools', 'rtk,context-mode']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
};

const cmds = (home, pred) => (readState(home).commands ?? []).filter(pred);
// The state keeps a record only for a step that ran; before a run (or one that stopped early), the step comes from the command
// that plans it. Run as if no playwright-cli were on PATH: this machine's global CLI is not the sandbox's, and only that step
// looks for one.
const step = (home, desc) => [readState(home).commands ?? [], readState(home).pending?.steps ?? [], cliCommands(TEAM)].flat().find((c) => c.desc === desc);
// A state that names a fresh machine's CLI (with the undo) and the chosen tool, so the next run keeps the install as planned
// instead of copying the real one.
const seedPlaywright = (home, agents) => {
  const [cli] = cliCommands(agents.split(','));
  const s = readState(home);
  s.options = { ...s.options, tools: ['playwright', 'rtk', 'context-mode'] };
  writeState(home, { ...s, commands: [...(s.commands ?? []), { ...cli, ok: false }] });
};

test('#777 a fresh install writes the pinned CLI and one skill per terminal agent, and no Playwright MCP entry', () => {
  const home = sandbox();
  setHome(home);
  // The planned steps: the CLI (which npm installs at the pin) and one skill per agent. Their undo is a no-op, and line by line,
  // which also ends the run with no terminal to wait for, so the state keeps them.
  const planned = [cliCommands(TEAM)[0], skillCommand({ agent: 'claude', home, target: path.join(home, '.claude') }), skillCommand({ agent: 'opencode-v2', home, target: path.join(home, '.config', 'opencode') })];
  try {
    fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true });
    writeState(home, { ...record, commands: planned.map((c) => ({ ...c, undo: [NOOP] })) });
    const r = run(home, ['--agents', 'claude,opencode-v2', '--tools', 'playwright,rtk,context-mode']);
    // The state's save keeps only `desc`, `undo` and `ok` per command, so a record names the planned step and its undo; `run` is
    // read from the plan itself, before the stub replaces it.
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(planned[0].run, [['npm', 'install', '-g', `@playwright/cli@${PINS[CLI].version}`]], 'npm installs the pinned package');
    assert.ok(step(home, `${CLI} skill for claude-code`), `the Claude Code skill step is planned\n${r.stdout.slice(r.stdout.indexOf('  Commands:'))}`);
    // Its undo is the Skills CLI's own removal.
    assert.match(skillCommand({ agent: 'opencode-v2', home }).undo[0].join(' '), new RegExp(`skills@[\\d.]+ remove ${CLI} -a opencode -g -y$`));
    // No Playwright server for the agents that get the CLI.
    const oc = open(opencodeFile(home));
    assert.equal(oc.mcp?.servers?.playwright, undefined, 'opencode.jsonc carries no Playwright server');
    assert.ok(!readState(home).commands.some((s) => /playwright MCP server/.test(s.desc ?? '')), 'no Claude Code MCP step');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 the opt-in playwright-mcp tool still writes the server under its own tool name', () => {
  const home = sandbox();
  setHome(home);
  try {
    run(home, ['--agents', 'opencode-v2,vscode-copilot', '--tools', 'playwright-mcp']);
    // Same entry the engine writes: the core server with `{pin:playwright-mcp}` resolved to the pinned npm package.
    const pin = `@playwright/mcp@${PINS['playwright-mcp'].version}`;
    const oc = open(opencodeFile(home)).mcp.servers.playwright;
    assert.equal(oc.type, 'local', 'OpenCode writes its local-server form of the core entry');
    assert.deepEqual(oc.command, core().servers.playwright.command.map((a) => (a === '{pin:playwright-mcp}' ? pin : a)));
    assert.ok(JSON.stringify(open(path.join(home, '.copilot', 'mcp-config.json')).mcpServers.playwright).includes(pin));
    assert.ok((readState(home).files ?? []).some((f) => (f.applied ?? []).some((e) => e.tool === 'playwright-mcp')), 'the shared-file edit is recorded for playwright-mcp');
    assert.ok(!readState(home).commands.some((s) => s.tool === 'playwright' || s.installed), 'no CLI install for the MCP-only tool');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// A lean 2.6.0 state: the `playwright` MCP entry in OpenCode's config, recorded under the `playwright` tool. `value` swaps in what
// the user would have written over lean's copy.
function seedLegacy(home, value = null) {
  const leanValue = core().servers.playwright;
  fs.writeFileSync(opencodeFile(home), `${JSON.stringify({ mcp: { servers: { playwright: value ?? leanValue } } }, null, 2)}\n`);
  const s = readState(home);
  s.version = '2.6.0';
  s.options.tools.push('playwright');
  s.files.push({ path: opencodeFile(home), kind: 'json', tool: 'playwright', applied: [{ path: ['mcp', 'servers', 'playwright'], value: leanValue, mode: 'setIfAbsent', tool: 'playwright' }] });
  writeState(home, s);
}

test('#777 --update removes an unchanged lean Playwright MCP entry with its record and keeps one the user changed', () => {
  for (const [label, value] of [['unchanged', null], ['changed', { type: 'local', command: ['my-own-playwright'] }]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home);
      seedLegacy(home, value);
      const r = run(home, ['--update', '--agents', 'opencode-v2', '--tools', 'playwright']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const servers = open(opencodeFile(home)).mcp.servers;
      const kept = JSON.stringify(readState(home).files).includes('"mcp","servers","playwright"');
      if (label === 'unchanged') {
        assert.equal(servers.playwright, undefined, 'lean\'s entry is gone');
        assert.equal(kept, false, 'and so is its state record');
        assert.match(r.stdout, /removed the playwright MCP entry from .+opencode\.jsonc/);
        assert.ok(step(home, `install ${CLI} ${PINS[CLI].version}`), 'the CLI is installed in its place');
        assert.ok(step(home, `${CLI} skill for opencode`), 'so is the skill');
      } else {
        assert.deepEqual(servers.playwright, value, 'the user\'s entry stays untouched');
        assert.equal(kept, true, 'and its record stays, so --remove-tools offers it once the user restores lean\'s value');
        assert.match(r.stdout, /kept your Playwright MCP entry in .+opencode\.jsonc/);
      }
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777 --uninstall undoes each skill and the CLI lean installed, as the records saved in state.json', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude,opencode-v2');
    // A seed that names the install with its undo keeps it: no copy of the CLI is on PATH, so lean plans to install it.
    seedPlaywright(home, 'claude,opencode-v2');
    // The seed is lean's own record, with lean's undo; the run replaces it with the no-op's.
    assert.deepEqual(cmds(home, (c) => c.desc === `install ${CLI} ${PINS[CLI].version}`)[0].undo, [['npm', 'uninstall', '-g', '@playwright/cli']], 'lean\'s own record uninstalls the package it installed');
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode']);
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    // --uninstall plans its undos and runs them, so a dry run prints the plan and the stubbed no-ops run.
    const dry = run(home, ['--uninstall', '--dry-run']);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /undo: install playwright-cli/);
    assert.match(dry.stdout, /undo: playwright-cli skill for claude-code/);
    assert.match(dry.stdout, /undo: playwright-cli skill for opencode/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 --remove-tools playwright takes the skill of each agent and the shared CLI with the last agent that uses it', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude,opencode-v2');
    seedPlaywright(home, 'claude,opencode-v2');
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode']);
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r = run(home, ['--remove-tools', 'playwright']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Removed: playwright(\.| )/, 'the tool goes');
    // A removal prints the tool and each undo line, the CLI's among them (the last agent that uses it takes the shared install).
    assert.match(r.stdout, /- undo: install playwright-cli/, 'the CLI goes with the last agent that uses it');
    assert.match(r.stdout, /- undo: playwright-cli skill for claude-code/, 'the Claude Code skill goes');
    assert.match(r.stdout, /- undo: playwright-cli skill for opencode/, 'the OpenCode skill goes');
    assert.ok(!(readState(home).commands ?? []).some((c) => c.tool === 'playwright' && c.ok !== false), 'no playwright record is left behind');
    assert.ok(!(readState(home).options.tools ?? []).includes('playwright'), 'and the tool is no longer saved');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 --doctor reads playwright-cli against the pin and each terminal agent\'s skill file', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude,opencode-v2');
    run(home, ['--agents', 'claude,opencode-v2', '--tools', 'playwright']);
    const pin = PINS[CLI].version;
    const older = pin.replace(/(\d+)$/, (n) => String(Math.max(0, Number(n) - 1)));
    const rows = [];
    doctor({
      home, state: readState(home), exec: true, collect: rows,
      run: (argv) => (argv[0] === CLI ? { ok: true, out: `${older} (something)\n` } : { ok: false, out: '' }),
    });
    // The real Skills CLI never ran here, so the skill row's status is not what this test reads.
    const cli = rows.find((r) => r.item === `${CLI} on PATH`);
    assert.equal(cli?.status, 'error', `the probe's version is read from \`${CLI} --version\`` + JSON.stringify(rows.filter((r) => /playwright/.test(r.item))));
    assert.ok(cli.detail.includes(older) && /older than the pinned/.test(cli.detail), 'an older CLI is reported against the pin');
    for (const agent of ['claude', 'opencode-v2']) assert.ok(rows.some((r) => r.item === `${CLI} skill (${agent})`), `a skill row for ${agent}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
