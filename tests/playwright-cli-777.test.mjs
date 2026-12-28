// #777: `playwright` is the Playwright CLI + its skill for Claude Code, OpenCode 2 and Antigravity. #923: the opt-in
// `playwright-mcp` MCP tool is gone; the removal paths still undo the entries 2.6-2.8 wrote. These tests pin the four promises:
// a fresh install writes the CLI and the skill (no MCP entry), an --update migrates an unchanged lean entry and keeps one the user
// changed, --uninstall / --remove-tools undo the skill and only lean's CLI, and --doctor reads the CLI version. Every engine run is --home (a temp dir); commands are undone by no-ops.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';
import { PINS } from '../scripts/lib/pins.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { SKILLS_AGENT } from '../scripts/lib/lean-team.mjs';
import { cliCommands, skillCommand, migratePlaywrightMcp } from '../scripts/lib/playwright-cli.mjs';
import { revertToolEdits, sha } from '../scripts/lib/fsops.mjs';
import { loadCore } from '../scripts/lib/render.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';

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
const open = (f) => (fs.existsSync(f) ? parse(fs.readFileSync(f, 'utf8'), [], { allowTrailingComma: true }) : null);
const core = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8'));
// The servers as lean writes them, `{pin:...}` resolved (render.mjs loadCore).
const leanServers = () => loadCore(ROOT).mcp;
// #923: the Playwright MCP servers left core/mcp.json and core/pins.json in 2.9.0; these are the launches 2.8 wrote (pin 0.0.87),
// the entries an --update or --uninstall of an older install still finds.
const MCP_PIN = '@playwright/mcp@0.0.87';
const OLD = { playwright: { command: ['npx', '-y', MCP_PIN, '--headless'] }, 'playwright-extension': { command: ['npx', '-y', MCP_PIN, '--extension'] } };

// Every planned command is replaced by a no-op right before each engine run (in state.json, and for older engines in the state the
// engine writes itself, which would otherwise record the real argv): this file never starts npm, npx or a client CLI.
const NOOP = [process.execPath, '-e', '0'];
// No pins and version 2.6.0: the engine never skips a step for a pin the state lacks, and the update path leaves the files be.
const record = { version: '2.6.0', installedAt: new Date().toISOString(), files: [], commands: [], pins: {} };
const options = { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard', lang: 'en', profile: 'none', terminals: [], network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' } };
const stubState = (home) => {
  const s = fs.existsSync(stateFile(home)) ? readState(home) : { ...record, options };
  // It copies the records (structuredClone), so a no-op undo cannot cross into the copied ones.
  for (const c of s.commands ?? []) if (c.undo?.length) c.undo = [NOOP];
  fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true });
  writeState(home, s);
};
// A PATH of stubs and nothing else: `npx` (and on Windows `npx.cmd`) records `cwd|argv` of each call and succeeds, `npm` records
// its package and installs a fake `playwright-cli` into the temp prefix, and `claude`, `opencode`, `agy`, `rtk`, `brew` and `git`
// exit 0 with `claude mcp get` printing the answer the test set (empty = the server is not there). The stubs call system tools by
// absolute path, so no host Node, nvm, Homebrew or global prefix is on PATH: nothing this file runs can reach a real install.
function stubBin(home, { get = '' } = {}) {
  const bin = path.join(home, '.stub-bin');
  fs.mkdirSync(bin, { recursive: true });
  const sh = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const cmd = (name, body) => fs.writeFileSync(path.join(bin, `${name}.cmd`), `@echo off\r\n${body}\r\n`);
  sh('npx', 'printf \'%s|%s\\n\' "$PWD" "$*" >> "$HOME/npx.log"\n[ -e "$HOME/npx-fail" ] && exit 1\nexit 0');
  cmd('npx', 'echo %CD%^|%*>> "%HOME%\\npx.log"\r\nif exist "%HOME%\\npx-fail" exit /b 1\r\nexit /b 0');
  sh('npm', 'printf \'%s|%s|%s\\n\' "$PWD" "$*" "$NPM_CONFIG_PREFIX" >> "$HOME/npm.log"\ncase " $* " in *" prefix -g "*) echo "$HOME/.npm-probed";; *" install "*) P="\${NPM_CONFIG_PREFIX:-$HOME/.npm-probed}"; /bin/mkdir -p "$P/bin"; printf \'#!/bin/sh\\necho 0.0.0\\n\' > "$P/bin/playwright-cli"; /bin/chmod +x "$P/bin/playwright-cli";; esac');
  cmd('npm', 'echo %CD%^|%*^|%NPM_CONFIG_PREFIX%>> "%HOME%\\npm.log"\r\necho %*| "%SystemRoot%\\System32\\find.exe" "prefix" >nul && echo %HOME%\\.npm-probed\r\nexit /b 0');
  const agent = (name, extra = '') => { sh(name, `printf '%s|%s\\n' "$PWD" "$*" >> "$HOME/${name}.log"\n${extra}exit 0`); cmd(name, `echo %CD%^|%*>> "%HOME%\\${name}.log"\r\n${extra ? 'if exist "%HOME%\\claude-mcp-get.txt" type "%HOME%\\claude-mcp-get.txt"\r\n' : ''}exit /b 0`); };
  // A `claude mcp get <server>` prints the file `claude-mcp-get.txt` of the sandbox (the engine passes a child only a short list
  // of variables, so the answer cannot ride in the environment); empty = "the server is not there".
  const answer = path.join(home, 'claude-mcp-get.txt');
  fs.writeFileSync(answer, get);
  for (const c of ['claude', 'opencode', 'agy', 'rtk', 'brew', 'git']) agent(c, c === 'claude' ? 'if [ "$1 $2" = "mcp get" ] && [ -s "$HOME/claude-mcp-get.txt" ]; then /bin/cat "$HOME/claude-mcp-get.txt"; fi\n' : '');
  return { bin, env: isolated(home, bin) };
}
// Everything an exec run may reach: PATH is the stub folder, and HOME, nvm and npm's prefix and cache are inside the sandbox.
// OPENCODE=0 says the runs are not inside a session, whose --update would defer the OpenCode files (opencode-service.mjs).
const isolated = (home, bin) => hermeticEnv(tempRoot(), {
  PATH: bin,
  HOME: home, USERPROFILE: home,
  // The engine's npm global prefix, which its uninstall command carries; a temp prefix here would leak into the state.
  NPM_CONFIG_PREFIX: path.join(home, '.npm-prefix'), npm_config_prefix: path.join(home, '.npm-prefix'),
  LEAN_AGENTS_NODE: TOOL_NODE, LEAN_AGENTS_APP_VERSIONS: '{}', OPENCODE: '0',
});
const lines = (home, name) => (fs.existsSync(path.join(home, name)) ? fs.readFileSync(path.join(home, name), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.replace(/"/g, '')) : []);
const sandbox = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-777-'));
// A spawn failure is reported as its error instead of throwing, so an assertion shows what the engine printed. A run plans only
// (--no-exec) unless the test needs the stub commands to start (`exec: true`, or `real`, which checks one did): then PATH is the
// stub folder alone (stubBin) and the state's no-op undos keep every other command from starting. `stub: false` leaves the
// state's own undo. `env` is passed through on top of the sandbox's.
const run = (home, args, { stub = true, real = false, exec = real, env: extra = {}, args: flags = [] } = {}) => {
  setHome(home);
  if (stub) stubState(home);
  const stubs = stubBin(home, { get: extra.CLAUDE_MCP_GET ?? '' });
  const noExec = exec || flags.includes('--no-exec') ? [] : ['--no-exec'];
  // No terminal app is wired: whether Orca or Warp is installed here must not change what a run does.
  const terminal = args.includes('--terminal') || flags.includes('--terminal') ? [] : ['--terminal', 'none'];
  const r = childProcess.spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', ...noExec, ...terminal, ...args, ...flags], { encoding: 'utf8', env: { ...stubs.env, ...extra, CLAUDE_MCP_GET: undefined }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (real) assert.ok(fs.existsSync(path.join(home, 'npx.log')) || fs.existsSync(path.join(home, 'npm.log')) || (fs.existsSync(path.join(home, 'claude.log'))), `the run started no stub command\n${r.stdout}${r.stderr}`);
  return r.error ? { status: 1, stdout: '', stderr: String(r.error) } : r;
};
// An --update run from a plain terminal: the machine may run these tests inside OpenCode (OPENCODE=1), whose session makes
// --update defer the OpenCode steps (opencode-service.mjs).
const UPDATE = { env: { OPENCODE: '0' } };
// --update --dry-run: no OpenCode session check, no command run, the plan printed and the #777 migration applied.
const DRY = { env: { OPENCODE: '0' }, args: ['--dry-run'] };
// --update --dry-run --no-exec: no OpenCode session check, no command run, the plan printed and the steps recorded (an agent
// with no terminal to wait on, Antigravity, keeps its step this way).
const PLAN = { env: { OPENCODE: '0' }, args: ['--dry-run', '--no-exec'] };

const base = (home, agents = 'opencode-v2', { exec = false } = {}) => {
  const r = run(home, ['--agents', agents, '--tools', 'rtk,context-mode'], { exec });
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
  // The pin lean-agents saved when it ran the install: the sandbox has no global CLI to read. A test may name an older one.
  s.pins = { [CLI]: PINS[CLI].version, ...s.pins };
  s.options = { ...s.options, tools: ['playwright', 'rtk', 'context-mode'] };
  writeState(home, { ...s, commands: [...(s.commands ?? []), { ...cli, ok: false }] });
};

test('#777 a fresh install writes the pinned CLI and one skill per terminal agent, and no Playwright MCP entry', () => {
  const home = sandbox();
  setHome(home);
  // The planned steps: the CLI (which npm installs at the pin) and one skill per agent. Their undo is a no-op, and line by line,
  // which also ends the run with no terminal to wait for, so the state keeps them. OpenCode's `-a opencode -g` writes
  // `~/.agents/skills`, the shared folder OpenCode reads (docs/compatibility.md), so its step needs no other folder.
  const planned = [cliCommands(TEAM)[0], skillCommand({ agent: 'claude', home }), skillCommand({ agent: 'opencode-v2', home })];
  try {
    fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true });
    writeState(home, { ...record, commands: planned.map((c) => ({ ...c, undo: [NOOP] })) });
    const r = run(home, ['--agents', 'claude,opencode-v2', '--tools', 'playwright,rtk,context-mode']);
    // The state's save keeps only `desc`, `undo` and `ok` per command, so a record names the planned step and its undo; `run` is
    // read from the plan itself, before the stub replaces it.
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(planned[0].run, [['npm', 'install', '-g', `@playwright/cli@${PINS[CLI].version}`]], 'npm installs the pinned package');
    assert.ok(step(home, `${CLI} skill for claude-code`), `the Claude Code skill step is planned\n${r.stdout.slice(r.stdout.indexOf('  Commands:'))}`);
    // Its undo is the Skills CLI's own removal, of that agent's copy only (review-862-r4).
    assert.match(skillCommand({ agent: 'opencode-v2', home }).undo[0].join(' '), new RegExp(`skills@[\\d.]+ remove ${CLI} -a opencode -g -y$`));
    assert.match(skillCommand({ agent: 'claude', home }).undo[0].join(' '), new RegExp(`skills@[\\d.]+ remove ${CLI} -a claude-code -g -y$`));
    // Run as `npx` itself, never through a `cd` (spawnFor runs argv[0] without a shell: `cd` exits 0 and npx never starts), and
    // `-a opencode -g` is the agent id the Skills CLI knows, writing `~/.agents/skills`.
    const ocSkill = skillCommand({ agent: 'opencode-v2', home });
    assert.equal(ocSkill.run[0][0], 'npx', `the OpenCode skill runs npx directly\n${JSON.stringify(ocSkill.run)}`);
    assert.ok(!ocSkill.run[0].includes('cd'), `no cd wrapper\n${JSON.stringify(ocSkill.run)}`);
    assert.ok(ocSkill.run[0].includes('opencode'), 'the agent id is opencode');
    // No Playwright server for the agents that get the CLI.
    const oc = open(opencodeFile(home));
    assert.equal(oc.mcp?.servers?.playwright, undefined, 'opencode.jsonc carries no Playwright server');
    assert.ok(!readState(home).commands.some((s) => /playwright MCP server/.test(s.desc ?? '')), 'no Claude Code MCP step');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #923: the opt-in `playwright-mcp` tool is gone; tests/playwright-mcp-retired-923.test.mjs proves `--tools playwright-mcp` stops.

// A lean 2.6.0 state: the `playwright` MCP entry in OpenCode's config, recorded under the `playwright` tool. `value` swaps in what
// the user would have written over lean's copy.
function seedLegacy(home, value = null) {
  const leanValue = OLD.playwright;
  fs.writeFileSync(opencodeFile(home), `${JSON.stringify({ mcp: { servers: { playwright: value ?? leanValue } } }, null, 2)}\n`);
  const s = readState(home);
  s.version = '2.6.0';
  s.options.tools.push('playwright');
  s.files.push({ path: opencodeFile(home), kind: 'json', agent: 'opencode-v2', applied: [{ path: ['mcp', 'servers', 'playwright'], value: leanValue, mode: 'setIfAbsent' }] });
  writeState(home, s);
}

test('#777 --update removes an unchanged lean Playwright MCP entry with its record and keeps one the user changed', async () => {
  // The migration as --update runs it (migratePlaywrightMcp), on each CLI agent's config. The machine may run these tests inside an
  // OpenCode session, whose --update stops before it: the step is read here with the same revert the engine passes in.
  const { classifyToolEdits } = await import('../scripts/lib/fsops.mjs');
  const { mcpEditOwner } = await import('../scripts/lib/remove-edits.mjs');
  for (const [label, value] of [['unchanged', null], ['changed', { type: 'local', command: ['my-own-playwright'] }]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home);
      seedLegacy(home, value);
      const file = opencodeFile(home);
      const r = migratePlaywrightMcp({ files: readState(home).files, read: (fp) => fs.readFileSync(fp, 'utf8'), dryRun: true, revert: (files, fp) => revertToolEdits(files, fp, ['playwright-mcp'], { toolOf: mcpEditOwner, dryRun: true }) });
      const servers = open(file).mcp.servers;
      if (label === 'unchanged') {
        assert.deepEqual(r.gone, [file], 'lean\'s entry is taken out');
        assert.ok(!JSON.stringify(r.files).includes('"mcp","servers","playwright"'), 'and so is its state record');
        assert.deepEqual(r.kept, []);
        assert.deepEqual(servers.playwright, OLD.playwright, 'a dry run writes nothing');
      } else {
        assert.deepEqual(r.gone, [], 'the user\'s entry is never taken out');
        assert.deepEqual(r.kept, [file], 'it is kept and reported');
        assert.ok(JSON.stringify(r.files).includes('"mcp","servers","playwright"'), 'and its record stays, so --remove-tools offers it once the user restores lean\'s value');
        assert.deepEqual(servers.playwright, value);
      }
      // The plan on top of it: the CLI and its skill in place of the server (the migration runs after a dry run's return, so
      // the engine's own step is read here, not printed).
      const plan = run(home, ['--update', '--agents', 'opencode-v2', '--tools', 'playwright'], DRY);
      assert.equal(plan.status, 0, plan.stdout + plan.stderr);
      assert.ok(step(home, `install ${CLI} ${PINS[CLI].version}`), 'the CLI is installed in its place');
      assert.match(plan.stdout, new RegExp(`${CLI} skill for opencode \\(opencode-v2\\)`), 'so is the skill');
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
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    // --uninstall plans its undos and runs them, so a dry run prints the plan and the stubbed no-ops run.
    const dry = run(home, ['--uninstall', '--dry-run'], { exec: true });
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
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r = run(home, ['--remove-tools', 'playwright'], { exec: true });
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
// #777 2.6.0 recorded a `playwright` MCP edit with no `tool` tag (remove-edits.mjs editTool reads the core server key): the
// update migration must find it by path, as --remove-tools does. Cursor and VS Code chat keep the server for `playwright`.
const PLAYLIST = { 'opencode-v2': '.config/opencode/opencode.jsonc', 'antigravity': '.gemini/config/mcp_config.json', vscode: '.copilot/mcp-config.json', cursor: '.cursor/mcp.json' };
function seedLegacyJson(home, agent, { value = null, tool } = {}) {
  const file = path.join(home, ...PLAYLIST[agent].split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const server = OLD.playwright;
  // The full core server is the MCP-client entry (VS Code, Cursor); a local `command`/`args` pair is Antigravity's, and lean's own
  // `legacy` shape is what it wrote there. lean writes the pinned launch, `{pin:...}` resolved (what the user's copy differs from).
  const entry = value ?? (agent === 'antigravity' ? null : server);
  const local = server.command;
  const written = entry ?? { command: local[0], args: local.slice(1) };
  const legacy = agent === 'antigravity' ? (server.legacy ?? []).map((c) => ({ command: c[0], args: c.slice(1) })) : server.legacy;
  const kv = agent === 'opencode-v2' ? { mcp: { servers: { playwright: written } } } : { mcpServers: { playwright: written } };
  fs.writeFileSync(file, `${JSON.stringify(kv, null, 2)}\n`);
  const s = readState(home);
  s.options.tools.push('playwright');
  // Exactly the 2.6.0 record: no `tool` on the entry or the edit.
  s.files.push({ path: file, kind: 'json', agent: agent === 'vscode' ? 'vscode-copilot' : agent, applied: [{ path: agent === 'opencode-v2' ? ['mcp', 'servers', 'playwright'] : ['mcpServers', 'playwright'], value: written, mode: 'setIfAbsent', ...(legacy ? { legacy } : {}), ...(tool && { tool }) }] });
  writeState(home, s);
}

test('#777 an untagged 2.6.0 Playwright MCP entry is migrated for each terminal agent', async () => {
  // 2.6.0 wrote the edit with no `tool` tag (remove-edits.mjs mcpEditOwner reads the path): the migration finds it by path, as
  // --remove-tools does (#840). Read through the migration itself: an OpenCode session blocks the engine's own --update here.
  const { revertToolEdits } = await import('../scripts/lib/fsops.mjs');
  const { mcpEditOwner } = await import('../scripts/lib/remove-edits.mjs');
  for (const [agent, file, parent] of [['opencode-v2', '.config/opencode/opencode.jsonc', ['mcp', 'servers']], ['antigravity', '.gemini/config/mcp_config.json', ['mcpServers']]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, agent);
      seedLegacyJson(home, agent);
      const fp = path.join(home, file);
      assert.equal(parent.reduce((o, k) => o?.[k], open(fp))?.playwright !== undefined, true, `${agent}: the seed carries the entry`);
      // The untagged record is found, and its value is still lean's.
      assert.ok(!readState(home).files.filter((f) => f.path === fp).flatMap((f) => f.applied).find((a) => a.path.includes('playwright'))?.tool, `${agent}: the seed is untagged`);
      const r = migratePlaywrightMcp({ files: readState(home).files, read: (f) => fs.readFileSync(f, 'utf8'), dryRun: true, revert: (files, f) => revertToolEdits(files, f, ['playwright-mcp'], { toolOf: mcpEditOwner, dryRun: true }) });
      assert.deepEqual(r.gone, [fp], `${agent}: lean's 2.6.0 entry is taken out`);
      assert.ok(!JSON.stringify(r.files.filter((f) => f.path === fp)).includes('playwright'), `${agent}: its state record goes too`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777/#876 --update leaves the Playwright MCP entry of VS Code chat and Cursor alone while they are not selected', () => {
  for (const [agent, file] of [['vscode', '.copilot/mcp-config.json'], ['cursor', '.cursor/mcp.json']]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, 'opencode-v2');
      seedLegacyJson(home, agent);
      const r = run(home, ['--update', '--agents', 'opencode-v2', '--tools', 'playwright'], DRY);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.deepEqual(open(path.join(home, file)).mcpServers.playwright, OLD.playwright, `${agent}: the MCP client keeps its server`);
      assert.ok(JSON.stringify(readState(home).files).includes('"playwright"'), `${agent}: and its record`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777 --update keeps a `playwright` server the user changed in Claude Code, and plans no `claude mcp` call to plan it', () => {
  // lean's 2.6.0 copy: the pinned `@playwright/mcp` command `claude mcp get` prints. The env may run these tests inside an
  // OpenCode session, whose --update stops before anything runs: the plan is read from a dry run (--no-exec, nothing executed)
  // and the kept server is read from the adapter, which owns the `onlyIfOutput` the engine honours at run time.
  const pin = MCP_PIN;
  const output = (command) => ['playwright:', '  Scope: User', '  Command: npx', `  Args: -y ${command}`, '  Type: stdio'].join('\n');
  for (const [label, command] of [['unchanged', pin], ['changed', 'my-own-playwright']]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, 'claude');
      const s = readState(home);
      s.options.tools.push('playwright');
      s.commands.push({ tool: 'playwright', desc: 'playwright MCP server (user scope)', undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']], ok: true });
      writeState(home, s);
      stubBin(home, { get: output(command) });
      const plan = run(home, ['--update', '--agents', 'claude', '--tools', 'playwright'], DRY);
      assert.equal(plan.status, 0, plan.stdout + plan.stderr);
      assert.deepEqual(lines(home, 'claude.log').filter((l) => l.includes('|mcp ')), [], 'a dry run asks nothing of Claude Code');
      assert.match(plan.stdout, /playwright MCP server \(user scope\)/, plan.stdout);
      const before = [];
      const planned = claudeAdapter({ home, core: loadCore(ROOT), profile: null, opts: { ...options, agents: ['claude'], tools: ['playwright'], home, prior: s.commands, exec: true, dryRun: false, before }, rules: '', adhdCommand: null, rulesPath: '' });
      const step = [...before, ...planned.commands].find((c) => c.desc === 'playwright MCP server (user scope)');
      assert.ok(step, 'the adapter plans the migration');
      // The step removes the server only while `claude mcp get` prints lean's command; the user's customized one is kept.
      assert.equal(step.onlyIfOutput.test(output(command)), label === 'unchanged', `${label}: only lean's own server is removed`);
      assert.deepEqual(step.undo, [], 'no undo: --uninstall leaves the server alone');
      if (label === 'changed') assert.match(step.kept ?? '', /^Kept your existing Playwright MCP server in Claude Code/, 'the user\'s server is kept and reported');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777 the Claude Code migration step is planned with no undo, so --uninstall leaves the server alone', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    const s = readState(home);
    s.options.tools.push('playwright');
    s.commands.push({ tool: 'playwright', desc: `playwright MCP server (user scope)`, undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']], ok: true });
    writeState(home, s);
    stubBin(home, { get: `  Args: -y ${MCP_PIN}` });
    // --dry-run prints the plan without running a command: the migration step is listed and asks nothing of Claude Code.
    const r = run(home, ['--update', '--agents', 'claude', '--tools', 'playwright'], DRY);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(lines(home, 'claude.log').filter((l) => l.includes('|mcp ')), [], 'a dry run runs no `claude mcp` command');
    assert.match(r.stdout, /playwright MCP server \(user scope\)/, r.stdout);
    // The adapter plans it with `undo: []`: --uninstall never removes a server it did not add, nor re-adds lean's.
    const before = [];
    const planned = claudeAdapter({ home, core: loadCore(ROOT), profile: null, opts: { ...options, agents: ['claude'], tools: ['playwright'], home, prior: s.commands, exec: false, before }, rules: '', adhdCommand: null, rulesPath: '' });
    const step = [...before, ...planned.commands].find((c) => c.desc === 'playwright MCP server (user scope)');
    assert.ok(step, `the adapter plans the migration\n${JSON.stringify([...before, ...planned.commands].map((c) => c.desc))}`);
    assert.deepEqual(step.undo, []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #923: either Playwright tool gives the terminal agents the CLI + skill, and neither writes an MCP server.
test('#777 the terminal agents get the CLI + skill for playwright and playwright-extension, and never an MCP server', () => {
  for (const agent of ['antigravity', 'claude']) {
    for (const tools of ['playwright', 'playwright-extension', 'playwright,playwright-extension']) {
      const home = sandbox();
      setHome(home);
      try {
        const r = run(home, ['--agents', 'opencode-v2', '--tools', 'rtk,context-mode']);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const r2 = run(home, ['--update', '--agents', agent, '--tools', tools], PLAN);
        assert.equal(r2.status, 0, r2.stdout + r2.stderr);
        const st = readState(home);
        // The plan text: --no-exec keeps a `wait` step (Antigravity has no config) as planned work, not a recorded command.
        // `--update` adds an agent: the run says so, and its skill is planned for it.
        const skill = r2.stdout.includes(`skill for ${SKILLS_AGENT[agent]}`);
        // Claude Code's server is a `claude mcp` step; Antigravity's is a file edit on disk, recorded in state.
        const mcp = r2.stdout.includes('MCP server (user scope)') || /\.gemini[\\/]config[\\/]mcp_config\.json/.test(r2.stdout) || (st.files ?? []).some((f) => f.kind === 'json' && (f.applied ?? []).some((a) => (a.path ?? []).includes('playwright') && !(a.path ?? []).includes('context-mode')));
        assert.equal(skill, true, `${agent} ${tools}: the skill comes with either tool\n${r2.stdout}`);
        assert.equal(mcp, false, `${agent} ${tools}: no MCP entry\n${r2.stdout}`);
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    }
  }
});

test('#777/#876 --doctor asks no agent for an MCP server on playwright alone, and reads the CLI + skill for VS Code too', () => {
  const row = (opts, item) => { const rows = []; doctor({ home: opts.home, state: opts.state, exec: true, collect: rows, run: (argv) => (argv[0] === CLI ? { ok: true, out: `${PINS[CLI].version}\n` } : argv[0] === 'npm' ? { ok: true, out: '{}' } : { ok: true, out: '' }) }); return rows.find((x) => x.item === item); };
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude,opencode-v2,antigravity');
    run(home, ['--agents', 'claude,opencode-v2,antigravity', '--tools', 'playwright']);
    const st = readState(home);
    for (const item of ['claude mcp playwright', 'agy mcp playwright', 'opencode mcp playwright']) assert.equal(row({ home, state: st }, item), undefined, `${item}: no MCP row without playwright-mcp`);
    assert.equal(row({ home, state: st }, `${CLI} on PATH`)?.status, 'ok', 'the CLI is read for the terminal agents');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
  const vs = sandbox();
  setHome(vs);
  try {
    run(vs, ['--agents', 'vscode-copilot', '--tools', 'playwright']);
    const st = readState(vs);
    // #876: VS Code Copilot gets the CLI + skill like the terminal agents, so --doctor reads both.
    assert.equal(row({ home: vs, state: st }, `${CLI} on PATH`)?.status, 'ok', 'the CLI is read for a VS Code-only install');
    assert.ok(row({ home: vs, state: st }, `${CLI} skill (vscode-copilot)`), 'and its skill');
    assert.equal(st.options.agents.includes('vscode-copilot'), true);
  } finally { fs.rmSync(vs, { recursive: true, force: true }); }
});

test('#777 a lean-installed CLI is upgraded when the pin moves, a copy from PATH is left alone', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    stubBin(home);
    // `playwright-cli` is on PATH (a stub install wrote it) and lean's record says lean installed it: a moved pin upgrades it.
    seedPlaywright(home, 'claude');
    const s = readState(home);
    // The pin lean installed earlier: behind the pin in core/pins.json.
    s.pins = { 'playwright-cli': '0.0.1' };
    writeState(home, { ...s, commands: (s.commands ?? []).map((c) => (c.tool === 'playwright' ? { ...c, ok: true } : c)) });
    const r = run(home, ['--update', '--agents', 'claude', '--tools', 'playwright,rtk,context-mode'], { ...UPDATE, exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`\\$ npm install -g @playwright/cli@${PINS[CLI].version.replace(/\./g, '\\.')}`), `npm installs the pin again\n${r.stdout}`);
    assert.ok(lines(home, 'npm.log').some((l) => /\|install -g @playwright\/cli@/.test(l)), `and the run starts it\n${lines(home, 'npm.log')}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 --remove-tools playwright never uninstalls a CLI that was already on PATH', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude', { exec: true });
    // The record a run makes when `playwright-cli` was already on PATH: no undo, the user's copy.
    const s = readState(home);
    s.options.tools.push('playwright');
    s.commands.push({ ...cliCommands(['claude'], { present: true })[0], ok: true });
    writeState(home, s);
    const r = run(home, ['--remove-tools', 'playwright'], { real: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(lines(home, 'npm.log').filter((l) => l.includes('@playwright/')), [], `no npm command runs for a copy lean did not install\n${r.stdout}`);
    assert.ok(!/uninstall -g/.test(r.stdout), 'no uninstall is planned');
    assert.ok(!(readState(home).commands ?? []).some((c) => c.installed), 'and the record goes with the tool');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 --remove-tools playwright takes a VS Code/Cursor MCP entry it owns and leaves one from playwright-mcp', () => {
  for (const [agent, file, own] of [['vscode-copilot', '.copilot/mcp-config.json', true], ['cursor', '.cursor/mcp.json', true], ['vscode-copilot', '.copilot/mcp-config.json', false]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, agent, { exec: true });
      // A client installed with `playwright` (its entry is the playwright-mcp tool's) and one with `playwright-mcp` directly.
      const s = readState(home);
      s.options.tools = ['rtk', 'context-mode', own ? 'playwright' : 'playwright-mcp'];
      const entry = OLD.playwright;
      // Cursor reads `mcpServers.<id>`; VS Code reads `servers.<id>` (remove-edits.mjs MCP_PARENTS).
      const parent = agent === 'cursor' ? 'mcpServers' : 'servers';
      // The record `plan()` saves for a new key: no `previous`, so the revert drops the key rather than restore a value.
      const edits = [{ path: [parent, 'playwright'], value: agent === 'cursor' ? { command: entry.command[0], args: entry.command.slice(1) } : entry, mode: 'setIfAbsent', previous: undefined, createdParents: [] }];
      fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
      // A config that already held another server: lean edited a file it did not create, so `created: false` and the hash of
      // the stage before the edit.
      const seed = JSON.stringify({ [parent]: { server: { command: ['other'] } } }, null, 2);
      fs.writeFileSync(path.join(home, file), seed);
      s.files.push({ path: path.join(home, file), kind: 'json', created: false, backup: null, dirs: [], hash: sha(seed), ...(own ? {} : { tool: 'playwright-mcp' }), applied: edits });
      fs.writeFileSync(path.join(home, file), JSON.stringify({ [parent]: { server: { command: ['other'] }, playwright: edits[0].value } }, null, 2));
      writeState(home, s);
      const r = run(home, ['--remove-tools', 'playwright'], { real: true });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const left = open(path.join(home, file))?.[parent]?.playwright;
      if (own) assert.equal(left, undefined, `${agent}: the entry goes with the tool\n${r.stdout}`);
      else assert.ok(left, `${agent}: a playwright-mcp entry stays\n${r.stdout}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777 the installed rules name playwright-cli and its skill, and no Playwright MCP tools (#923)', async () => {
  const { renderRules } = await import('../scripts/lib/render.mjs');
  for (const lang of ['en', 'es']) {
    const line = (tools, agents = ['opencode-v2']) => renderRules(ROOT, { lang, tools, agents }).split('\n').find((l) => /^- .*playwright/i.test(l)) ?? '';
    assert.match(line(['playwright']), /`playwright-cli`/);
    // #923: a saved `playwright-mcp` renders no rule of its own any more.
    assert.equal(line(['playwright-mcp']), '');
    assert.match(line(['playwright']), new RegExp(`skill.*${CLI}|${CLI}.*skill`));
    // The rule says the CLI is the tool and the `playwright` MCP server is not (en: "not the ...", es: "no el servidor MCP").
    assert.match(line(['playwright']), /not the `?playwright`? MCP|no el servidor MCP `playwright`/);
    assert.doesNotMatch(line(['playwright']), /playwright-mcp/);
  }
});

// #777 finding 4d: a macOS worker's TMPDIR is long, and the Playwright socket path must stay under 103 bytes.
test('#777 the real Playwright check keeps its socket folder short and its npm prefix inside its HOME', () => {
  const script = fs.readFileSync(path.join(ROOT, 'tests', 'real-playwright-cli.sh'), 'utf8');
  assert.match(script, /PWTEST_SOCKETS_DIR=/, 'the script names PWTEST_SOCKETS_DIR');
  assert.ok(script.split('\n').some((l) => /^export\s+PWTEST_SOCKETS_DIR=["']?\/tmp\/pw/.test(l)), 'under a short /tmp folder');
  assert.match(script, /export PATH="\$NPM_CONFIG_PREFIX\/bin:\$PATH"/, 'npm installs into the throwaway prefix and that prefix is on PATH');
  assert.match(script, /^NPM_CONFIG_PREFIX="\$tmp\/npm-prefix"/m, 'the prefix lives in the temp folder the trap removes, not the user npm prefix');
  assert.match(script, /^export NPM_CONFIG_PREFIX npm_config_cache$/m, 'exported for npm');
  assert.match(script, /trap .*EXIT/, 'and everything is removed on exit');
  // #777 round 3: the first HOME is made under the trapped folder (TMPDIR is $tmp before `mktemp -d`), so it is not leaked.
  assert.ok(script.indexOf('export TMPDIR="$tmp"') > 0 && script.indexOf('export TMPDIR="$tmp"') < script.indexOf('HOME="$(mktemp -d)"'), 'HOME is created inside $tmp');
  assert.match(script, /playwright-cli --version/, 'the CLI itself is run');
  // The CLI-gone checks run after `playwright-cli --version`, so bash's hashed path must be dropped first or they always fail.
  for (const m of script.matchAll(/^! command -v playwright-cli/gm)) assert.match(script.slice(0, m.index).trimEnd().split('\n').at(-1), /^hash -r\b/, 'hash -r right before each CLI-gone check');
  assert.equal([...script.matchAll(/^! command -v playwright-cli/gm)].length, 2, 'both CLI-gone checks are there');
});

test('#777 the dependency pins keep one SHA for the pinned tag, and the skill is added at that SHA', async () => {
  const { skillSource } = await import('../scripts/lib/pins.mjs');
  assert.match(PINS[CLI].sha ?? '', /^[0-9a-f]{40}$/, 'playwright-cli carries the commit its tag points at');
  assert.equal(skillSource(CLI), `microsoft/playwright-cli#${PINS[CLI].sha}`);
  assert.ok(!/playwright/.test(skillSource(CLI).split('#')[1]), 'not a tag: the tag can move');
});

// ---- Round 3 (#862) ------------------------------------------------------------------------------------------------------

// What `claude mcp get playwright` prints for a server whose launch command is `command`.
const getOutput = (command) => ['playwright:', '  Scope: User', '  Command: npx', `  Args: -y ${command}`, '  Type: stdio'].join('\n');
const claudeLines = (home, needle) => lines(home, 'claude.log').filter((l) => l.includes(needle));

// #923: a 2.8 `playwright-mcp` record; only lean's exact launch counts as lean's. Another pin or an extra flag is the user's, and
// neither --update (the retired-tool undo) nor --uninstall runs `claude mcp remove` for it. The record's real undo argv is kept
// (stub: false) so the guard in lean.mjs keepsUserPw is what decides.
test('#923 a Claude Code playwright server the user re-pinned is kept by --update and --uninstall; lean\'s exact launch goes', () => {
  const cases = [['lean 2.8 launch', `${MCP_PIN} --headless`, 1], ['user re-pinned', '@playwright/mcp@0.0.90 --headless --isolated', 0], ['user flag', `${MCP_PIN} --headless --isolated`, 0]];
  for (const command of ['--update', '--uninstall']) {
    for (const [label, launch, removed] of cases) {
      const home = sandbox();
      setHome(home);
      try {
        base(home, 'claude');
        const s = readState(home);
        s.options.tools.push('playwright-mcp');
        s.commands.push({ tool: 'playwright-mcp', desc: 'playwright MCP server (user scope)', undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']], ok: true });
        writeState(home, s);
        const args = command === '--update' ? ['--update', '--agents', 'claude', '--tools', 'rtk,context-mode'] : ['--uninstall'];
        const r = run(home, args, { stub: false, exec: true, env: { OPENCODE: '0', CLAUDE_MCP_GET: getOutput(launch) } });
        assert.equal(claudeLines(home, '|mcp remove --scope user playwright').length, removed, `${command} ${label}\n${claudeLines(home, '|mcp ')}\n${r.stdout}${r.stderr}`);
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    }
  }
});

test('#777 --update (really run) never removes a Claude Code `playwright` server the user customized, and removes lean\'s own', () => {
  for (const [label, command, removed] of [['unchanged', MCP_PIN, 1], ['customized', 'my-own-playwright', 0]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, 'claude');
      const s = readState(home);
      s.options.tools.push('playwright');
      // The record lean 2.6.0 saved for the server it added with `claude mcp add`.
      s.commands.push({ tool: 'playwright', desc: 'playwright MCP server (user scope)', undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']], ok: true });
      writeState(home, s);
      const r = run(home, ['--update', '--agents', 'claude', '--tools', 'playwright,rtk,context-mode'], { exec: true, env: { OPENCODE: '0', CLAUDE_MCP_GET: getOutput(command) } });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(claudeLines(home, '|mcp get playwright').length > 0, `${label}: the run asked Claude Code which server it has\n${r.stdout}`);
      assert.equal(claudeLines(home, '|mcp remove').length, removed, `${label}: \`claude mcp remove\` runs only for lean's own server\n${claudeLines(home, '|mcp ')}\n${r.stdout}`);
      if (!removed) {
        assert.match(r.stdout, /Kept your existing Playwright MCP server in Claude Code/, 'and the kept server is reported');
        assert.doesNotMatch(r.stdout, /\] playwright MCP server \(user scope\)/, `the removal is not a step of the run\n${r.stdout}`);
      }
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777 a Claude Code dry run asks `claude mcp get` nothing, even with no earlier record', () => {
  const home = sandbox();
  setHome(home);
  try {
    const r = run(home, ['--agents', 'claude', '--tools', 'playwright', '--dry-run'], { exec: true, env: { OPENCODE: '0', CLAUDE_MCP_GET: getOutput('my-own-playwright') } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(claudeLines(home, '|mcp '), [], `a dry run runs no \`claude mcp\` command\n${r.stdout}`);
    assert.doesNotMatch(r.stdout, /Kept your existing Playwright MCP server/, 'and reports nothing it did not check');
    // The same run without --dry-run does look, and reports the user's server (the control: this test can fail).
    const real = run(home, ['--agents', 'claude', '--tools', 'playwright'], { exec: true, env: { OPENCODE: '0', CLAUDE_MCP_GET: getOutput('my-own-playwright') } });
    assert.equal(real.status, 0, real.stdout + real.stderr);
    assert.ok(claudeLines(home, '|mcp get playwright').length > 0, 'a real run asks which server Claude Code has');
    assert.match(real.stdout, /Kept your existing Playwright MCP server in Claude Code/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// A VS Code chat MCP file as lean wrote it: `entries` are the servers it holds (tagged or not, as 2.6.0 left them), `changed` the
// ones the user has rewritten since. Returns the file and the state with its record.
function seedVsCodeMcp(home, s, entries, changed = []) {
  const file = path.join(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const seed = JSON.stringify({ servers: { server: { command: ['other'] } } }, null, 2);
  const applied = entries.map((name) => ({ path: ['servers', name], value: OLD[name] ?? leanServers()[name], mode: 'setIfAbsent', previous: undefined, createdParents: [] }));
  s.files.push({ path: file, kind: 'json', created: false, backup: null, dirs: [], hash: sha(seed), applied });
  fs.writeFileSync(file, JSON.stringify({ servers: { server: { command: ['other'] }, ...Object.fromEntries(entries.map((n) => [n, changed.includes(n) ? { command: ['mine'] } : OLD[n] ?? leanServers()[n]])) } }, null, 2));
  return file;
}
const seedBothPlaywright = (home) => {
  const s = readState(home);
  s.options.tools = ['rtk', 'context-mode', 'playwright', 'playwright-mcp'];
  s.pins = { [CLI]: PINS[CLI].version };
  s.commands.push({ ...cliCommands(['claude'])[0], ok: true }, { ...skillCommand({ agent: 'claude', home }), ok: true });
  return s;
};

test('#777 with playwright and playwright-mcp both installed, --remove-tools playwright leaves the MCP entry and the tool playwright-mcp', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'vscode-copilot', { exec: true });
    const s = seedBothPlaywright(home);
    const file = seedVsCodeMcp(home, s, ['playwright']);
    writeState(home, s);
    const r = run(home, ['--remove-tools', 'playwright'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /undo: install playwright-cli/, 'the CLI goes');
    assert.match(r.stdout, /undo: playwright-cli skill for claude-code/, 'and its skill');
    assert.ok(open(file).servers.playwright, `the playwright-mcp entry stays\n${r.stdout}`);
    const after = readState(home);
    assert.deepEqual(after.options.tools.filter((t) => t.startsWith('playwright')), ['playwright-mcp'], 'only playwright-mcp is still a saved tool');
    assert.ok(JSON.stringify(after.files).includes('"servers","playwright"'), 'and its record stays');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 with playwright and playwright-mcp both installed, --remove-tools playwright-mcp leaves the CLI and the skill', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'vscode-copilot', { exec: true });
    const s = seedBothPlaywright(home);
    const file = seedVsCodeMcp(home, s, ['playwright']);
    writeState(home, s);
    const r = run(home, ['--remove-tools', 'playwright-mcp'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /undo: install playwright-cli|undo: playwright-cli skill/, `the CLI and its skill are not undone\n${r.stdout}`);
    assert.equal(open(file).servers.playwright, undefined, `the MCP entry goes\n${r.stdout}`);
    const after = readState(home);
    assert.deepEqual(after.options.tools.filter((t) => t.startsWith('playwright')), ['playwright'], 'only playwright is still a saved tool');
    assert.ok(after.commands.some((c) => c.installed && c.tool === 'playwright'), 'its CLI record stays');
    assert.ok(after.commands.some((c) => c.desc === `${CLI} skill for claude-code`), 'and its skill record');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 an MCP edit the user changed keeps its own tool only: playwright-mcp still goes beside it', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'vscode-copilot', { exec: true });
    const s = readState(home);
    s.options.tools = ['rtk', 'context-mode', 'serena', 'playwright-mcp'];
    const file = seedVsCodeMcp(home, s, ['serena', 'playwright'], ['serena']);
    writeState(home, s);
    const r = run(home, ['--remove-tools', 'serena,playwright-mcp'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const servers = open(file).servers;
    assert.deepEqual(servers.serena, { command: ['mine'] }, 'the user\'s serena entry stays');
    assert.equal(servers.playwright, undefined, 'the unchanged playwright-mcp entry goes');
    const tools = readState(home).options.tools;
    assert.ok(!tools.includes('playwright-mcp'), `playwright-mcp is no longer a saved tool: one kept edit of serena must not block it\n${r.stdout}`);
    assert.ok(tools.includes('serena'), 'serena stays saved until its own edit is restored');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #923: no tool writes the OpenCode `playwright` server, so --doctor checks none (the --tools playwright-mcp doctor test went).

// Round 5 (#777, review-862-r4): each test below failed on 714cd2c.
test('#777 --remove-agents opencode-v2 keeps Claude Code\'s playwright-cli skill: OpenCode\'s undo names its own agent', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude,opencode-v2');
    seedPlaywright(home, 'claude,opencode-v2');
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    // stub: false keeps the undo the run saved; a dry run only prints it.
    const r = run(home, ['--remove-agents', 'opencode-v2', '--dry-run'], { stub: false });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /remove playwright-cli -a opencode -g -y/, r.stdout);
    assert.doesNotMatch(r.stdout, /remove playwright-cli -g -y/, 'no agent-less remove, which takes Claude Code\'s copy too');
    assert.doesNotMatch(r.stdout, /playwright-cli skill for claude-code/, 'Claude Code\'s skill is not undone');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 --uninstall never removes a playwright-cli skill the user installed for Claude Code, and keeps -a for every agent', () => {
  for (const [label, userCopy] of [['user copy', true], ['all lean', false]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, 'claude,opencode-v2');
      const mine = path.join(home, '.claude', 'skills', CLI, 'SKILL.md');
      if (userCopy) { fs.mkdirSync(path.dirname(mine), { recursive: true }); fs.writeFileSync(mine, 'user skill\n'); }
      seedPlaywright(home, 'claude,opencode-v2');
      const r0 = run(home, ['--tools', 'playwright,rtk,context-mode'], { exec: true });
      assert.equal(r0.status, 0, r0.stdout + r0.stderr);
      // Every other undo is a no-op; the skill undos run the npx stub, which logs them.
      const s = readState(home);
      for (const c of s.commands ?? []) if (c.undo?.length && !String(c.desc).startsWith(`${CLI} skill for `)) c.undo = [NOOP];
      writeState(home, s);
      fs.rmSync(path.join(home, 'npx.log'), { force: true });
      const r = run(home, ['--uninstall'], { exec: true, stub: false });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const removes = lines(home, 'npx.log').filter((l) => l.includes(`remove ${CLI}`));
      if (userCopy) assert.ok(removes.length > 0 && removes.some((l) => / -a opencode /.test(l)) && removes.every((l) => / -a /.test(l) && !/ -a claude-code /.test(l)), `${label}: only OpenCode's own copy is removed\n${removes.join('\n')}`);
      // #876: no agent-less remove (it reaches every agent's folder); the agents with their own folder go first, so OpenCode's
      // remove, last, takes the shared copy.
      else assert.ok(removes.some((l) => / -a claude-code /.test(l)) && removes.every((l) => / -a /.test(l)) && / -a opencode /.test(removes.at(-1)), `${label}: one remove per agent, OpenCode's last\n${removes.join('\n')}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#777 a Claude Code `playwright` server kept on --update leaves no undo for --uninstall', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    const s = readState(home);
    s.options.tools.push('playwright');
    s.commands.push({ tool: 'playwright', desc: 'playwright MCP server (user scope)', undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']], ok: true });
    writeState(home, s);
    // stub: false keeps the 2.6.0 record's real undo; --update runs no undo.
    const r = run(home, ['--update', '--agents', 'claude', '--tools', 'playwright,rtk,context-mode'], { exec: true, stub: false, env: { OPENCODE: '0', CLAUDE_MCP_GET: getOutput('my-own-playwright') } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Kept your existing Playwright MCP server in Claude Code/, r.stdout);
    assert.ok(!(readState(home).commands ?? []).some((c) => (c.undo ?? []).some((u) => u.includes('mcp') && u.includes('remove'))), 'no `claude mcp remove` undo is left in state.json');
    const u = run(home, ['--uninstall', '--dry-run'], { stub: false });
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.doesNotMatch(u.stdout, /undo: playwright MCP server \(user scope\)/, u.stdout);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 an OpenCode `playwright` entry the user changed, kept on --update, survives --uninstall', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home);
    const mine = { type: 'local', command: ['my-own-playwright'] };
    seedLegacy(home, mine);
    const r = run(home, ['--update', '--agents', 'opencode-v2', '--tools', 'playwright,rtk,context-mode'], UPDATE);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /kept your Playwright MCP entry/, r.stdout);
    const u = run(home, ['--uninstall'], { exec: true });
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.deepEqual(open(opencodeFile(home))?.mcp?.servers?.playwright, mine, 'the user\'s entry is still there');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#777 the CLI install record uninstalls from the npm prefix the install used', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    seedPlaywright(home, 'claude');
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const [cli] = cmds(home, (c) => c.desc === `install ${CLI} ${PINS[CLI].version}` && c.ok !== false);
    assert.deepEqual(cli?.undo, [['npm', 'uninstall', '-g', '--prefix', path.join(home, '.npm-prefix'), '@playwright/cli']], JSON.stringify(cli));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #876: VS Code Copilot and Cursor get the CLI + skill too, into the ~/.agents/skills folder OpenCode also reads.
test('#876 a VS Code and Cursor install plans the CLI and their skill, and writes no Playwright MCP entry', () => {
  const home = sandbox();
  setHome(home);
  try {
    const r = run(home, ['--agents', 'vscode-copilot,cursor', '--tools', 'playwright', '--dry-run', '--json']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const plan = JSON.parse(r.stdout);
    const descs = plan.commands.map((c) => c.desc);
    // The CLI is a prerequisite, planned only for a run that executes (--no-exec here): read from what plans it.
    for (const agent of ['vscode-copilot', 'cursor']) assert.equal(cliCommands([agent])[0]?.desc, `install ${CLI} ${PINS[CLI].version}`, `${agent} gets the pinned CLI`);
    for (const id of ['github-copilot', 'cursor']) assert.ok(descs.includes(`${CLI} skill for ${id}`), `a skill step for ${id}`);
    assert.ok(!JSON.stringify(plan.files).includes('"playwright"'), `no file gets a playwright server\n${JSON.stringify(plan.files)}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#876 --remove-agents vscode-copilot keeps the ~/.agents/skills copy OpenCode still reads', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'opencode-v2,vscode-copilot');
    seedPlaywright(home, 'opencode-v2,vscode-copilot');
    const r0 = run(home, ['--agents', 'opencode-v2,vscode-copilot', '--tools', 'playwright,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    assert.ok(cmds(home, (c) => c.desc === `${CLI} skill for github-copilot`).length, `the VS Code skill was recorded\n${r0.stdout}`);
    const r = run(home, ['--remove-agents', 'vscode-copilot', '--dry-run'], { stub: false });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // The Skills CLI's `remove -a github-copilot -g` deletes the shared folder (skills 1.11.0, 2026-12-23): it must not run.
    assert.doesNotMatch(r.stdout, /remove playwright-cli -a github-copilot/, r.stdout);
    assert.match(r.stdout, /keep: playwright-cli skill for github-copilot/, r.stdout);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #863: `npm prefix -g` is asked only for an install lean runs, and its answer is the prefix the undo names.
test('#863 with no npm prefix in the env, the CLI undo names the prefix `npm prefix -g` reports', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    seedPlaywright(home, 'claude');
    const noPrefix = { env: { NPM_CONFIG_PREFIX: undefined, npm_config_prefix: undefined } };
    const r0 = run(home, ['--tools', 'playwright,rtk,context-mode'], { exec: true, ...noPrefix });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    assert.ok(lines(home, 'npm.log').some((l) => /\|prefix -g\|/.test(l)), `npm prefix -g was asked\n${lines(home, 'npm.log').join('\n')}`);
    const [cli] = cmds(home, (c) => c.desc === `install ${CLI} ${PINS[CLI].version}` && c.ok !== false);
    assert.deepEqual(cli?.undo, [['npm', 'uninstall', '-g', '--prefix', path.join(home, '.npm-probed'), '@playwright/cli']], JSON.stringify(cli));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#863 a CLI already on PATH is kept with no npm prefix -g call', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    // The user's own copy on PATH, and no lean record for it: lean leaves it and asks npm nothing about where it lives.
    const bin = path.join(home, '.stub-bin');
    const r = run(home, ['--agents', 'claude', '--tools', 'playwright,rtk,context-mode'], { exec: true, env: { NPM_CONFIG_PREFIX: undefined, npm_config_prefix: undefined } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    fs.writeFileSync(path.join(bin, CLI), '#!/bin/sh\necho 0.1.26\n', { mode: 0o755 });
    fs.rmSync(path.join(home, 'npm.log'), { force: true });
    const r2 = run(home, ['--agents', 'claude', '--tools', 'playwright,rtk,context-mode'], { exec: true, env: { NPM_CONFIG_PREFIX: undefined, npm_config_prefix: undefined } });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.ok(!lines(home, 'npm.log').some((l) => /\|prefix -g\|/.test(l)), `no npm prefix -g\n${lines(home, 'npm.log').join('\n')}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#863 --uninstall runs a CLI undo recorded without --prefix as it was saved', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    const s = readState(home);
    for (const c of s.commands ?? []) if (c.undo?.length) c.undo = [NOOP];
    // The 2.7.0 shape: no --prefix in the undo.
    s.commands.push({ desc: `install ${CLI} ${PINS[CLI].version}`, ok: true, tool: 'playwright', installed: true, source: '@playwright/cli', undo: [['npm', 'uninstall', '-g', '@playwright/cli']] });
    s.options.tools = [...s.options.tools, 'playwright'];
    writeState(home, s);
    const r = run(home, ['--uninstall'], { exec: true, stub: false });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(lines(home, 'npm.log').some((l) => /\|uninstall -g @playwright\/cli\|/.test(l)), `the saved undo ran\n${lines(home, 'npm.log').join('\n')}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#863 --uninstall keeps -a, with or without a playwright-cli copy of the user in another agent\'s skill folder (#876)', () => {
  for (const [label, userCopy] of [['user copy in ~/.cursor/skills', true], ['all lean', false]]) {
    const home = sandbox();
    setHome(home);
    try {
      base(home, 'claude,opencode-v2');
      const theirs = path.join(home, '.cursor', 'skills', CLI, 'SKILL.md');
      if (userCopy) { fs.mkdirSync(path.dirname(theirs), { recursive: true }); fs.writeFileSync(theirs, 'user skill\n'); }
      seedPlaywright(home, 'claude,opencode-v2');
      const r0 = run(home, ['--agents', 'claude,opencode-v2', '--tools', 'playwright,rtk,context-mode'], { exec: true });
      assert.equal(r0.status, 0, r0.stdout + r0.stderr);
      const s = readState(home);
      for (const c of s.commands ?? []) if (c.undo?.length && !String(c.desc).startsWith(`${CLI} skill for `)) c.undo = [NOOP];
      writeState(home, s);
      fs.rmSync(path.join(home, 'npx.log'), { force: true });
      const r = run(home, ['--uninstall'], { exec: true, stub: false });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const removes = lines(home, 'npx.log').filter((l) => l.includes(`remove ${CLI}`));
      assert.ok(removes.length > 0 && removes.every((l) => / -a /.test(l)), `${label}: every remove names its agent\n${removes.join('\n')}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

test('#863 a failed skill undo in --remove-tools keeps the per-agent record it saved', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude,opencode-v2');
    seedPlaywright(home, 'claude,opencode-v2');
    const r0 = run(home, ['--agents', 'claude,opencode-v2', '--tools', 'playwright,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const s = readState(home);
    for (const c of s.commands ?? []) if (c.undo?.length && !String(c.desc).startsWith(`${CLI} skill for `)) c.undo = [NOOP];
    writeState(home, s);
    fs.writeFileSync(path.join(home, 'npx-fail'), '');
    const r = run(home, ['--remove-tools', 'playwright'], { exec: true, stub: false });
    assert.notEqual(r.status, 0, 'the failed undo is reported');
    for (const id of ['claude-code', 'opencode']) {
      const [rec] = cmds(home, (c) => c.desc === `${CLI} skill for ${id}`);
      assert.ok(rec, `${id}: the record stays for the next try`);
      assert.ok(rec.undo.every((argv) => argv.includes('-a') && argv.includes(id)), `${id}: with its own -a\n${JSON.stringify(rec.undo)}`);
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
