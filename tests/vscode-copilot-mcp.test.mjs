// #782: VS Code's Copilot harness (shared with Copilot CLI) ignores the profile mcp.json and reads
// $COPILOT_HOME/mcp-config.json (or ~/.copilot/mcp-config.json); a repository gets .mcp.json.
// Everything runs in a temp HOME; COPILOT_HOME only counts when it is inside that HOME.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { loadCore } from '../scripts/lib/render.mjs';
import { plan, apply, undo } from '../scripts/lib/fsops.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { projectPlan } from '../scripts/lib/project.mjs';
import { vscodeCopilotAdapter, vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const j = path.join;

const tmp = (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-782-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};

// Run the adapter with one COPILOT_HOME for the call only; envDir reads it at call time.
function withCopilotHome(value, fn) {
  const old = process.env.COPILOT_HOME;
  if (value) process.env.COPILOT_HOME = value;
  else delete process.env.COPILOT_HOME;
  try { return fn(); } finally {
    if (old === undefined) delete process.env.COPILOT_HOME;
    else process.env.COPILOT_HOME = old;
  }
}

const run = (home, opts = {}) => withCopilotHome(opts.copilotHome, () => vscodeCopilotAdapter({
  home, core: CORE, profile: null,
  opts: { tools: ['serena', 'playwright'], privacy: 'standard', network: { outbound: 'on' } },
  rules: 'rules\n',
}));

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const harnessFiles = (home) => [
  j(home, '.copilot', 'mcp-config.json'),
  j(vscodeUserDir(home), 'mcp.json'),
];

test('#782: user mode writes the Copilot harness mcp-config.json with mcpServers and ${VAR} syntax', (t) => {
  const home = tmp(t);
  const { actions } = run(home);
  const harness = actions.filter((a) => a.kind === 'json' && a.path === j(home, '.copilot', 'mcp-config.json'));
  assert.equal(harness.length, 1, 'one json action for the Copilot harness mcp-config.json');
  apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  const file = readJson(harness[0].path);
  assert.deepEqual(Object.keys(file.mcpServers).sort(), ['playwright', 'serena']);
  for (const name of ['playwright', 'serena']) {
    const s = file.mcpServers[name];
    assert.equal(typeof s.command, 'string', 'command is a string, not an argv array');
    assert.ok(Array.isArray(s.args));
    assert.equal(s.type, undefined, 'the harness has no VS Code `type: stdio`');
    assert.doesNotMatch(fs.readFileSync(harness[0].path, 'utf8'), /\$\{env:/, 'never ${env:VAR}');
  }
  // The profile mcp.json of the Local harness stays, as before.
  const profile = actions.filter((a) => a.kind === 'json' && a.path === j(vscodeUserDir(home), 'mcp.json'));
  assert.equal(profile.length, 1);
  assert.ok(readJson(profile[0].path).servers.serena, 'profile mcp.json still has the servers');
});

test('#782: a path under the real home becomes ${HOME} in mcp-config.json', () => {
  // Only the real home is substituted (the harness reads HOME); nothing is written here.
  const home = os.homedir();
  const core = structuredClone(CORE);
  core.mcp['context-mode'].command = [j(home, '.local', 'node24', 'node'), j(home, '.local', 'node24', 'lib', 'node_modules', 'context-mode', 'cli.mjs'), 'server'];
  const { actions } = vscodeCopilotAdapter({ home, core, profile: null, opts: { tools: ['context-mode'], network: { outbound: 'on' } }, rules: '' });
  const edit = actions.find((a) => a.kind === 'json' && a.path.endsWith('mcp-config.json')).edits[0];
  assert.equal(edit.value.command, '${HOME}/.local/node24/node');
  assert.equal(edit.value.args[0], '${HOME}/.local/node24/lib/node_modules/context-mode/cli.mjs');
  assert.deepEqual(edit.value.args.slice(1), ['server', '--agent', 'vscode']);
});

test('#782: COPILOT_HOME moves both the agents and mcp-config.json', (t) => {
  const home = tmp(t);
  const copilot = j(home, 'custom-copilot');
  const { actions } = run(home, { copilotHome: copilot });
  assert.ok(actions.some((a) => a.kind === 'json' && a.path === j(copilot, 'mcp-config.json')));
  assert.ok(!actions.some((a) => a.path === j(home, '.copilot', 'mcp-config.json')));
});

test('#782: a COPILOT_HOME outside --home is ignored', (t) => {
  const home = tmp(t);
  const outside = tmp(t);
  const { actions } = run(home, { copilotHome: j(outside, 'copilot') });
  assert.ok(actions.some((a) => a.kind === 'json' && a.path === j(home, '.copilot', 'mcp-config.json')));
  assert.ok(!actions.some((a) => a.path.startsWith(outside + path.sep)));
});

test('#782: user entries in mcp-config.json survive, and --uninstall removes only lean entries', (t) => {
  const home = tmp(t);
  const file = j(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { mine: { command: 'my-server', args: ['--x'] } }, globalTools: ['write'] }, null, 2));
  const { actions } = run(home);
  const entries = apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  const after = readJson(file);
  assert.deepEqual(after.mcpServers.mine, { command: 'my-server', args: ['--x'] });
  assert.deepEqual(after.globalTools, ['write']);
  assert.ok(after.mcpServers.serena);

  undo(entries, [home]);
  const back = readJson(file);
  assert.deepEqual(back, { mcpServers: { mine: { command: 'my-server', args: ['--x'] } }, globalTools: ['write'] });
  for (const f of harnessFiles(home)) assert.ok(!fs.existsSync(f) || !readJson(f).mcpServers?.serena, `${f} keeps no lean entry`);
});

test('#782: --project writes .mcp.json (mcpServers, ${VAR}) and keeps .vscode/mcp.json', (t) => {
  const home = tmp(t);
  const dir = j(home, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  const { actions } = projectPlan(ROOT, dir, { tools: ['serena'], network: { outbound: 'on' }, privacy: 'standard' });
  const project = actions.filter((a) => a.kind === 'json' && a.path === j(dir, '.mcp.json'));
  assert.equal(project.length, 1, 'one json action for .mcp.json');
  assert.ok(actions.some((a) => a.kind === 'json' && a.path === j(dir, '.vscode', 'mcp.json')));
  apply(plan(actions, [dir]), j(home, '.lean-backups'), home);
  const file = readJson(j(dir, '.mcp.json'));
  assert.ok(file.mcpServers.serena, 'mcpServers holds serena');
  assert.equal(typeof file.mcpServers.serena.command, 'string');
  assert.doesNotMatch(fs.readFileSync(j(dir, '.mcp.json'), 'utf8'), /\$\{env:/);
});

test('#782: --doctor checks both the profile mcp.json and the Copilot harness file', (t) => {
  const home = tmp(t);
  const copilot = j(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(copilot), { recursive: true });
  const old = { command: 'C:\\<username>\\mine\\node.exe', args: ['old-entry.mjs', 'server'] };
  fs.writeFileSync(copilot, JSON.stringify({ mcpServers: { 'context-mode': old } }, null, 2));

  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    withCopilotHome(null, () => doctor({ home, state: null, exec: false, json: true, run: () => ({ ok: false, out: '' }) }));
  } finally {
    process.stdout.write = write;
  }
  const rows = JSON.parse(out).rows;
  const hit = rows.find((r) => r.item === 'copilot-harness mcp context-mode pin');
  assert.ok(hit, `a pin row names the harness file: ${rows.map((r) => r.item).join(', ')}`);
  // tmp() is a realpath, so scrub the real home too: on macOS /var/../T is under it and homeRel shows the full path.
  const scrubbed = hit.detail.replaceAll(home, '<home>');
  assert.match(scrubbed, /copilot[\\/]mcp-config\.json/, 'the row points at the Copilot harness file');
  assert.doesNotMatch(scrubbed, /\[\]/);
});

test('#782: --doctor says when the tests install finds no agent', (t) => {
  const home = tmp(t);
  const copilot = j(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(copilot), { recursive: true });
  fs.writeFileSync(copilot, JSON.stringify({ mcpServers: { serena: { command: 'uvx', args: ['old.mjs'] } } }, null, 2));
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    doctor({ home, state: null, exec: false, json: true, run: () => ({ ok: false, out: '' }) });
  } finally {
    process.stdout.write = write;
  }
  assert.ok(JSON.parse(out).rows.some((r) => r.item === 'copilot-harness mcp serena pin'));
});
