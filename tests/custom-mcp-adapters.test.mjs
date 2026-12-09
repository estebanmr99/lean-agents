// #730 part 2: team MCP servers from custom-mcp.json reach every agent's own config, keep the user's sibling entries,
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
import { doctor } from '../scripts/lib/doctor.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { opencodeV2Adapter } from '../scripts/lib/adapters/opencode-v2.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';
import { vscodeCopilotAdapter, vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const j = path.join;
const SECRET = 'team-secret-token-value-987654321';

const tmp = (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-730b-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};

const custom = () => [{ name: 'team', command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }];
const base = (home) => ({ home, core: CORE, profile: null, rules: 'rules\n', rulesPath: j(home, 'rules.md'), opts: { tools: ['serena', 'playwright'], privacy: 'standard', network: { outbound: 'on' }, customMcp: custom() } });
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// Each adapter names the JSON file that holds its MCP servers, the container key, and what one custom entry looks like.
const FORMATS = [
  { agent: 'claude', run: (h) => claudeAdapter(base(h)), file: (h) => j(h, '.claude', 'settings.json'), key: ['mcpServers'], entry: { command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } } },
  { agent: 'opencode-v2', run: (h) => opencodeV2Adapter(base(h)), file: (h) => j(h, '.config', 'opencode', 'opencode.jsonc'), key: ['mcp', 'servers'], entry: { type: 'local', command: ['team-mcp', '--stdio'], environment: { TEAM_TOKEN: '${TEAM_TOKEN}' } } },
  { agent: 'antigravity', run: (h) => antigravityAdapter(base(h)), file: (h) => j(h, '.gemini', 'config', 'mcp_config.json'), key: ['mcpServers'], entry: { command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } } },
  { agent: 'vscode-copilot', run: (h) => vscodeCopilotAdapter(base(h)), file: (h) => j(vscodeUserDir(h), 'mcp.json'), key: ['servers'], entry: { type: 'stdio', command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } } },
];

const at = (value, key) => key.reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), value);

for (const f of FORMATS) {
  test(`#730 ${f.agent}: writes the custom server in its own format and keeps sibling entries`, () => {
    const home = tmp(test);
    const { actions } = f.run(home);
    const action = actions.find((a) => a.kind === 'json' && a.path === f.file(home));
    assert.ok(action, `${f.agent} plans a json action for its MCP file`);
    // A hand-made entry with a different name is the user's: it must stay, before and after.
    const sibling = { command: 'other-mcp', args: ['x'] };
    fs.mkdirSync(path.dirname(f.file(home)), { recursive: true });
    fs.writeFileSync(f.file(home), JSON.stringify(keyed(f.key, sibling)));
    apply(plan(actions, [home]), j(home, '.lean-backups'), home);
    const file = readJson(f.file(home));
    assert.deepEqual(at(file, [...f.key, 'team']), f.entry, `${f.agent} custom entry shape`);
    assert.deepEqual(at(file, [...f.key, 'mine']), sibling, `${f.agent} keeps the user's own server`);
  });
}

function keyed(key, entry) {
  const out = {};
  let o = out;
  for (const k of key.slice(0, -1)) o = o[k] = {};
  o[key.at(-1)] = { mine: entry };
  return out;
}
test('#730 vscode-copilot: the #782 Copilot harness file also gets the custom server', () => {
  const home = tmp(test);
  const { actions } = vscodeCopilotAdapter(base(home));
  const harness = actions.find((a) => a.kind === 'json' && a.path === j(home, '.copilot', 'mcp-config.json'));
  assert.ok(harness, 'mcp-config.json planned');
  apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  const file = readJson(harness.path);
  assert.deepEqual(file.mcpServers.team, { command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } });
  assert.doesNotMatch(fs.readFileSync(harness.path, 'utf8'), /\$\{env:/, 'harness syntax is ${VAR}');
});

function lean(h, args) {
  const env = { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config') };
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
}

const defaultFile = (h) => j(h, '.config', 'lean-agents', 'custom-mcp.json');
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};

test('#730 --update keeps the custom entry once and --uninstall removes only lean-added entries', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }] });
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude,opencode-v2,vscode-copilot', '--tools', 'serena']);
  assert.equal(r0.status, 0, r0.stderr);
  const claudeFile = j(h, '.claude', 'settings.json');
  const ocFile = j(h, '.config', 'opencode', 'opencode.jsonc');
  const codeFile = j(vscodeUserDir(h), 'mcp.json');
  // A server the user added by hand stays theirs through update and uninstall.
  const withMine = (file, key) => {
    const data = readJson(file);
    let o = data;
    for (const k of key.slice(0, -1)) o = o[k];
    o[key.at(-1)] = { ...(o[key.at(-1)] ?? {}), mine: { command: 'mine-mcp', args: [] } };
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  };
  withMine(claudeFile, ['mcpServers']);
  withMine(ocFile, ['mcp', 'servers']);
  withMine(codeFile, ['servers']);
  assert.ok(readJson(claudeFile).mcpServers.team, 'claude got the team server');

  const r1 = lean(h, ['--update', '--yes', '--no-exec']);
  assert.equal(r1.status, 0, r1.stderr);
  assert.deepEqual(readJson(claudeFile).mcpServers.team, { command: 'team-mcp', args: [], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } });
  assert.deepEqual(readJson(ocFile).mcp.servers.team.command, ['team-mcp']);
  assert.ok(readJson(codeFile).servers.team);

  const r2 = lean(h, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(readJson(claudeFile).mcpServers.team, undefined, 'claude: our entry removed');
  assert.equal(readJson(ocFile).mcp?.servers?.team, undefined, 'opencode: our entry removed');
  assert.equal(readJson(codeFile).servers?.team, undefined, 'vscode: our entry removed');
  assert.ok(readJson(claudeFile).mcpServers.mine, 'claude: the user entry stays');
  assert.ok(readJson(ocFile).mcp.servers.mine, 'opencode: the user entry stays');
  assert.ok(readJson(codeFile).servers.mine, 'vscode: the user entry stays');
});

test('#730 --doctor reports the declared custom servers without printing env values', () => {
  const h = tmp(test);
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', args: ['--stdio'], env: { TEAM_TOKEN: '${TEAM_TOKEN}' } }] });
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude,vscode-copilot']);
  assert.equal(r0.status, 0, r0.stderr);
  const ok = lean(h, ['--doctor', '--no-mcp']);
  assert.doesNotMatch(ok.stdout + ok.stderr, new RegExp(SECRET), 'a secret never reaches the doctor output');
  assert.match(ok.stdout, /claude\s+mcp team/, 'claude row names the declared server');
  // One row per agent; both files VS Code Copilot reads (profile mcp.json and the #782 harness file) count.
  const vscodeRow = ok.stdout.split('\n').find((l) => /vscode\s+mcp team/.test(l));
  assert.match(vscodeRow ?? '', /^ok\s/, 'the vscode custom server row is ok');
  assert.match(vscodeRow, /mcp-config\.json/, 'both files VS Code Copilot reads are named');

  // Deleting the entry by hand must show up as a missing server.
  const file = j(vscodeUserDir(h), 'mcp.json');
  const data = readJson(file);
  delete data.servers.team;
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  const gone = lean(h, ['--doctor', '--no-mcp']);
  const goneRow = gone.stdout.split('\n').find((l) => /vscode\s+mcp team/.test(l));
  assert.match(goneRow ?? '', /^(note|error|missing)\s/, 'doctor reports the declared server is gone');
  assert.match(goneRow, /missing from .*mcp\.json/, 'the row names the file the server is missing from');
  assert.doesNotMatch(gone.stdout + gone.stderr, new RegExp(SECRET));
  // The settings record keeps the declared names, and never an expanded env value.
  const saved = JSON.parse(fs.readFileSync(j(h, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual(saved.files.find((f) => f.customMcp)?.customMcp.map((s) => s.name), ['team']);
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(SECRET), 'state.json holds "<set>", not the secret');
});
