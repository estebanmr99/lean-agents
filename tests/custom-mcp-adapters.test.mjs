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
import { resetDropWarnings } from '../scripts/lib/network.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
// An engine run that spends no time probing the tools already on this machine: a stub `claude` on PATH instead.
const FAST = { PATH: '/usr/bin:/bin' };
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

const jsonPlan = (h, args) => {
  const r = lean(h, ['--yes', '--no-exec', '--json', ...(args.includes('--update') ? [] : ['--dry-run']), ...args]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

// Nothing real runs: `claude` and `npx` are the same stub, which answers from the servers `custom.json` declares.
// No shell: the engine hands the words to Node, so the quoting of a JSON argument cannot decide the result (only the
// .cmd launcher, which Windows needs, passes them through cmd.exe).
const stubBin = (h) => {
  const bin = j(path.dirname(h), `${path.basename(h)}-bin`);
  fs.mkdirSync(bin, { recursive: true });
  // The engine asks `mcp get <name>`, `mcp remove --scope user <name>` or `--version`: the mcp calls take the name as
  // their last word.
  fs.writeFileSync(j(bin, 'stub.mjs'), [
    "import fs from 'node:fs';",
    'const [log, installed, failRemove, file] = process.argv.slice(2, 6);',
    'const call = process.argv.slice(6);',
    'fs.appendFileSync(log, `${JSON.stringify(call)}\n`);',
    'const declared = JSON.parse(fs.readFileSync(file, "utf8")).servers.map((s) => s.name);',
    // Split on a newline of either kind: the stub script is written with a plain escape, so its own regex is one.
    String.raw`const there = () => (fs.existsSync(installed) ? fs.readFileSync(installed, "utf8").split(/\r?\n/).filter((n) => declared.includes(n)) : []);`,
    '// The declared servers answer `mcp get` from the first run on: a remove forgets the name, the add brings it back.',
    'if (!there().length) fs.writeFileSync(installed, "");',
    'if (call[0] === "mcp" && call[1] === "remove" && failRemove === "1") { console.error(`No MCP server found with name: ${call.at(-1)}`); process.exit(1); }',
    'if (call[0] === "mcp" && call[1] === "add-json" && !there().includes(call.at(-2))) fs.appendFileSync(installed, call.at(-2) + "\\n");',
    'if (call[0] === "mcp" && call[1] === "get" && !there().includes(call.at(-1))) process.exit(1);',
    'process.exit(0);',
    '',
  ].join('\n'));
  // `claude` and `npx` share one log, so the tests read both.
  // Windows has no #!/bin/sh: a .cmd launcher hands the same words to Node, and cmd.exe quoting is what the stub reads.
  const launcher = (name, failRemove = '0') => {
    const args = [j(h, 'stub-calls.log'), j(h, 'stub-installed.log'), failRemove, j(h, '.config', 'lean-agents', 'custom.json')].map((a) => JSON.stringify(a)).join(' ');
    if (process.platform === 'win32') return fs.writeFileSync(j(bin, `${name}.cmd`), `@"${process.execPath}" "${j(bin, 'stub.mjs')}" ${args} %*\r\n`);
    fs.writeFileSync(j(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${j(bin, 'stub.mjs')}" ${args} "$@"\n`, { mode: 0o755 });
  };
  if (process.platform === 'win32') {
    // No inherited PATH: `where` finds the .cmd only through PATHEXT, and needs SystemRoot to start.
    const env = { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: j(h, '.config') };
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k];
    const SystemRoot = process.env.SystemRoot || 'C:\\Windows';
    return { launcher, env: { ...env, PATH: `${bin}${path.delimiter}${j(SystemRoot, 'System32')}`, PATHEXT: process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD', SystemRoot } };
  }
  return { launcher, env: { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: j(h, '.config'), PATH: `${bin}${path.delimiter}${FAST.PATH}` } };
};

// A stub `claude` answers `mcp get` with what the stub says is installed, so the engine runs its steps for real
// (--no-exec plans skip them). `failRemove` makes `mcp remove` fail the way it does on a server someone deleted by hand.
const stubClaude = (h, { failRemove = false } = {}) => {
  // The engine drops GIT_EDITOR, which this shell carries, and warns once per name on stderr: not what these tests own.
  resetDropWarnings();
  const { launcher, env } = stubBin(h);
  launcher('claude', failRemove ? '1' : '0');
  // No tool step at all (--no-tools): the install runs only the server's own add-json, and nothing is installed.
  launcher('npx');
  const log = j(h, 'stub-calls.log');
  return {
    run: (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env, windowsHide: process.platform === 'win32' }),
    // What the stub was asked, one word list per call.
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l).map(String)) : []),
    clear: () => fs.rmSync(log, { force: true }),
  };
};

// Item 1: --update must move a lean-recorded Claude server to the new args; add-json alone is skipped once it answers.
// MEDIUM (#804 review): the remove runs as its own refresh step, so a server removed by hand does not skip the add.
// The install is a real engine run that saves the record itself, never a hand-seeded state.json.
test('#730 claude: --update replans a changed team server as a refresh (remove) step plus add-json', () => {
  const h = tmp(test);
  const stub = stubClaude(h);
  // The install (the same declared server) must run first: the stub reads `custom.json` for what it holds.
  writeJson(defaultFile(h), TEAM(['--v1']));
  const e0 = stub.run(['--yes', '--agents', 'claude', '--no-tools']);
  assert.equal(e0.status, 0, e0.stderr);
  const state = j(h, '.config', 'lean-agents', 'state.json');
  const cmds = readJson(state).commands ?? [];
  assert.ok(cmds.find((c) => c.desc === 'custom MCP team (user scope)'), `the install recorded the team server\n${JSON.stringify(cmds)}\n${stub.calls().map((w) => w.join(' ')).join(' | ')}`);
  writeJson(defaultFile(h), TEAM(['--v2']));
  stub.clear();
  const out = stub.run(['--update', '--yes', '--json']);
  const cmd = JSON.parse(out.stdout).commands.find((c) => c.desc === 'custom MCP team (user scope)');
  assert.ok(cmd, `the team server is in the plan\n${out.stderr}`);
  assert.equal(cmd.ok, true, `the server is refreshed, not skipped\n${out.stdout}`);
  // The old entry is removed as its own step before the add, and the add carries the new args.
  const calls = stub.calls().map((w) => w.join(' '));
  const add = calls.findIndex((l) => l.startsWith('mcp add-json') && l.includes('--v2'));
  assert.ok(add >= 0, `the new args were added\n${calls.join(' | ')}`);
  assert.ok(calls.slice(0, add).some((l) => l.startsWith('mcp remove --scope user team')), `the old entry was removed first\n${calls.join(' | ')}`);
});

// MEDIUM (#804 review): with remove and add in one chain, `claude mcp remove` fails on a server the user deleted and the
// add never runs. A stub `claude` on PATH fails the remove and records the add-json it is given.
test('#730 claude: --update still adds the server when the refresh remove fails', () => {
  const h = tmp(test);
  const stub = stubClaude(h, { failRemove: true });
  const state = j(h, '.config', 'lean-agents', 'state.json');
  writeJson(defaultFile(h), TEAM(['--v1']));
  const e0 = stub.run(['--yes', '--agents', 'claude', '--no-tools']);
  assert.equal(e0.status, 0, e0.stderr);
  // The record this install saved is what plans the refresh on the next --update.
  assert.ok(readJson(state).commands?.find((c) => c.desc === 'custom MCP team (user scope)'), 'the install recorded the team server');
  writeJson(defaultFile(h), TEAM(['--v2']));
  stub.clear();
  const r = stub.run(['--update', '--yes', '--json']);
  const calls = stub.calls().map((w) => w.join(' '));
  assert.ok(calls.some((l) => l.startsWith('mcp remove --scope user team')), `the remove runs: ${calls.join(' | ')}\n${r.stdout}\n${r.stderr}`);
  assert.ok(calls.some((l) => l.startsWith('mcp add-json --scope user team')), `the add still runs after the failed remove: ${calls.join(' | ')}\n${r.stdout}\n${r.stderr}`);
  assert.match(calls.find((l) => l.startsWith('mcp add-json')), /--v2/, 'the new args are added');
  // Other steps (rtk, ...) can fail without their binaries; the team server's own step is what this test owns.
  const step = JSON.parse(r.stdout).commands.find((c) => c.desc === 'custom MCP team (user scope)');
  assert.equal(step?.ok, true, `a failed refresh remove is tolerated\n${r.stdout}\n${r.stderr}`);
});

// MEDIUM (#804 review): a declared server is not a tool. --remove-tools must reject it like any unknown name, and
// --remove-tools for a real tool must leave the server's record alone.
test('#730 --remove-tools custom-mcp is rejected like any unknown tool', () => {
  const h = tmp(test);
  const stub = stubClaude(h);
  writeJson(defaultFile(h), TEAM());
  const r0 = stub.run(['--yes', '--agents', 'claude', '--no-tools']);
  assert.equal(r0.status, 0, r0.stdout.slice(-1200) + r0.stderr);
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
  const env = { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: j(h, '.config'), APPDATA: j(h, 'AppData', 'Roaming'), LOCALAPPDATA: j(h, 'AppData', 'Local'), TEAM_TOKEN: SECRET, ...FAST };
  // windowsHide: without it a console window is created for each run, which the CI runner does not allow.
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env, windowsHide: process.platform === 'win32' });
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

// #730 fix round 1, blocker 2: the untagged-desc fallback of --remove-tools matched "serena" inside "serena.team"
// (the dot is a word boundary), so removing the serena tool would have deleted a team server called serena.team.
test('#730 --remove-tools keeps a custom server whose name starts with the tool name', () => {
  for (const [tool, server] of [['serena', 'serena.team'], ['egm', 'egm']]) {
    const h = tmp(test);
    const stub = stubClaude(h);
    writeJson(defaultFile(h), { servers: [{ name: server, command: 'team-mcp', args: [], env: {} }] });
    // `tool` is the name that must not match the server. No tool steps run (a real uv or npx would be needed), so the
    // saved tool list names it only through this one.
    const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude', '--no-tools']);
    assert.equal(r0.status, 0, r0.stderr);
    const state = j(h, '.config', 'lean-agents', 'state.json');
    const saved = readJson(state);
    saved.options.tools = [tool];
    // A command record is what --remove-tools undoes and matches by desc; this one names only the server.
    saved.commands = [{ desc: `custom MCP ${server} (user scope)`, customMcp: server, ok: true, undo: [['claude', 'mcp', 'remove', '--scope', 'user', server]] }];
    fs.writeFileSync(state, JSON.stringify(saved, null, 2));
    // --no-exec records the planned step on the file row, not as a command that ran.
    const kept = saved.files.flatMap((f) => (f.customMcp ?? []).filter((s) => s.name === server));
    assert.equal(kept.length, 1, `the install recorded ${server}`);
    const r1 = lean(h, ['--remove-tools', tool, '--yes', '--no-exec', '--dry-run']);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    // The server's record is the tool's only record: removing the tool must not offer to undo it.
    assert.equal(r1.stdout.includes('custom MCP'), false, r1.stdout);
    assert.deepEqual(readJson(state).files.flatMap((f) => (f.customMcp ?? []).filter((s) => s.name === server)), kept, 'state.json keeps the record');
  }
});

// #730 fix round 1, blocker 3: --remove-agents planned without the declared servers, so an MCP file that only those
// servers touched stayed on disk with its state record.
test('#730 --remove-agents reverts an agent\'s custom-MCP file and keeps the other agents\' files', () => {
  for (const [agent, file, key] of [
    ['antigravity', (h) => j(h, '.gemini', 'config', 'mcp_config.json'), ['mcpServers']],
    // The editor's mcp.json (servers), not the harness file, which also gets context-mode's server.
    ['vscode-copilot', (h) => j(vscodeUserDir(h), 'mcp.json'), ['servers']],
  ]) {
    const h = tmp(test);
    writeJson(defaultFile(h), TEAM());
    const rest = agent === 'antigravity' ? 'opencode-v2' : 'antigravity';
    // The agents and the answers are saved, so --remove-agents plans this agent's files from them.
    const r0 = lean(h, ['--yes', '--no-exec', '--agents', `${agent},${rest}`, '--tools', 'caveman', '--privacy', 'standard', '--network', 'on']);
    assert.equal(r0.status, 0, r0.stderr);
    const gone = file(h);
    const stays = agent === 'antigravity' ? j(h, '.config', 'opencode', 'opencode.jsonc') : j(h, '.gemini', 'config', 'mcp_config.json');
    assert.ok(fs.existsSync(gone) && fs.existsSync(stays), `both agents wrote a file: ${r0.stdout}\n${r0.stderr}`);
    // The file holds only the team server: without the declared servers the plan has no edit for it.
    const team = (h) => Object.entries(at(readJson(h), key) ?? {}).filter(([, v]) => v.command === 'team-mcp' || v.command?.[0] === 'team-mcp').map(([name]) => name);
    assert.deepEqual(team(gone), ['team'], `${agent}: the declared server is in the file`);
    const state = j(h, '.config', 'lean-agents', 'state.json');
    const r1 = lean(h, ['--remove-agents', agent, '--yes', '--no-exec']);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    assert.equal(fs.existsSync(gone), false, `${agent}: ${gone} is reverted\n${r1.stdout}`);
    assert.equal(fs.existsSync(stays), true, `${rest}: its file stays`);
    const after = readJson(state);
    assert.equal(after.options.agents.includes(agent), false, `${agent} is dropped from the options`);
    assert.equal(after.files.some((f) => f.path === gone), false, `${agent}: its file record is dropped`);
    assert.equal(after.files.some((f) => f.path === stays), true, `${rest}: its file record stays`);
  }
});

// #730 fix round 4: the editor's mcp.json already held the declared server, so its action planned `unchanged` and never
// recorded customMcp; the harness file's action must carry it too, or --remove-agents leaves mcp-config.json behind.
test('#730 --remove-agents reverts the vscode-copilot harness file when the editor file planned unchanged', () => {
  const h = tmp(test);
  const codeFile = j(vscodeUserDir(h), 'mcp.json');
  const team = { command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${env:TEAM_TOKEN}' } };
  writeJson(codeFile, { servers: { team } });
  writeJson(defaultFile(h), TEAM());
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'vscode-copilot,antigravity', '--tools', 'caveman', '--privacy', 'standard', '--network', 'on']);
  assert.equal(r0.status, 0, `${r0.stdout}\n${r0.stderr}`);
  const harness = harnessFile(h);
  assert.deepEqual(readJson(codeFile).servers.team, team, 'the editor file keeps its own entry');
  assert.ok(readJson(harness).mcpServers.team, `the harness file holds the server\n${r0.stdout}`);
  const state = j(h, '.config', 'lean-agents', 'state.json');
  assert.deepEqual(readJson(state).files.filter((f) => f.path === harness).map((f) => f.customMcp?.map((s) => s.name).join()), ['team'], 'the harness record holds the server');
  const r1 = lean(h, ['--remove-agents', 'vscode-copilot', '--yes', '--no-exec']);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.equal(fs.existsSync(harness), false, `the harness file is reverted\n${r1.stdout}`);
  assert.equal(readJson(state).files.some((f) => f.path === harness), false, 'the harness record is dropped');
});

// #730 fix round 1, blocker 4: settings.json still holds everything the settings action writes (the install was the same
// plan), so apply() skips that entry; the declared servers ride on it and must still be saved for --doctor.
test('#730 claude: --update records a server added after a custom-MCP-free install, and --doctor lists it', () => {
  const h = tmp(test);
  const stub = stubClaude(h);
  const r0 = stub.run(['--yes', '--agents', 'claude', '--no-tools']);
  assert.equal(r0.status, 0, r0.stderr);
  assert.equal(readJson(j(h, '.config', 'lean-agents', 'state.json')).files.some((f) => f.customMcp), false, 'the install knew no team server');
  const settings = fs.readFileSync(j(h, '.claude', 'settings.json'), 'utf8');
  // Only the team file changes: settings.json gets the same edits as the install made, so its entry is `unchanged`.
  writeJson(defaultFile(h), TEAM());
  const r1 = stub.run(['--update', '--yes', '--json']);
  assert.equal(r1.status, 0, `a custom file added between runs\n${r1.stdout}${r1.stderr}`);
  assert.deepEqual(readJson(j(h, '.config', 'lean-agents', 'state.json')).files.filter((f) => f.path === j(h, '.claude', 'settings.json')).map((f) => f.customMcp?.map((s) => s.name).join()), ['team'], 'the retained settings.json record holds the server');
  assert.deepEqual(fs.readFileSync(j(h, '.claude', 'settings.json'), 'utf8'), settings, 'settings.json is not rewritten');
  const doctor = lean(h, ['--doctor', '--no-mcp']);
  assert.match(rowFor(doctor.stdout, 'claude') ?? '', /^(ok|note)\s+claude mcp team\s/, `the doctor knows the team server\n${doctor.stdout}\n${doctor.stderr}`);
});
