// #876: `--tools playwright` is the pinned CLI + skill for VS Code Copilot and Cursor too; the MCP server is `playwright-mcp`
// only, except in `--project` repo files, which run no commands. Adapters and the migration are read directly: no command runs.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCore } from '../scripts/lib/render.mjs';
import { vscodeServers, copilotHarnessServers, vscodeCopilotAdapter } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { cursorServers, cursorAdapter } from '../scripts/lib/adapters/cursor.mjs';
import { projectPlan } from '../scripts/lib/project.mjs';
import { CLI_AGENTS, migratePlaywrightMcp, sharesSkill, skillCommand, skillFile } from '../scripts/lib/playwright-cli.mjs';
import { revertJsonEdits, revertToolEdits, sha, undo } from '../scripts/lib/fsops.mjs';
import { mcpEditOwner } from '../scripts/lib/remove-edits.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const names = (edits) => edits.map((e) => e.path.at(-1)).sort();
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-876-'));
const OPTS = { privacy: 'standard', network: { outbound: 'on' } };

test('#876 playwright writes no VS Code or Cursor server; playwright-mcp does', () => {
  assert.deepEqual(names(vscodeServers(CORE, ['serena', 'playwright'])), ['serena']);
  assert.deepEqual(names(copilotHarnessServers(CORE, ['serena', 'playwright'], null)), ['serena']);
  assert.deepEqual(names(cursorServers(CORE, ['serena', 'playwright'])), ['serena']);
  for (const tools of [['playwright-mcp'], ['playwright', 'playwright-mcp']]) {
    assert.deepEqual(names(vscodeServers(CORE, tools)), ['playwright'], tools.join(','));
    assert.deepEqual(names(cursorServers(CORE, tools)), ['playwright'], tools.join(','));
    // The entry is the opt-in tool's, so --remove-tools playwright-mcp takes it.
    assert.equal(vscodeServers(CORE, tools)[0].tool, 'playwright-mcp');
  }
  // The extension mode for these agents is still its MCP server (#843: the CLI attach is Claude Code and Antigravity only).
  assert.deepEqual(names(cursorServers(CORE, ['playwright-extension'])), ['playwright-extension']);
});

test('#876 a --project repo keeps the playwright server, since it runs no commands', () => {
  const dir = home();
  const { actions } = projectPlan(ROOT, dir, { tools: ['playwright'], network: { outbound: 'on' }, privacy: 'standard' });
  for (const file of [path.join('.vscode', 'mcp.json'), '.mcp.json', path.join('.cursor', 'mcp.json')]) {
    const a = actions.find((x) => x.kind === 'json' && x.path === path.join(dir, file));
    assert.ok(a?.edits.some((e) => e.path.at(-1) === 'playwright'), `${file} has the playwright server`);
  }
});

test('#876 the VS Code and Cursor adapters plan the playwright-cli skill into the shared ~/.agents/skills', () => {
  const h = home();
  const vs = vscodeCopilotAdapter({ home: h, core: CORE, profile: null, opts: { ...OPTS, tools: ['playwright'] }, rules: '' });
  const cu = cursorAdapter({ home: h, core: CORE, opts: { ...OPTS, tools: ['playwright'] } });
  for (const [list, id] of [[vs.commands, 'github-copilot'], [cu.commands, 'cursor']]) {
    const c = list.find((x) => x.desc === `playwright-cli skill for ${id}`);
    assert.ok(c, `${id}: a skill step`);
    assert.deepEqual(c.run[0].slice(-6), ['--skill', 'playwright-cli', '-a', id, '-g', '-y']);
    assert.match(c.undo[0].join(' '), new RegExp(`remove playwright-cli -a ${id} -g -y$`));
  }
  assert.ok(CLI_AGENTS.includes('vscode-copilot') && CLI_AGENTS.includes('cursor'));
  // `skills 1.11.0 add ... -a github-copilot -g` and `-a cursor -g` write ~/.agents/skills (throwaway HOME, 2026-12-23).
  for (const agent of ['vscode-copilot', 'cursor']) assert.equal(skillFile(h, agent), skillFile(h, 'opencode-v2'));
  assert.equal(sharesSkill('vscode-copilot', 'opencode-v2'), true);
  assert.equal(sharesSkill('cursor', 'claude'), false);
  assert.equal(sharesSkill('cursor', 'cursor'), false, 'an agent does not share with itself');
});

test('#876 a copy OpenCode\'s lean step installed is lean\'s for VS Code too, and a user\'s own copy is kept', () => {
  const h = home();
  // OpenCode's step as an earlier run planned it, before its copy was on disk.
  const oc = skillCommand({ agent: 'opencode-v2', home: h });
  const file = skillFile(h, 'opencode-v2');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# playwright-cli\n');
  const log = console.log;
  const said = [];
  console.log = (l) => said.push(l);
  try {
    // OpenCode's record from an earlier run: the folder VS Code would write is that same copy.
    assert.ok(skillCommand({ agent: 'vscode-copilot', home: h, prior: [{ desc: oc.desc, undo: oc.undo }] }), 'planned, not kept as the user\'s');
    // No record at all: the folder is the user's.
    assert.equal(skillCommand({ agent: 'cursor', home: h, prior: [] }), null);
  } finally { console.log = log; }
  assert.match(said.join('\n'), /Kept your existing playwright-cli skill for cursor/);
});

test('#876 --update moves lean\'s VS Code and Cursor playwright entry, keeps a changed one, and only for selected agents', () => {
  const h = home();
  const server = CORE.mcp.playwright;
  const vscodeFile = path.join(h, '.copilot', 'mcp-config.json');
  const cursorFile = path.join(h, '.cursor', 'mcp.json');
  const projectFile = path.join(h, 'repo', '.cursor', 'mcp.json');
  const value = { command: server.command[0], args: server.command.slice(1) };
  // As 2.7/2.8 recorded them: the `playwright` slot tagged with the playwright-mcp tool (vscodeServers/cursorServers).
  const rec = (fp, v) => ({ path: fp, kind: 'json', created: true, backup: null, dirs: [], applied: [{ path: ['mcpServers', 'playwright'], value: v, mode: 'setIfAbsent', tool: 'playwright-mcp' }] });
  const write = (fp, v) => { fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, JSON.stringify({ mcpServers: { playwright: v } })); };
  write(vscodeFile, value);
  write(cursorFile, { ...value, args: ['my', 'own'] });
  write(projectFile, value);
  const files = [rec(vscodeFile, value), rec(cursorFile, value), rec(projectFile, value)];
  const go = (agents) => migratePlaywrightMcp({
    files, home: h, agents, dryRun: true,
    read: (f) => fs.readFileSync(f, 'utf8'),
    revert: (fs2, f) => revertToolEdits(fs2, f, ['playwright-mcp'], { toolOf: mcpEditOwner, dryRun: true }),
  });
  const both = go(['vscode-copilot', 'cursor']);
  assert.deepEqual(both.gone, [vscodeFile], 'lean\'s unchanged VS Code entry goes');
  assert.deepEqual(both.kept, [cursorFile], 'the Cursor entry the user changed stays and is reported');
  assert.ok(both.files.some((f) => f.path === projectFile), 'a --project repo file is never touched');
  // Neither agent selected in this run: their files stay as they are.
  const none = go(['opencode-v2']);
  assert.deepEqual([none.gone, none.kept], [[], []]);
});

test('#876 a user-changed tagged VS Code or Cursor entry --update keeps survives --uninstall; lean\'s unchanged one goes', () => {
  const h = home();
  const server = CORE.mcp.playwright;
  const value = { command: server.command[0], args: server.command.slice(1) };
  const vscodeFile = path.join(h, 'AppData', 'Roaming', 'Code', 'User', 'mcp.json');
  const cursorFile = path.join(h, '.cursor', 'mcp.json');
  const harnessFile = path.join(h, '.copilot', 'mcp-config.json');
  const slots = [[vscodeFile, 'servers'], [cursorFile, 'mcpServers'], [harnessFile, 'mcpServers']];
  // As 2.7/2.8 wrote and recorded them: a created file whose `playwright` slot is tagged with the playwright-mcp tool.
  const files = slots.map(([fp, key]) => {
    const text = JSON.stringify({ [key]: { playwright: value } }, null, 2);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, text);
    return { path: fp, kind: 'json', created: true, backup: null, dirs: [], hash: sha(text), applied: [{ path: [key, 'playwright'], value, mode: 'setIfAbsent', tool: 'playwright-mcp' }] };
  });
  // The user adds `env` to the VS Code and Cursor entries; the harness entry stays lean's.
  const mine = { ...value, env: { MY_VAR: '1' } };
  for (const [fp, key] of slots.slice(0, 2)) fs.writeFileSync(fp, JSON.stringify({ [key]: { playwright: mine } }, null, 2));
  const read = (fp) => (fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : null);
  const r = migratePlaywrightMcp({
    files, home: h, agents: ['vscode-copilot', 'cursor'], read,
    revert: (fs2, f) => revertToolEdits(fs2, f, ['playwright-mcp'], { toolOf: mcpEditOwner, roots: [h] }),
  });
  assert.deepEqual(r.gone, [harnessFile]);
  assert.deepEqual(r.kept.sort(), [cursorFile, vscodeFile].sort());
  // Each kept record says so itself, so any revert of it (fsops revertJsonEdits) leaves the user's entry.
  for (const [fp, key] of slots.slice(0, 2)) {
    const rec = r.files.find((f) => f.path === fp);
    assert.deepEqual(JSON.parse(revertJsonEdits(read(fp), rec.applied))[key].playwright, mine, `${fp} keeps the user's entry`);
  }
  undo(r.files, [h]);
  for (const [fp, key] of slots.slice(0, 2)) assert.deepEqual(JSON.parse(read(fp))[key].playwright, mine, `--uninstall keeps ${fp}`);
  assert.equal(JSON.parse(read(harnessFile) ?? '{}').mcpServers?.playwright, undefined, 'lean\'s unchanged entry is removed');
});
