// #730: team MCP servers from custom.json reach every agent's own config, keep the user's sibling entries,
// survive --update and leave only their own entries on --uninstall. Temp HOME, no real binaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCore } from '../scripts/lib/render.mjs';
import { plan, apply } from '../scripts/lib/fsops.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { opencodeV2Adapter } from '../scripts/lib/adapters/opencode-v2.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';
import { vscodeCopilotAdapter, vscodeUserDir, copilotHarnessFile } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { mergeJsonActions } from '../scripts/lib/adapters/opencode-v2.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const j = path.join;
const SECRET = 'team-secret-token-value-987654321';

const tmp = (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-730b-')));
  // The CLI writes its summary page and log after exiting; retry a removal that races those writes (ENOTEMPTY).
  t.after(() => {
    for (let i = 0; i < 20; i++) {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
      if (!fs.existsSync(home)) return;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  });
  return home;
};

const custom = () => [{ name: 'team', command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }];
const base = (home, opts = {}) => ({ home, core: CORE, profile: null, rules: 'rules\n', rulesPath: j(home, 'rules.md'), opts: { tools: ['serena', 'playwright'], privacy: 'standard', network: { outbound: 'on' }, customMcp: custom(), ...opts } });
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// Where each agent keeps its MCP entries, the container key, and the entry it should write.
const FORMATS = [
  // Item 2: VS Code's Local harness expands `${env:VAR}` in args and env values.
  { agent: 'vscode-copilot', run: (h) => vscodeCopilotAdapter(base(h)), file: (h) => j(vscodeUserDir(h), 'mcp.json'), key: ['servers'], entry: { type: 'stdio', command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${env:TEAM_TOKEN}' } } },
  // Item 3: OpenCode 2 uses `{env:VAR}` in `environment` and in `command[]`.
  { agent: 'opencode-v2', run: (h) => opencodeV2Adapter(base(h)), file: (h) => j(h, '.config', 'opencode', 'opencode.jsonc'), key: ['mcp', 'servers'], entry: { type: 'local', command: ['team-mcp', '--stdio'], environment: { TEAM_TOKEN: '{env:TEAM_TOKEN}' } } },
  { agent: 'antigravity', run: (h) => antigravityAdapter(base(h)), file: (h) => j(h, '.gemini', 'config', 'mcp_config.json'), key: ['mcpServers'], entry: { command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } } },
];

const at = (value, key) => key.reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), value);
const keyed = (key, entry) => {
  const out = {};
  let o = out;
  for (const k of key.slice(0, -1)) o = o[k] = {};
  o[key.at(-1)] = { mine: entry };
  return out;
};

// Item 1: Claude Code does not read `mcpServers` from settings.json; user-scope servers go through the CLI into ~/.claude.json.
test('#730 claude: plans `claude mcp add-json` and its remove, never a settings.json mcpServers entry', () => {
  const home = tmp(test);
  const { actions, commands } = claudeAdapter(base(home));
  const cmd = commands.find((c) => c.desc === 'custom MCP team (user scope)');
  assert.ok(cmd, 'one command per custom server');
  const added = JSON.parse(cmd.run[0].at(-1));
  assert.deepEqual(added, { type: 'stdio', command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } });
  assert.deepEqual(cmd.run[0].slice(0, 5), ['claude', 'mcp', 'add-json', '--scope', 'user']);
  assert.equal(cmd.run[0][5], 'team');
  assert.deepEqual(cmd.undo, [['claude', 'mcp', 'remove', '--scope', 'user', 'team']]);
  assert.deepEqual(cmd.skipIfOutput, { cmd: ['claude', 'mcp', 'get', 'team'], ok: true });
  // A declared server comes from the file, not from --tools: no `tool` tag, so --remove-tools never offers it.
  assert.equal(cmd.tool, undefined, 'no tool tag: the server is removed by editing the file and --update');
  const settings = actions.find((a) => a.kind === 'json' && a.path === j(home, '.claude', 'settings.json'));
  assert.ok(settings);
  assert.deepEqual(settings.customMcp.map((s) => s.name), ['team'], 'the record keeps the declared names for --doctor');
  assert.equal(settings.edits.some((e) => e.path[0] === 'mcpServers'), false, 'no settings.json mcpServers');
});

for (const f of FORMATS) {
  test(`#730 ${f.agent}: writes the custom server in its own format and keeps sibling entries`, () => {
    const home = tmp(test);
    const { actions } = f.run(home);
    const action = actions.find((a) => a.kind === 'json' && a.path === f.file(home));
    assert.ok(action, `${f.agent} plans a json action for its MCP file`);
    const sibling = { command: 'other-mcp', args: ['x'] };
    fs.mkdirSync(path.dirname(f.file(home)), { recursive: true });
    fs.writeFileSync(f.file(home), JSON.stringify(keyed(f.key, sibling)));
    apply(plan(actions, [home]), j(home, '.lean-backups'), home);
    const file = readJson(f.file(home));
    assert.deepEqual(at(file, [...f.key, 'team']), f.entry, `${f.agent} custom entry shape`);
    assert.deepEqual(at(file, [...f.key, 'mine']), sibling, `${f.agent} keeps the user's own server`);
  });
}

test('#730 opencode-v2: an env ref inside an argument also becomes {env:VAR}', () => {
  const home = tmp(test);
  const s = [{ name: 'team', command: 'team-mcp', args: ['--token', '${TEAM_TOKEN}'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }];
  const { actions } = opencodeV2Adapter(base(home, { customMcp: s }));
  apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  const entry = readJson(j(home, '.config', 'opencode', 'opencode.jsonc')).mcp.servers.team;
  assert.deepEqual(entry.command, ['team-mcp', '--token', '{env:TEAM_TOKEN}']);
});

test('#730 vscode-copilot: the #782 Copilot harness file keeps ${VAR} where the profile mcp.json gets ${env:VAR}', () => {
  const home = tmp(test);
  const { actions } = vscodeCopilotAdapter(base(home));
  const harness = actions.find((a) => a.kind === 'json' && a.path === copilotHarnessFile(j(home, '.copilot')));
  assert.ok(harness, 'mcp-config.json planned');
  apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  assert.deepEqual(readJson(harness.path).mcpServers.team, { command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } });
  assert.doesNotMatch(fs.readFileSync(harness.path, 'utf8'), /\$\{env:/, 'harness syntax is ${VAR}');
  assert.deepEqual(readJson(j(vscodeUserDir(home), 'mcp.json')).servers.team.env, { TEAM_TOKEN: '${env:TEAM_TOKEN}' });
});

// The team commands only land in state.json when commands run (--no-exec saves none), so seed the record a real run makes.
const seedRecord = (h) => {
  const file = j(h, '.config', 'lean-agents', 'state.json');
  const state = fs.existsSync(file) ? readJson(file) : {};
  state.options = state.options ?? {};
  state.options.agents = [...new Set([...(state.options.agents ?? []), 'claude'])];
  state.commands = [...(state.commands ?? []), { desc: 'custom MCP team (user scope)', agent: 'claude', ok: true,
    undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'team']],
    run: [['claude', 'mcp', 'add-json', '--scope', 'user', 'team', '{"type":"stdio","command":"team-mcp","args":["--v1"],"env":{}}']] }];
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
};

const jsonPlan = (h, args) => {
  const r = lean(h, ['--yes', '--no-exec', '--json', ...(args.includes('--update') ? [] : ['--dry-run']), ...args]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

// Item 1: --update must move a lean-recorded Claude server to the new args; add-json alone is skipped once it answers.
// MEDIUM (#804 review): the remove runs as its own refresh step, so a server removed by hand does not skip the add.
test('#730 claude: --update replans a changed team server as a refresh (remove) step plus add-json', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), TEAM(['--v1']));
  seedRecord(h);
  writeJson(defaultFile(h), TEAM(['--v2']));
  // --update --json without --dry-run applies (and prints the applied report), so the plan needs --dry-run.
  const out = jsonPlan(h, ['--update', '--dry-run']);
  const cmd = out.commands.find((c) => c.desc === 'custom MCP team (user scope)');
  assert.ok(cmd, 'the team server is in the plan');
  assert.deepEqual(cmd.refresh, [['claude', 'mcp', 'remove', '--scope', 'user', 'team']], 'the old entry is removed as its own step');
  assert.equal(cmd.run.length, 1, 'the add is not chained after the remove');
  const added = JSON.parse(cmd.run[0].at(-1));
  assert.deepEqual(added.args, ['--v2'], 'added with the new args');
  assert.equal(cmd.run[0].slice(0, 5).join(' '), 'claude mcp add-json --scope user');
});

// MEDIUM (#804 review): with remove and add in one chain, `claude mcp remove` fails on a server the user deleted and the
// add never runs. A stub `claude` on PATH fails the remove and records the add-json it is given.
test('#730 claude: --update still adds the server when the refresh remove fails', () => {
  const h = tmp(test);
  // A bin folder at the temp root: on Windows the home path holds a short user name, which some shim quotes wrongly.
  const bin = j(path.dirname(h), `${path.basename(h)}-bin`);
  fs.mkdirSync(bin, { recursive: true });
  const log = j(h, 'claude-calls.log');
  const script = `#!/bin/sh\necho "$*" >> ${JSON.stringify(log)}\ncase "$1 $2" in\n  "mcp remove") echo "No MCP server found with name: $5" >&2; exit 1 ;;\nesac\nexit 0\n`;
  fs.writeFileSync(j(bin, 'claude'), script, { mode: 0o755 });
  // Windows resolves `claude` to claude.cmd: the same log and failing remove. The arg loop filters the JSON instead of
  // matching it, so the quoting of the add-json argument cannot decide the exit code.
  fs.writeFileSync(j(bin, 'claude.cmd'), ['@echo off', `echo %*>>${JSON.stringify(log).slice(1, -1)}`, '(echo %*)|findstr /c:"mcp remove" >nul && ( echo No MCP server found with name: team 1>&2 & exit /b 1 )', 'exit /b 0', ''].join('\r\n'));
  const env = { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: j(h, '.config'), PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const runLean = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
  writeJson(defaultFile(h), TEAM(['--v1']));
  const e0 = runLean(['--yes', '--no-exec', '--agents', 'claude', '--tools', 'serena']);
  assert.equal(e0.status, 0, e0.stderr);
  // An earlier --update recorded the team server as a command this package ran: that record is what plans the refresh.
  const state = j(h, '.config', 'lean-agents', 'state.json');
  const seeded = readJson(state);
  seeded.commands = [{ desc: 'custom MCP team (user scope)', agent: 'claude', ok: true, undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'team']],
    run: [['claude', 'mcp', 'add-json', '--scope', 'user', 'team', JSON.stringify({ type: 'stdio', command: 'team-mcp', args: ['--v1'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } })]] }];
  fs.writeFileSync(state, JSON.stringify(seeded, null, 2));
  writeJson(defaultFile(h), TEAM(['--v2']));
  const e1 = runLean(['--update', '--yes', '--no-exec']);
  assert.equal(e1.status, 0, e1.stderr);
  assert.equal(readJson(state).commands.find((c) => c.desc.startsWith('custom MCP'))?.ok, true, 'the refresh was recorded by this run');
  fs.rmSync(log, { force: true });
  const r = runLean(['--update', '--yes', '--json']);
  // cmd.exe writes `%*` with quotes around each argument; strip them so both shells compare the same text.
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).map((l) => l.replaceAll('"', '')) : [];
  assert.ok(calls.some((l) => l.startsWith('mcp remove --scope user team')), `the remove runs: ${calls.join(' | ')}\n${r.stdout}\n${r.stderr}`);
  assert.ok(calls.some((l) => l.startsWith('mcp add-json --scope user team')), `the add still runs after the failed remove: ${calls.join(' | ')}\n${r.stdout}\n${r.stderr}`);
  assert.match(calls.find((l) => l.startsWith('mcp add-json')), /--v2/, 'the new args are added');
  // Other steps (rtk, serena) can fail without their binaries; the team server's own step is what this test owns.
  const step = JSON.parse(r.stdout).commands.find((c) => c.desc === 'custom MCP team (user scope)');
  assert.equal(step?.ok, true, `a failed refresh remove is tolerated\n${r.stdout}\n${r.stderr}`);
});

// MEDIUM (#804 review): a declared server is not a tool. --remove-tools must reject it like any unknown name, and
// --remove-tools for a real tool must leave the server's record alone.
test('#730 --remove-tools custom-mcp is rejected like any unknown tool', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), TEAM());
  seedRecord(h);
  const state = j(h, '.config', 'lean-agents', 'state.json');
  const before = fs.readFileSync(state, 'utf8');
  const r = lean(h, ['--remove-tools', 'custom-mcp', '--yes', '--no-exec']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /unknown tools: custom-mcp/, 'named as unknown');
  assert.doesNotMatch(r.stdout, /Resume with/, 'nothing was planned');
  assert.equal(fs.readFileSync(state, 'utf8'), before, 'state.json is untouched, so the record stays for --uninstall');
});

// Item 10: the tag the first #804 build put on the Claude command is gone from plans.
test('#730 a team server command carries no tool tag', () => {
  const { commands } = claudeAdapter(base(tmp(test)));
  assert.equal(commands.find((c) => c.desc === 'custom MCP team (user scope)').tool, undefined, 'no tool tag on the team command');
});

// Item 2: a literal env value would land in the add-json argv, so only `${VAR}` references are accepted.
test('#730 a literal env value is rejected and never printed', () => {
  const h = tmp(test);
  const literal = 'literal-secret-value-abcdef123456';
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { TEAM_TOKEN: literal } }] });
  const r = lean(h, ['--yes', '--no-exec', '--agents', 'claude']);
  assert.notEqual(r.status, 0, 'the run stops');
  assert.match(r.stderr, /custom MCP .*TEAM_TOKEN/, 'the error names the server and the key');
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(literal), 'the value never reaches the output');
});

// Item 8: the --json plan is redacted like the human output. The team argv holds `${VAR}`, so the env's own value for that
// name must not appear either, in --json or in the plan text.
test('#730 --json and the plan never print the env value of a team variable', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), TEAM());
  const out = jsonPlan(h, ['--agents', 'claude', '--tools', 'serena']);
  const cmd = out.commands.find((c) => c.desc === 'custom MCP team (user scope)');
  assert.ok(cmd, 'the command is in the plan');
  assert.match(cmd.run[0].at(-1), /TEAM_TOKEN":"<redacted>"/, 'redacted, not the value from the environment');
  assert.doesNotMatch(JSON.stringify(out), noSecret(), 'no env value in the JSON plan');
  const text = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--tools', 'serena']);
  assert.equal(text.status, 0, text.stderr);
  assert.doesNotMatch(text.stdout + text.stderr, noSecret(), 'no env value in the plan text');
});

// Item 3: the key is the name the server reads, `${NAME}` is the variable in the user's shell; the two may differ.
test('#730 an env key may point at a differently named variable: ${env:NAME} in VS Code, {env:NAME} in OpenCode 2', () => {
  const s = [{ name: 'team', command: 'team-mcp', args: [], env: { TOKEN: '${CONFLUENCE_TOKEN}' } }];
  const vh = tmp(test);
  apply(plan(vscodeCopilotAdapter(base(vh, { customMcp: s })).actions, [vh]), j(vh, '.lean-backups'), vh);
  assert.deepEqual(readJson(j(vscodeUserDir(vh), 'mcp.json')).servers.team.env, { TOKEN: '${env:CONFLUENCE_TOKEN}' });
  const oh = tmp(test);
  apply(plan(opencodeV2Adapter(base(oh, { customMcp: s })).actions, [oh]), j(oh, '.lean-backups'), oh);
  assert.deepEqual(readJson(j(oh, '.config', 'opencode', 'opencode.jsonc')).mcp.servers.team.environment, { TOKEN: '{env:CONFLUENCE_TOKEN}' });
});

// Item 3: only `${NAME}` is a reference; Claude's `*=NAME` and a bare NAME are rejected (neither is in the spec).
test('#730 an env value that is not exactly ${NAME} is rejected', () => {
  for (const value of ['*=TOKEN', 'TOKEN', 'literal-secret-xyz']) {
    const h = tmp(test);
    writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { TOKEN: value } }] });
    const r = lean(h, ['--yes', '--no-exec', '--agents', 'claude']);
    assert.notEqual(r.status, 0, JSON.stringify(value));
    assert.match(r.stderr, /custom MCP .*env\.TOKEN/, `the error names the server and the key: ${value}`);
    assert.doesNotMatch(r.stdout + r.stderr, /\*=\$?\{|\*=/);
  }
});

// Item 11: the profile mcp.json expands `${env:VAR}` in args as well, not only in env values.
test('#730 vscode-copilot: an env ref inside an argument also becomes ${env:VAR} in the profile mcp.json', () => {
  const home = tmp(test);
  const s = [{ name: 'team', command: 'team-mcp', args: ['--token', '${TEAM_TOKEN}'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }];
  const { actions } = vscodeCopilotAdapter(base(home, { customMcp: s }));
  apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  assert.deepEqual(readJson(j(vscodeUserDir(home), 'mcp.json')).servers.team.args, ['--token', '${env:TEAM_TOKEN}']);
});

// Item 9: a real-looking secret in the environment, and only `${VAR}` in the team file.
// Item 10: Windows finds the VS Code user folder through %APPDATA%/%LOCALAPPDATA%, so both point into the temp home here;
// every expected path below comes from the same helpers the engine uses (`vscodeUserDir`, `copilotHarnessFile`).
function lean(h, args) {
  const env = { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: j(h, '.config'), APPDATA: j(h, 'AppData', 'Roaming'), LOCALAPPDATA: j(h, 'AppData', 'Local'), TEAM_TOKEN: SECRET };
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
}

const defaultFile = (h) => j(h, '.config', 'lean-agents', 'custom.json');
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};
const TEAM = (args = ['--stdio']) => ({ servers: [{ name: 'team', command: 'team-mcp', args, env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }] });
const harnessFile = (h) => copilotHarnessFile(j(h, '.copilot'));
// The doctor pads every item name to a column, so the item is `<status> <agent> mcp team` with spaces after it.
const rowFor = (stdout, agent) => stdout.split('\n').find((l) => new RegExp(`^(ok|note|error|missing)\\s+${agent} mcp team\\s`).test(l));
const noSecret = () => new RegExp(SECRET);

test('#730 --update refreshes a lean-owned entry, keeps a hand-made one, and --uninstall leaves only the hand-made one', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), TEAM(['--v1']));
  const agents = 'opencode-v2,antigravity,vscode-copilot';
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', agents, '--tools', 'serena']);
  assert.equal(r0.status, 0, r0.stderr);
  const ocFile = j(h, '.config', 'opencode', 'opencode.jsonc');
  const agFile = j(h, '.gemini', 'config', 'mcp_config.json');
  const codeFile = j(vscodeUserDir(h), 'mcp.json');
  const harness = harnessFile(h);
  assert.deepEqual(readJson(agFile).mcpServers.team, { command: 'team-mcp', args: ['--v1'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }, 'the CLI reads Antigravity');

  // A server the user added by hand stays theirs; one made under the SAME name as a lean entry is theirs only if lean
  // never wrote it (the name is in the team file here, so lean owns `team` and only `mine` is hand-made).
  const withMine = (file, key) => {
    const data = readJson(file);
    let o = data;
    for (const k of key.slice(0, -1)) o = o[k];
    o[key.at(-1)] = { ...(o[key.at(-1)] ?? {}), mine: { command: 'mine-mcp', args: [] } };
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  };
  withMine(ocFile, ['mcp', 'servers']);
  withMine(agFile, ['mcpServers']);
  withMine(codeFile, ['servers']);
  withMine(harness, ['mcpServers']);

  // The team file changes: --update must move our own entries, not keep yesterday's args.
  writeJson(defaultFile(h), TEAM(['--v2']));
  const r1 = lean(h, ['--update', '--yes', '--no-exec']);
  assert.equal(r1.status, 0, r1.stderr);
  assert.deepEqual(readJson(ocFile).mcp.servers.team.command, ['team-mcp', '--v2'], 'opencode updated');
  assert.deepEqual(readJson(agFile).mcpServers.team.args, ['--v2'], 'antigravity updated');
  assert.deepEqual(readJson(codeFile).servers.team.args, ['--v2'], 'vscode profile updated');
  assert.deepEqual(readJson(harness).mcpServers.team.args, ['--v2'], 'vscode harness updated');
  for (const [file, key] of [[ocFile, ['mcp', 'servers']], [agFile, ['mcpServers']], [codeFile, ['servers']], [harness, ['mcpServers']]]) {
    assert.deepEqual(at(readJson(file), [...key, 'mine']), { command: 'mine-mcp', args: [] }, `${file}: the hand-made entry is kept`);
  }

  const r2 = lean(h, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(readJson(ocFile).mcp?.servers?.team, undefined, 'opencode: our entry removed');
  assert.equal(readJson(agFile).mcpServers?.team, undefined, 'antigravity: our entry removed');
  assert.equal(readJson(codeFile).servers?.team, undefined, 'vscode profile: our entry removed');
  assert.equal(readJson(harness).mcpServers?.team, undefined, 'vscode harness: our entry removed');
  assert.ok(readJson(ocFile).mcp.servers.mine, 'opencode: the user entry stays');
  assert.ok(readJson(agFile).mcpServers.mine, 'antigravity: the user entry stays');
  assert.ok(readJson(codeFile).servers.mine, 'vscode: the user entry stays');
  assert.ok(readJson(harness).mcpServers.mine, 'the harness: the user entry stays');
});

// A name lean never wrote is the user's: --update leaves its value alone even when the team file picks that name.
test('#730 a hand-made entry under a team name is kept on --update', () => {
  const h = tmp(test);
  const ocFile = j(h, '.config', 'opencode', 'opencode.jsonc');
  writeJson(ocFile, { mcp: { servers: { team: { type: 'local', command: ['their-own'] } } } });
  writeJson(defaultFile(h), TEAM());
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'serena']);
  assert.equal(r0.status, 0, r0.stderr);
  assert.deepEqual(readJson(ocFile).mcp.servers.team, { type: 'local', command: ['their-own'] }, 'install keeps it');
  writeJson(defaultFile(h), TEAM(['--v2']));
  const r1 = lean(h, ['--update', '--yes', '--no-exec']);
  assert.equal(r1.status, 0, r1.stderr);
  assert.deepEqual(readJson(ocFile).mcp.servers.team, { type: 'local', command: ['their-own'] }, 'update keeps it too');
});

test('#730 --doctor reports the custom servers for claude and vscode-copilot, never an env value', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), TEAM());
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude,vscode-copilot']);
  assert.equal(r0.status, 0, r0.stderr);
  const ok = lean(h, ['--doctor', '--no-mcp']);
  assert.doesNotMatch(ok.stdout + ok.stderr, noSecret(), 'a secret never reaches the doctor output');
  assert.match(rowFor(ok.stdout, 'claude') ?? '', /^note\s+claude mcp team\s/, 'claude row names the declared server');
  const vscodeRow = rowFor(ok.stdout, 'vscode');
  assert.match(vscodeRow ?? '', /^ok\s/, 'the vscode row is ok');
  assert.match(vscodeRow, /mcp-config\.json/, 'both files VS Code Copilot reads are named');

  // Deleting the entry by hand must show up as a missing server.
  const file = j(vscodeUserDir(h), 'mcp.json');
  const data = readJson(file);
  delete data.servers.team;
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  const gone = lean(h, ['--doctor', '--no-mcp']);
  assert.match(rowFor(gone.stdout, 'vscode') ?? '', /^note\s/, 'doctor reports the declared server is gone');
  assert.doesNotMatch(gone.stdout + gone.stderr, noSecret());
  // The record keeps the declared names and "<set>", never the expanded value.
  const state = fs.readFileSync(j(h, '.config', 'lean-agents', 'state.json'), 'utf8');
  assert.deepEqual(JSON.parse(state).files.find((f) => f.customMcp)?.customMcp.map((s) => s.name), ['team']);
  assert.match(state, /"TEAM_TOKEN": "<set>"/);
  assert.doesNotMatch(state, noSecret(), 'state.json holds "<set>", not the secret');
  for (const file of [harnessFile(h), j(vscodeUserDir(h), 'mcp.json'), defaultFile(h)]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), noSecret(), `${file} holds "\${VAR}", not the secret`);
  }
});

// Items 7 and 8: doctor reads the declared servers for every selected agent, and a deleted target file is not ok.
test('#730 --doctor covers opencode-v2 and antigravity, and a deleted config file is not ok', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), TEAM());
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'opencode-v2,antigravity', '--tools', 'serena']);
  assert.equal(r0.status, 0, r0.stderr);
  const ok = lean(h, ['--doctor', '--no-mcp']);
  assert.match(rowFor(ok.stdout, 'opencode-v2') ?? '', /^ok\s/, 'opencode-v2 row is ok');
  assert.match(rowFor(ok.stdout, 'antigravity') ?? '', /^ok\s/, 'antigravity row is ok');
  assert.doesNotMatch(ok.stdout + ok.stderr, noSecret());

  // A target file the user deleted: the server cannot be there, so the row is not ok.
  const agFile = j(h, '.gemini', 'config', 'mcp_config.json');
  fs.rmSync(agFile);
  const gone = lean(h, ['--doctor', '--no-mcp']);
  const row = rowFor(gone.stdout, 'antigravity') ?? '';
  assert.match(row, /^note\s/, 'not ok');
  assert.match(row, /mcp_config\.json/, 'names the file that is gone');
});

// Item 3: a legacy action sharing the config path merges into an untagged action; the team record must survive it.
test('#730 opencode-v2: mergeJsonActions keeps the team record when a legacy action shares the path', () => {
  const file = '/home/.config/opencode/opencode.jsonc';
  // The record rides on the later action: with the carry below the `continue`, the early return dropped it.
  const record = [{ name: 'team', command: 'c', args: [], env: {} }];
  const merged = mergeJsonActions([
    { kind: 'json', path: file, edits: [{ path: ['a'], value: 1, mode: 'set' }] },
    { kind: 'json', path: file, tool: 'legacy', edits: [{ path: ['b'], value: 2, mode: 'set' }], customMcp: record },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].customMcp?.map((s) => s.name), ['team']);
  // Same tool: the plain `continue` branch must keep it too.
  const same = mergeJsonActions([
    { kind: 'json', path: file, tool: 'x', edits: [{ path: ['a'], value: 1, mode: 'set' }] },
    { kind: 'json', path: file, tool: 'x', edits: [{ path: ['b'], value: 2, mode: 'set' }], customMcp: record },
  ]);
  assert.deepEqual(same[0].customMcp?.map((s) => s.name), ['team']);
});
