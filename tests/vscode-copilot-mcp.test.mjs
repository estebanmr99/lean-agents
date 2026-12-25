// #782: VS Code's Copilot harness (shared with Copilot CLI) ignores the profile mcp.json and reads
// $COPILOT_HOME/mcp-config.json (or ~/.copilot/mcp-config.json); a repository gets .mcp.json.
// Everything runs in a temp HOME; COPILOT_HOME only counts when it is inside that HOME.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCore } from '../scripts/lib/render.mjs';
import { plan, apply, undo, revertJsonEdits } from '../scripts/lib/fsops.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { projectPlan } from '../scripts/lib/project.mjs';
import { vscodeCopilotAdapter, vscodeUserDir, copilotHarnessServers } from '../scripts/lib/adapters/vscode-copilot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const j = path.join;

const tmp = (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-782-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};

// The host's APPDATA (Windows) or Code folders must not leak in: pin both to the temp home for the test's life.
function pinned(t) {
  const home = tmp(t);
  const old = process.env.APPDATA;
  process.env.APPDATA = j(home, 'AppData', 'Roaming');
  t.after(() => { if (old === undefined) delete process.env.APPDATA; else process.env.APPDATA = old; });
  return home;
}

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
  // #876: the `playwright` server comes from the opt-in `playwright-mcp`; `playwright` alone is the CLI + skill.
  opts: { tools: ['serena', 'playwright-mcp'], privacy: 'standard', network: { outbound: 'on' } },
  rules: 'rules\n',
}));

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// Run doctor --json with one COPILOT_HOME for the call only and hand back its rows.
function doctorRows(home, copilotHome = null) {
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    withCopilotHome(copilotHome, () => doctor({ home, state: null, exec: false, json: true, run: () => ({ ok: false, out: '' }) }));
  } finally {
    process.stdout.write = write;
  }
  return JSON.parse(out).rows;
}

const profiles = (home) => [j(vscodeUserDir(home), 'mcp.json'), j(vscodeUserDir(home, 'Code - Insiders'), 'mcp.json')];

test('#782: user mode writes the Copilot harness mcp-config.json with mcpServers and ${VAR} syntax', (t) => {
  const home = pinned(t);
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

test('#782: the harness shape never invents or drops a field', () => {
  const core = { ...CORE, mcp: { ...CORE.mcp, serena: { ...CORE.mcp.serena, legacy: undefined } } };
  const [edit] = copilotHarnessServers(core, ['serena'], null);
  assert.equal(edit.mode, 'setIfAbsent');
  assert.deepEqual(Object.keys(edit.value).sort(), ['args', 'command']);
  assert.equal(JSON.stringify(edit).includes('undefined'), false);
});

test('#782: the harness port keeps env and header values, and a missing args does not crash', () => {
  const core = { ...CORE, mcp: { ...CORE.mcp, serena: { ...CORE.mcp.serena, command: ['tool', 'start-mcp-server'], env: { A: '${env:B}' }, headers: { Authorization: 'Bearer ${env:MCP_TOKEN}' } } } };
  const [edit] = copilotHarnessServers(core, ['serena'], null);
  assert.deepEqual(edit.value, { command: 'tool', args: ['start-mcp-server', '--context', 'ide'], env: { A: '${B}' }, headers: { Authorization: 'Bearer ${MCP_TOKEN}' } });
});

// macOS only: on Windows the adapter keeps absolute paths, covered by the win32 test below.
test('#782: a path under the real home becomes ${HOME} in mcp-config.json', { skip: process.platform === 'win32' && 'Windows keeps absolute paths (see the win32 test)' }, () => {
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
  const home = pinned(t);
  const copilot = j(home, 'custom-copilot');
  const { actions } = run(home, { copilotHome: copilot });
  assert.ok(actions.some((a) => a.kind === 'json' && a.path === j(copilot, 'mcp-config.json')));
  assert.ok(!actions.some((a) => a.path === j(home, '.copilot', 'mcp-config.json')));
});

test('#782: a COPILOT_HOME outside --home is ignored', (t) => {
  const home = pinned(t);
  const outside = tmp(t);
  const { actions } = run(home, { copilotHome: j(outside, 'copilot') });
  assert.ok(actions.some((a) => a.kind === 'json' && a.path === j(home, '.copilot', 'mcp-config.json')));
  assert.ok(!actions.some((a) => a.path.startsWith(outside + path.sep)));
});

test('#782: user entries in mcp-config.json survive, and --uninstall removes only lean entries', (t) => {
  const home = pinned(t);
  const file = j(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { mine: { command: 'my-server', args: ['--x'] } }, globalTools: ['write'] }, null, 2));
  const { actions } = run(home);
  const entries = apply(plan(actions, [home]), j(home, '.lean-backups'), home);
  const after = readJson(file);
  assert.deepEqual(after.mcpServers.mine, { command: 'my-server', args: ['--x'] });
  assert.deepEqual(after.globalTools, ['write']);
  assert.ok(after.mcpServers.serena);
  assert.ok(readJson(j(vscodeUserDir(home), 'mcp.json')).servers.serena, 'the Local harness file got the server too');

  undo(entries, [home]);
  const back = readJson(file);
  assert.deepEqual(back, { mcpServers: { mine: { command: 'my-server', args: ['--x'] } }, globalTools: ['write'] });
  assert.ok(!readJson(file).mcpServers.serena, 'the harness file keeps no lean entry');
  // The Local harness file uses `servers`, not `mcpServers`: check its own key shape (the host may have no Code folder).
  for (const p of profiles(home)) if (fs.existsSync(p)) assert.ok(!readJson(p).servers?.serena, `${p} keeps no lean entry`);
});

// The undo code that keeps `mcpServers` (the harness rejects a file without it) runs on recorded edits, so drive it here.
const keepEmptyEntry = (home, applied = []) => ({ path: j(home, '.copilot', 'mcp-config.json'), kind: 'json', created: true, backup: null, dirs: [], hash: 'a version lean no longer writes', applied, keepEmpty: [['mcpServers']] });

test('#782: undo of a file the user edited keeps their entries and drops lean’s', (t) => {
  const home = pinned(t);
  const file = j(home, '.copilot', 'mcp-config.json');
  assert.ok(!fs.existsSync(file));
  const entries = apply(plan(run(home).actions, [home]), j(home, '.lean-backups'), home);
  assert.deepEqual(Object.keys(readJson(file).mcpServers).sort(), ['playwright', 'serena']);
  // The user adds an entry after install, so their text no longer matches what lean wrote.
  const doc = readJson(file);
  doc.mcpServers.mine = { command: 'my-server', args: ['--x'] };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  undo([keepEmptyEntry(home, entries.find((e) => e.path === file).applied)], [home]);
  assert.ok(fs.existsSync(file), 'a file the user has must never be deleted');
  // The user entry keeps mcpServers non-empty, so this checks entry ownership, not keepEmpty (the next tests do).
  assert.deepEqual(readJson(file).mcpServers.mine, { command: 'my-server', args: ['--x'] }, 'the user entry stays');
  assert.ok(!readJson(file).mcpServers.serena && !readJson(file).mcpServers.playwright, 'lean’s entries are gone');
});

test('#782: undo of a file that existed only with an empty mcpServers keeps the file and its empty container', (t) => {
  const home = pinned(t);
  const file = j(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: {} }, null, 2));
  // A user-edited file takes the same steps as a lean-created one: take our entries back, then keep the container.
  const applied = [{ path: ['mcpServers', 'playwright'], value: { command: 'npx' }, mode: 'setIfAbsent', createdParents: [['mcpServers']] }];
  // Our entry was the container's only child, so the revert drops mcpServers: without keepEmpty this is an empty document.
  assert.deepEqual(JSON.parse(revertJsonEdits(fs.readFileSync(file, 'utf8'), applied)), {});
  undo([keepEmptyEntry(home, applied)], [home]);
  assert.ok(fs.existsSync(file), 'a file the user had must never be deleted');
  assert.deepEqual(readJson(file), { mcpServers: {} });
});

test('#782: --uninstall of a file lean created removes it, so HOME is as it was (#223)', (t) => {
  const home = pinned(t);
  const file = j(home, '.copilot', 'mcp-config.json');
  assert.ok(!fs.existsSync(file));
  const entries = apply(plan(run(home).actions, [home]), j(home, '.lean-backups'), home);
  assert.ok(readJson(file).mcpServers.serena);
  undo(entries, [home]);
  assert.ok(!fs.existsSync(file), 'the harness tolerates a missing mcp-config.json; a stray {} file would break roundtrip');
});

test('#782: VS Code ${env:NAME} becomes ${NAME} in mcp-config.json', () => {
  const core = { ...CORE, mcp: { ...CORE.mcp, serena: { ...CORE.mcp.serena, command: ['tool', 'start-mcp-server', '--env', '${env:HOME}', '--home', '${env:HOME}/x'] } } };
  const edit = copilotHarnessServers(core, ['serena'], null)[0];
  assert.deepEqual(edit.value, { command: 'tool', args: ['start-mcp-server', '--context', 'ide', '--env', '${HOME}', '--home', '${HOME}/x'] });
});

test('#782: --project writes .mcp.json (mcpServers, ${VAR}) and keeps .vscode/mcp.json', (t) => {
  const home = pinned(t);
  const dir = j(home, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(j(dir, '.mcp.json'), JSON.stringify({ mcpServers: { mine: { command: 'my-server' } } }, null, 2));
  const { actions } = projectPlan(ROOT, dir, { tools: ['serena'], network: { outbound: 'on' }, privacy: 'standard' });
  const project = actions.filter((a) => a.kind === 'json' && a.path === j(dir, '.mcp.json'));
  assert.equal(project.length, 1, 'one json action for .mcp.json');
  assert.ok(actions.some((a) => a.kind === 'json' && a.path === j(dir, '.vscode', 'mcp.json')));
  const entries = apply(plan(actions, [dir]), j(home, '.lean-backups'), home);
  const file = readJson(j(dir, '.mcp.json'));
  assert.ok(file.mcpServers.serena, 'mcpServers holds serena');
  assert.deepEqual(file.mcpServers.mine, { command: 'my-server' }, 'a team entry in .mcp.json stays');
  assert.equal(typeof file.mcpServers.serena.command, 'string');
  assert.doesNotMatch(fs.readFileSync(j(dir, '.mcp.json'), 'utf8'), /\$\{env:/);
  undo(entries, [home]);
  assert.deepEqual(readJson(j(dir, '.mcp.json')), { mcpServers: { mine: { command: 'my-server' } } });
  assert.ok(!fs.existsSync(j(dir, '.vscode', 'mcp.json')) || !readJson(j(dir, '.vscode', 'mcp.json')).servers?.serena);
});

test('#782: paths under the real home stay absolute on win32 (no ${HOME}: Windows has USERPROFILE)', () => {
  // Same call on Windows must not write ${HOME}: render with the platform swapped for the call.
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try {
    const home = os.homedir();
    const core = structuredClone(CORE);
    core.mcp['context-mode'].command = [j(home, '.local', 'node24', 'node'), j(home, '.local', 'node24', 'lib', 'node_modules', 'context-mode', 'cli.mjs'), 'server'];
    const edit = copilotHarnessServers(core, ['context-mode'], home)[0];
    assert.equal(edit.value.command, j(home, '.local', 'node24', 'node'));
    assert.doesNotMatch(JSON.stringify(edit.value), /\$\{HOME\}/);
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
});

test('#782: --doctor checks the profile mcp.json and the Copilot harness file, at COPILOT_HOME too', (t) => {
  const home = pinned(t);
  const copilot = j(home, 'custom-copilot', 'mcp-config.json');
  const local = j(vscodeUserDir(home), 'mcp.json');
  fs.mkdirSync(path.dirname(copilot), { recursive: true });
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const old = { type: 'stdio', command: 'C:\\<username>\\mine\\node.exe', args: ['old-entry.mjs', 'server'] };
  fs.writeFileSync(copilot, JSON.stringify({ mcpServers: { 'context-mode': old } }, null, 2));
  fs.writeFileSync(local, JSON.stringify({ servers: { 'context-mode': old } }, null, 2));

  const rows = doctorRows(home, j(home, 'custom-copilot'));
  const harness = rows.find((r) => r.item === 'copilot-harness mcp context-mode pin');
  const profile = rows.find((r) => r.item === 'vscode mcp context-mode pin');
  assert.ok(harness, `a pin row names the harness file: ${rows.map((r) => r.item).join(', ')}`);
  assert.ok(profile, `a pin row names the Local file: ${rows.map((r) => r.item).join(', ')}`);
  // tmp() is a realpath, so scrub the real home too: on macOS /var/../T is under it and homeRel shows the full path.
  const scrubbed = harness.detail.replaceAll(home, '<home>');
  assert.match(scrubbed, /custom-copilot[\\/]mcp-config\.json/, 'the harness row follows COPILOT_HOME');
  assert.match(profile.detail.replaceAll(home, '<home>'), /Code[\\/]User[\\/]mcp\.json/);
  assert.doesNotMatch(scrubbed, /\[\]/);
});

test('#782: --doctor reads a .mcp.json with lean servers in the current folder', (t) => {
  const home = pinned(t);
  const dir = j(home, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(j(dir, '.mcp.json'), JSON.stringify({ mcpServers: { serena: { command: 'uvx', args: ['old.mjs'] } } }, null, 2));
  const cwd = process.cwd();
  process.chdir(dir);
  let rows;
  try { rows = doctorRows(home); } finally { process.chdir(cwd); }
  const hit = rows.find((r) => r.item === 'copilot-harness-project mcp serena pin');
  assert.ok(hit, `a pin row names the project file: ${rows.map((r) => r.item).join(', ')}`);
  assert.match(hit.detail.replaceAll(home, '<home>'), /repo[\\/]\.mcp\.json/);
});

test('#782: --doctor keeps its rows when the install has no agent yet', (t) => {
  const home = pinned(t);
  const copilot = j(home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(copilot), { recursive: true });
  fs.writeFileSync(copilot, JSON.stringify({ mcpServers: { serena: { command: 'uvx', args: ['old.mjs'] } } }, null, 2));
  assert.ok(doctorRows(home).some((r) => r.item === 'copilot-harness mcp serena pin'));
});

test('#782: revertJsonEdits keeps a keepEmpty container it created, and drops it without keepEmpty', () => {
  const text = '{"mcpServers":{"serena":{"command":"x"}}}';
  const edit = { path: ['mcpServers', 'serena'], value: { command: 'x' }, previous: undefined, createdParents: [['mcpServers']] };
  assert.deepEqual(JSON.parse(revertJsonEdits(text, [{ ...edit, keepEmpty: [['mcpServers']] }])), { mcpServers: {} });
  assert.deepEqual(JSON.parse(revertJsonEdits(text, [edit])), {});
});

test('#782: a home with a trailing slash still becomes ${HOME}', { skip: process.platform === 'win32' && 'Windows keeps absolute paths (see the win32 test)' }, () => {
  // macOS TMPDIR ends with '/', so a HOME built from it can carry '//' or a trailing '/'; the joined paths never do.
  const home = os.homedir();
  const core = structuredClone(CORE);
  core.mcp['context-mode'].command = [j(home, '.local', 'node24', 'node'), 'server'];
  const edit = copilotHarnessServers(core, ['context-mode'], `${home}/`)[0];
  assert.equal(edit.value.command, '${HOME}/.local/node24/node');
});
