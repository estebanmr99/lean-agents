// #843: `playwright-extension` gives Claude Code and Antigravity (#923: and OpenCode 2) the same pinned Playwright CLI + skill as
// `playwright` (the CLI attaches to the signed-in Chrome), writes no MCP entry, and each tool removes only the records it owns.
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
import { cliCommands, cliTool } from '../scripts/lib/playwright-cli.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const CLI = 'playwright-cli';

const savedEnv = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
const setHome = (home) => { process.env.HOME = home; process.env.XDG_CONFIG_HOME = path.join(home, '.config'); };
test.after(() => Object.assign(process.env, savedEnv));
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const writeState = (home, s) => fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
const opencodeFile = (home) => path.join(home, '.config', 'opencode', 'opencode.jsonc');
const open = (f) => (fs.existsSync(f) ? parse(fs.readFileSync(f, 'utf8'), [], { allowTrailingComma: true }) : null);

const NOOP = [process.execPath, '-e', '0'];
const record = { version: '2.6.0', installedAt: new Date().toISOString(), files: [], commands: [], pins: {} };
const options = { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard', lang: 'en', profile: 'none', terminals: [], network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' } };
const stubState = (home) => {
  const s = fs.existsSync(stateFile(home)) ? readState(home) : { ...record, options };
  for (const c of s.commands ?? []) if (c.undo?.length) c.undo = [NOOP];
  fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true });
  writeState(home, s);
};
function stubBin(home, { get = '' } = {}) {
  const bin = path.join(home, '.stub-bin');
  fs.mkdirSync(bin, { recursive: true });
  const sh = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const cmd = (name, body) => fs.writeFileSync(path.join(bin, `${name}.cmd`), `@echo off\r\n${body}\r\n`);
  sh('npx', 'printf \'%s|%s\\n\' "$PWD" "$*" >> "$HOME/npx.log"');
  cmd('npx', 'echo %CD%^|%*>> "%HOME%\\npx.log"');
  sh('npm', 'printf \'%s|%s|%s\\n\' "$PWD" "$*" "$NPM_CONFIG_PREFIX" >> "$HOME/npm.log"\ncase " $* " in *" install "*) /bin/mkdir -p "$NPM_CONFIG_PREFIX/bin"; printf \'#!/bin/sh\\necho 0.0.0\\n\' > "$NPM_CONFIG_PREFIX/bin/playwright-cli"; /bin/chmod +x "$NPM_CONFIG_PREFIX/bin/playwright-cli";; esac');
  cmd('npm', 'echo %CD%^|%*^|%NPM_CONFIG_PREFIX%>> "%HOME%\\npm.log"');
  const agent = (name, extra = '') => { sh(name, `printf '%s|%s\\n' "$PWD" "$*" >> "$HOME/${name}.log"\n${extra}exit 0`); cmd(name, `echo %CD%^|%*>> "%HOME%\\${name}.log"\r\n${extra ? 'if exist "%HOME%\\claude-mcp-get.txt" type "%HOME%\\claude-mcp-get.txt"\r\n' : ''}exit /b 0`); };
  const answer = path.join(home, 'claude-mcp-get.txt');
  fs.writeFileSync(answer, get);
  for (const c of ['claude', 'opencode', 'agy', 'rtk', 'brew', 'git']) agent(c, c === 'claude' ? 'if [ "$1 $2" = "mcp get" ] && [ -s "$HOME/claude-mcp-get.txt" ]; then /bin/cat "$HOME/claude-mcp-get.txt"; fi\n' : '');
  return { bin, env: isolated(home, bin) };
}
const isolated = (home, bin) => hermeticEnv(tempRoot(), {
  PATH: bin,
  HOME: home, USERPROFILE: home,
  // The engine's npm global prefix, which its uninstall command carries; a temp prefix here would leak into the state.
  NPM_CONFIG_PREFIX: path.join(home, '.npm-prefix'), npm_config_prefix: path.join(home, '.npm-prefix'),
  LEAN_AGENTS_NODE: TOOL_NODE, LEAN_AGENTS_APP_VERSIONS: '{}', OPENCODE: '0',
});
const sandbox = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-843-'));
const run = (home, args, { stub = true, real = false, exec = real, env: extra = {}, args: flags = [] } = {}) => {
  setHome(home);
  if (stub) stubState(home);
  const stubs = stubBin(home, { get: extra.CLAUDE_MCP_GET ?? '' });
  const noExec = exec || flags.includes('--no-exec') ? [] : ['--no-exec'];
  const terminal = args.includes('--terminal') || flags.includes('--terminal') ? [] : ['--terminal', 'none'];
  const r = childProcess.spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', ...noExec, ...terminal, ...args, ...flags], { encoding: 'utf8', env: { ...stubs.env, ...extra, CLAUDE_MCP_GET: undefined }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (real) assert.ok(fs.existsSync(path.join(home, 'npx.log')) || fs.existsSync(path.join(home, 'npm.log')) || (fs.existsSync(path.join(home, 'claude.log'))), `the run started no stub command\n${r.stdout}${r.stderr}`);
  return r.error ? { status: 1, stdout: '', stderr: String(r.error) } : r;
};

const base = (home, agents = 'opencode-v2', { exec = false } = {}) => {
  const r = run(home, ['--agents', agents, '--tools', 'rtk,context-mode'], { exec });
  assert.equal(r.status, 0, r.stdout + r.stderr);
};

const cmds = (home, pred) => (readState(home).commands ?? []).filter(pred);
const lines = (home, name) => (fs.existsSync(path.join(home, name)) ? fs.readFileSync(path.join(home, name), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.replace(/"/g, '')) : []);

// A state that names a fresh machine's CLI (with the undo) and `playwright` + `playwright-extension`, so the next run keeps the
// install as planned instead of copying the real one.
const seedPlaywright = (home, agents) => {
  const [cli] = cliCommands(agents.split(','));
  const s = readState(home);
  s.pins = { [CLI]: PINS[CLI].version, ...s.pins };
  s.options = { ...s.options, tools: ['playwright', 'playwright-extension', 'rtk', 'context-mode'] };
  writeState(home, { ...s, commands: [...(s.commands ?? []), { ...cli, ok: false }] });
};

test('#843 claude + playwright-extension plans the pinned CLI + skill, no MCP entry, and the attach note', () => {
  const home = sandbox();
  setHome(home);
  try {
    const r = run(home, ['--agents', 'claude', '--tools', 'playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // The stub npm logs `cwd|args|prefix`: the CLI is installed at the pin, and its record names the tool that asked for it.
    assert.ok(lines(home, 'npm.log').some((l) => l.includes(`install -g @playwright/cli@${PINS[CLI].version}`)), `npm installs the pinned CLI\n${r.stdout}`);
    assert.equal(cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? ''))[0]?.tool, 'playwright-extension', 'the CLI record is tagged playwright-extension');
    assert.equal(cmds(home, (c) => c.desc === `playwright-cli skill for claude-code`)[0]?.tool, 'playwright-extension', 'the skill record is tagged playwright-extension');
    assert.match(r.stdout, /playwright-cli attach --extension=chrome/);
    assert.doesNotMatch(r.stdout, /mcp add .*playwright-extension/);
    const f = path.join(home, '.claude.json');
    assert.ok(!(open(f) ?? {}).mcpServers?.['playwright-extension'], 'no playwright-extension MCP server in .claude.json');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 antigravity + playwright-extension plans the pinned CLI + skill, no MCP entry, and the attach note', () => {
  const home = sandbox();
  setHome(home);
  try {
    const r = run(home, ['--agents', 'antigravity', '--tools', 'playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // The stub npm logs `cwd|args|prefix`: the CLI is installed at the pin, and its record names the tool that asked for it.
    assert.ok(lines(home, 'npm.log').some((l) => l.includes(`install -g @playwright/cli@${PINS[CLI].version}`)), `npm installs the pinned CLI\n${r.stdout}`);
    assert.equal(cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? ''))[0]?.tool, 'playwright-extension', 'the CLI record is tagged playwright-extension');
    assert.equal(cmds(home, (c) => c.desc === `playwright-cli skill for antigravity-cli`)[0]?.tool, 'playwright-extension', 'the skill record is tagged playwright-extension');
    assert.match(r.stdout, /playwright-cli attach --extension=chrome/);
    assert.doesNotMatch(r.stdout, /mcp add .*playwright-extension/);
    const f = path.join(home, '.gemini', 'config', 'mcp_config.json');
    assert.ok(!(open(f) ?? {}).mcpServers?.['playwright-extension'], 'no playwright-extension MCP server in mcp_config.json');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 with playwright selected too, --remove-tools playwright-extension keeps the CLI and the skill', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    seedPlaywright(home, 'claude');
    const r0 = run(home, ['--tools', 'playwright,playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r = run(home, ['--remove-tools', 'playwright-extension'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /undo: install playwright-cli/);
    assert.doesNotMatch(r.stdout, /undo: playwright-cli skill/);
    assert.ok(cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? '')).length > 0, 'the CLI record stays');
    assert.ok(cmds(home, (c) => c.desc === 'playwright-cli skill for claude-code').length > 0, 'the Claude Code skill record stays');
    assert.ok((readState(home).options.tools ?? []).includes('playwright'), 'playwright is still a saved tool');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 claude + both Playwright tools: --remove-tools playwright-extension drops it from the saved tools, then --remove-tools playwright removes the CLI and the skill', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    const r0 = run(home, ['--agents', 'claude', '--tools', 'playwright,playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r1 = run(home, ['--remove-tools', 'playwright-extension'], { exec: true });
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    assert.doesNotMatch(r1.stdout, /Nothing to remove/);
    const tools = readState(home).options.tools ?? [];
    assert.ok(!tools.includes('playwright-extension'), `playwright-extension leaves the saved tools\n${JSON.stringify(tools)}`);
    assert.ok(tools.includes('playwright'), 'playwright is still a saved tool');
    const cliKept = cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? ''));
    assert.ok(cliKept.length > 0, 'the CLI record stays');
    const skillKept = cmds(home, (c) => c.desc === 'playwright-cli skill for claude-code');
    assert.ok(skillKept.length > 0, 'the Claude Code skill record stays');
    const r2 = run(home, ['--remove-tools', 'playwright'], { exec: true });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.ok(!(readState(home).options.tools ?? []).includes('playwright'), 'playwright leaves the saved tools');
    assert.match(r2.stdout, /undo: install playwright-cli/);
    assert.equal(cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? '')).length, 0, 'the CLI record is gone');
    assert.equal(cmds(home, (c) => c.desc === 'playwright-cli skill for claude-code').length, 0, 'the Claude Code skill record is gone');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 claude + playwright-extension, --add-tools playwright, --remove-tools playwright drops it from the saved tools and keeps the CLI and the skill for playwright-extension', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    const r0 = run(home, ['--tools', 'playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r1 = run(home, ['--add-tools', 'playwright']);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    const r2 = run(home, ['--remove-tools', 'playwright'], { exec: true });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.doesNotMatch(r2.stdout, /Nothing to remove/);
    const tools = readState(home).options.tools ?? [];
    assert.ok(!tools.includes('playwright'), `playwright leaves the saved tools\n${JSON.stringify(tools)}`);
    assert.ok(tools.includes('playwright-extension'), 'playwright-extension is still a saved tool');
    const cliKept = cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? ''));
    assert.ok(cliKept.length > 0, 'the CLI record stays');
    const skillKept = cmds(home, (c) => c.desc === 'playwright-cli skill for claude-code');
    assert.ok(skillKept.length > 0, 'the Claude Code skill record stays');
    const r3 = run(home, ['--remove-tools', 'playwright-extension'], { exec: true });
    assert.equal(r3.status, 0, r3.stdout + r3.stderr);
    assert.ok(!(readState(home).options.tools ?? []).includes('playwright-extension'), 'playwright-extension leaves the saved tools');
    assert.equal(cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? '')).length, 0, 'the CLI record is gone');
    assert.equal(cmds(home, (c) => c.desc === 'playwright-cli skill for claude-code').length, 0, 'the Claude Code skill record is gone');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 a CLI record an earlier run tagged playwright-extension is kept and retagged when playwright-extension goes and playwright stays', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    seedPlaywright(home, 'claude');
    const r0 = run(home, ['--tools', 'playwright,playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    // An earlier --update skipped those steps and left the old tag on the records.
    const s = readState(home);
    for (const c of s.commands ?? []) if (/^install playwright-cli/.test(c.desc ?? '') || c.desc === 'playwright-cli skill for claude-code') c.tool = 'playwright-extension';
    writeState(home, s);
    const r = run(home, ['--remove-tools', 'playwright-extension'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /undo: install playwright-cli/);
    assert.doesNotMatch(r.stdout, /undo: playwright-cli skill for claude-code/);
    const kept = cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? '') || c.desc === 'playwright-cli skill for claude-code');
    assert.equal(kept.length, 2, `both records stay\n${JSON.stringify(kept)}`);
    assert.ok(kept.every((c) => c.tool === 'playwright'), `both records are retagged playwright\n${JSON.stringify(kept)}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 --remove-tools playwright while playwright-extension stays hands the CLI and the Claude Code skill over, and removing the extension then takes them', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    seedPlaywright(home, 'claude');
    const r0 = run(home, ['--tools', 'playwright,playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r = run(home, ['--remove-tools', 'playwright'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /undo: install playwright-cli/);
    assert.doesNotMatch(r.stdout, /undo: playwright-cli skill for claude-code/);
    const handed = readState(home).commands.filter((c) => c.source || c.desc === 'playwright-cli skill for claude-code');
    assert.ok(handed.length > 0 && handed.every((c) => c.tool === 'playwright-extension'), `the records pass to playwright-extension\n${JSON.stringify(handed)}`);
    const r2 = run(home, ['--remove-tools', 'playwright-extension'], { exec: true });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.match(r2.stdout, /undo: install playwright-cli/);
    assert.match(r2.stdout, /undo: playwright-cli skill for claude-code/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 playwright-extension alone: --remove-tools takes the CLI and skill it installed', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    const s = readState(home);
    s.pins = { [CLI]: PINS[CLI].version, ...s.pins };
    s.options = { ...s.options, tools: ['playwright-extension', 'rtk', 'context-mode'] };
    writeState(home, { ...s, commands: [...(s.commands ?? []), { ...cliCommands(['claude'], { tool: 'playwright-extension' })[0], ok: false }] });
    const r0 = run(home, ['--tools', 'playwright-extension,rtk,context-mode'], { exec: true });
    assert.equal(r0.status, 0, r0.stdout + r0.stderr);
    const r = run(home, ['--remove-tools', 'playwright-extension'], { exec: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /undo: install playwright-cli/);
    assert.match(r.stdout, /undo: playwright-cli skill for claude-code/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #923: OpenCode 2 is an EXT_AGENT now: the same CLI + skill, and no MCP entry. VS Code Copilot and Cursor get neither.
test('#923 opencode-v2 + playwright-extension plans the CLI + skill and writes no MCP entry', () => {
  const home = sandbox();
  setHome(home);
  try {
    assert.equal(cliTool(['playwright-extension'], ['opencode-v2']), 'playwright-extension');
    assert.equal(cliTool(['playwright-extension'], ['vscode-copilot', 'cursor']), null);
    const r = run(home, ['--agents', 'opencode-v2', '--tools', 'playwright-extension,rtk,context-mode'], { exec: true, env: { OPENCODE: '0' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(open(opencodeFile(home)).mcp?.servers?.['playwright-extension'], undefined, 'no MCP entry');
    assert.ok(lines(home, 'npm.log').some((l) => l.includes(`install -g @playwright/cli@${PINS[CLI].version}`)), `npm installs the pinned CLI\n${r.stdout}`);
    assert.equal(cmds(home, (c) => /^install playwright-cli/.test(c.desc ?? ''))[0]?.tool, 'playwright-extension', 'the CLI record is tagged playwright-extension');
    assert.equal(cmds(home, (c) => c.desc === `${CLI} skill for opencode`)[0]?.tool, 'playwright-extension', 'the skill record is tagged playwright-extension');
    assert.match(r.stdout, /playwright-cli attach --extension=chrome/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#843 --doctor checks the CLI and the skill for claude + playwright-extension', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    run(home, ['--agents', 'claude', '--tools', 'playwright-extension']);
    const rows = [];
    // #865: an isolated env, so the doctor's own lookups never read the host's PATH or HOME.
    doctor({
      home, state: readState(home), exec: true, collect: rows, env: isolated(home, path.join(home, '.stub-bin')),
      run: (argv) => (argv[0] === CLI ? { ok: true, out: `${PINS[CLI].version} (something)\n` } : { ok: false, out: '' }),
    });
    assert.ok(rows.some((r) => r.item === `${CLI} on PATH`), `a CLI row\n${JSON.stringify(rows.filter((r) => /playwright/.test(r.item)))}`);
    assert.ok(rows.some((r) => r.item === `${CLI} skill (claude)`), `a Claude Code skill row\n${JSON.stringify(rows.filter((r) => /playwright/.test(r.item)))}`);
    assert.ok(!rows.some((r) => /mcp playwright-extension/.test(r.item)), 'no playwright-extension MCP row for Claude Code');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #865: Antigravity gets the same CLI + skill for playwright-extension, so --doctor reads both and asks agy for no MCP server.
test('#865 --doctor checks the CLI and the skill for antigravity + playwright-extension, and no extension MCP row', () => {
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'antigravity');
    run(home, ['--agents', 'antigravity', '--tools', 'playwright-extension']);
    const rows = [];
    doctor({
      home, state: readState(home), exec: true, collect: rows, env: isolated(home, path.join(home, '.stub-bin')),
      run: (argv) => (argv[0] === CLI ? { ok: true, out: `${PINS[CLI].version}\n` } : argv[1] === 'mcp' ? { ok: true, out: 'serena\n' } : { ok: true, out: '' }),
    });
    const pw = JSON.stringify(rows.filter((r) => /playwright/.test(r.item)));
    assert.ok(rows.some((r) => r.item === `${CLI} on PATH`), `a CLI row\n${pw}`);
    assert.ok(rows.some((r) => r.item === `${CLI} skill (antigravity)`), `an Antigravity skill row\n${pw}`);
    assert.ok(!rows.some((r) => /mcp playwright/.test(r.item)), `no Playwright MCP row for Antigravity\n${pw}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// #865: with playwright-extension alone, a moved CLI pin is behind and reinstalls the CLI lean installed for it.
test('#865 --update reinstalls the CLI and the skill a playwright-extension-only install got, when the pin moved', async () => {
  const { behindPins, pinInUse } = await import('../scripts/lib/pins.mjs');
  const saved = { pins: { [CLI]: '0.0.1' }, options: { agents: ['claude'], tools: ['playwright-extension'] } };
  assert.equal(pinInUse(CLI, saved.options), true, 'the CLI pin is in use for playwright-extension on Claude Code');
  assert.deepEqual(behindPins(saved).map((b) => b.tool), [CLI]);
  // #923: OpenCode 2 gets the CLI for it too; VS Code Copilot and Cursor get nothing from it.
  assert.equal(pinInUse(CLI, { agents: ['opencode-v2'], tools: ['playwright-extension'] }), true);
  assert.equal(pinInUse(CLI, { agents: ['vscode-copilot', 'cursor'], tools: ['playwright-extension'] }), false);
  const home = sandbox();
  setHome(home);
  try {
    base(home, 'claude');
    stubBin(home);
    // A run that installed the CLI and the skill for playwright-extension, at an older pin.
    const [cli] = cliCommands(['claude'], { tool: 'playwright-extension' });
    const s = readState(home);
    s.pins = { ...s.pins, [CLI]: '0.0.1' };
    s.options.tools = ['rtk', 'context-mode', 'playwright-extension'];
    s.commands = [...(s.commands ?? []), { desc: cli.desc, ok: true, undo: [NOOP], tool: 'playwright-extension', installed: true, source: cli.source },
      { desc: `${CLI} skill for claude-code`, ok: true, undo: [NOOP], tool: 'playwright-extension', agent: 'claude' }];
    writeState(home, s);
    const r = run(home, ['--update', '--agents', 'claude', '--tools', 'playwright-extension,rtk,context-mode'], { exec: true, env: { OPENCODE: '0' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(lines(home, 'npm.log').some((l) => /\|install -g @playwright\/cli@/.test(l)), `npm installs the pinned CLI again\n${r.stdout}`);
    assert.ok(lines(home, 'npx.log').some((l) => /add microsoft\/playwright-cli#.* -a claude-code/.test(l)), `and the skill is added again\n${r.stdout}`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
