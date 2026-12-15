// End-to-end tests of the engine in a temporary HOME. External commands are never run (--no-exec).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { parse } from 'jsonc-parser';
import { applyJsonEdits, revertJsonEdits, plan as planActions, apply as applyActions, undo as undoActions } from '../scripts/lib/fsops.mjs';
import { releaseNotes } from '../scripts/release.mjs';
import { prereqFor, antigravityPrereqs, bunInstall, bunPathCommand } from '../scripts/lib/system.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { detectTerminals, terminalCommands, gitBashActions, stillNeeded, shellNotice, gitBashPath } from '../scripts/lib/terminals.mjs';
import { vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { shellEdit } from '../scripts/lib/adapters/opencode-v2.mjs';
import { npmSpec, PINS } from '../scripts/lib/pins.mjs';
import { resolveWindowsContextMode } from '../scripts/lib/node-runtime.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { leanTeamCommands } from '../scripts/lib/lean-team.mjs';
import { egmCommands } from '../scripts/lib/egm.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--profile', 'github-copilot'];

// The host Node must not decide whether Context Mode is planned (it needs Node 24.15+); child engines inherit this.
process.env.LEAN_AGENTS_NODE ??= TOOL_NODE;
// The Claude adapter respects an exported DISABLE_AUTOUPDATER (#284); a developer shell must not change what these tests expect.
delete process.env.DISABLE_AUTOUPDATER;

function lean(home, args, env = hermeticEnv(home)) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout;
}

function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p).split(path.sep).join('/')] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

function userHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{\n  // mine\n  "model": "opus",\n  "env": { "FOO": "1" }\n}\n');
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '# My rules\n');
  fs.writeFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), '{\n  // keep me\n  "theme": "dark",\n  "instructions": ["mine.md"],\n}\n');
  return home;
}

test('dry run changes nothing', () => {
  const home = userHome();
  const before = snapshot(home);
  const out = lean(home, [...ALL, '--dry-run']);
  assert.match(out, /Dry run: nothing was changed/);
  assert.deepEqual(snapshot(home), before);
});

test('install keeps user values and comments, and is idempotent', () => {
  const home = userHome();
  lean(home, ALL);
  const settings = fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8');
  assert.match(settings, /\/\/ mine/);
  const s = parse(settings);
  assert.equal(s.model, 'opus', 'user model must be kept');
  assert.equal(s.env.FOO, '1');
  assert.equal(s.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE, '80');
  assert.equal(s.env.DISABLE_TELEMETRY, '1');

  const ocText = fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8');
  assert.match(ocText, /\/\/ keep me/);
  const oc = parse(ocText, [], { allowTrailingComma: true });
  assert.deepEqual(oc.instructions[0], 'mine.md');
  assert.ok(oc.instructions[1].endsWith('lean-agents/AGENTS.md'));
  assert.equal(oc.agents.plan.model, 'github-copilot/claude-opus-5.5');
  assert.ok(oc.mcp.servers.serena && oc.mcp.servers.playwright && oc.mcp.servers['context-mode']);
  assert.equal(oc.share, 'disabled');

  assert.match(fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8'), /^# My rules\n[\s\S]*lean-agents:start/);
  assert.match(fs.readFileSync(path.join(home, '.claude', 'agents', 'explore.md'), 'utf8'), /model: haiku/);
  assert.match(fs.readFileSync(path.join(home, '.config', 'opencode', 'agents', 'planner.md'), 'utf8'), /model: github-copilot\/claude-opus-5\.5/);

  const after = snapshot(home);
  const plan = lean(home, ['--update', '--yes', '--no-exec', '--dry-run']);
  assert.doesNotMatch(plan, /^\s+(create|modify)\s/m, 'second run must change nothing');
  assert.deepEqual(snapshot(home), after);
});

test('uninstall restores untouched files and removes only our keys from edited ones', () => {
  const home = userHome();
  const before = snapshot(home);
  lean(home, ALL);
  const oc = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  fs.writeFileSync(oc, fs.readFileSync(oc, 'utf8').replace('"theme": "dark",', '"theme": "dark",\n  "later": true,'));
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const now = snapshot(home);
  for (const f of ['.claude/settings.json', '.claude/CLAUDE.md']) assert.equal(now[f], before[f], f);
  // Edited after install: only our keys are removed (array formatting may change).
  const edited = now['.config/opencode/opencode.jsonc'];
  assert.match(edited, /\/\/ keep me/);
  assert.deepEqual(parse(edited, [], { allowTrailingComma: true }), { theme: 'dark', later: true, instructions: ['mine.md'] });
  const left = Object.keys(now).filter((f) => !f.startsWith('.config/lean-agents/'));
  assert.deepEqual(left.sort(), Object.keys(before).sort(), 'no files may be left behind');
});

test('--uninstall --dry-run lists what it undoes without running commands', () => {
  const home = userHome();
  lean(home, ALL);
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  state.commands = [
    { desc: 'do something', undo: ['echo 1'] },
    { desc: 'do another thing', agent: 'claude', undo: ['echo 2'] },
    { desc: 'do without undo', undo: [] },
  ];
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

  const out = lean(home, ['--uninstall', '--yes', '--no-exec', '--dry-run']);
  assert.match(out, /This restores \d+ files and undoes 2 commands\./);
  assert.match(out, /- undo: do another thing \(claude\)/);
  assert.match(out, /- undo: do something/);
  assert.doesNotMatch(out, /do without undo/);
  assert.match(out, /Nothing changed\./);
});

test('uninstall runs harness undos after plugin and MCP undos', () => {
  const home = userHome();
  lean(home, ALL);
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  state.commands = [
    { desc: 'remove Claude MCP', undo: [['claude', 'mcp', 'remove', 'example']] },
    { desc: 'install Claude harness', harness: 'claude', undo: [['npm', 'rm', '-g', 'claude']] },
  ];
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const out = lean(home, ['--uninstall', '--yes', '--no-exec', '--dry-run']);
  assert.ok(out.indexOf('remove Claude MCP') < out.indexOf('install Claude harness'));
});

test('existing unmanaged agent files are not overwritten', () => {
  const home = userHome();
  fs.mkdirSync(path.join(home, '.claude', 'agents'));
  fs.writeFileSync(path.join(home, '.claude', 'agents', 'review.md'), 'my own reviewer\n');
  const out = lean(home, ALL);
  assert.match(out, /skip\s+~[\\/]\.claude[\\/]agents[\\/]review\.md/);
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'agents', 'review.md'), 'utf8'), 'my own reviewer\n');
});

test('rules mention only installed tools and honor the language', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--no-tools', '--lang', 'es', '--privacy', 'standard']);
  const rules = fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8');
  assert.match(rules, /Responde siempre en español/);
  assert.doesNotMatch(rules, /Serena|Context Mode|Playwright|ToolSearch|\{\{/);
});

test('core rules keep the full safety, subagent and explain wording', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--no-tools', '--lang', 'en', '--privacy', 'standard']);
  const rules = fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8');
  for (const text of [
    'Global rules for every project; project rules win.',
    'Never read, print, copy or log secrets',
    'passwords, auth files',
    'Ask before anything irreversible',
    'push, deploy, migrations, mass deletes, overwrites',
    'Back up system/user config before edits',
    'need explicit security review',
    'if you could not verify, say so',
    'only when asked or justified',
    'say so when a simpler path exists, before doing it',
    'do not handle impossible cases',
    'Terse Caveman style',
    'remove only your orphans',
    'each change traces to task',
    'explore (search)',
    'research (docs/web)',
    'review last',
    'no filler/apologies',
    'one-line why for non-obvious decisions',
    'change: what, where file:line, how to verify',
    'name anything unclear',
    'did, verified (command/result), pending',
    'at most one next step',
    'brief, skimmable',
    'Checks: Prefer lint/tests/hooks over prose; make repeated corrections deterministic checks',
  ]) assert.ok(rules.includes(text), text);
  const core = fs.readFileSync(path.join(ROOT, 'core', 'AGENTS.md'), 'utf8');
  for (const placeholder of ['{{LANG_RULE}}', '{{SERENA_HINT}}', '{{TOOL_RULES}}']) assert.ok(core.includes(placeholder), placeholder);
  assert.ok(Buffer.byteLength(core) <= 1800, 'core/AGENTS.md stays within the 1,800-byte limit');
});

test('AGENTS.es.md mirrors the English rules line for line, placeholders included', () => {
  const lines = (name) => fs.readFileSync(path.join(ROOT, 'core', name), 'utf8').trimEnd().split('\n');
  const en = lines('AGENTS.md');
  const es = lines('AGENTS.es.md');
  const slots = (rows) => rows.flatMap((line, i) => (line.match(/\{\{\w+\}\}/g) ?? []).map((p) => `${i}:${p}`));
  assert.equal(es.length, en.length, 'one Spanish line per English rule');
  assert.deepEqual(slots(es), slots(en), 'placeholders sit on the same lines');
  assert.match(en.find((line) => line.startsWith('Checks:')) ?? '', /^Checks:/);
  assert.match(es.find((line) => line.startsWith('Comprobaciones:')) ?? '', /^Comprobaciones:/);
  const seguridad = es.find((line) => line.startsWith('Seguridad:')) ?? '';
  for (const word of ['secretos', 'irreversible', 'revisión de seguridad']) {
    assert.ok(seguridad.includes(word), `Seguridad line keeps "${word}"`);
  }
  assert.ok(fs.statSync(path.join(ROOT, 'core', 'AGENTS.es.md')).size <= 2200, 'core/AGENTS.es.md stays within the 2,200-byte limit');
});

test('rules say when to use each installed tool', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'playwright', '--lang', 'en', '--privacy', 'standard']);
  const rules = fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8');
  for (const text of ['ctx_batch', 'ctx_execute', 'ctx_index', 'ctx_search', 'Playwright', 'ToolSearch']) assert.ok(rules.includes(text), text);
  assert.doesNotMatch(rules, /Serena|\{\{/);
});

test('unknown tools are rejected and --all-tools includes active optional tools', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const base = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--privacy', 'standard', '--lang', 'en', '--profile', 'github-copilot'];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...base, '--tools', 'playwrite'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown tools: playwrite/);
  lean(home, [...base, '--all-tools']);
  const { tools } = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8')).options;
  assert.ok(tools.includes('playwright') && tools.includes('serena') && tools.includes('copilot-usage'));
});

test('json edits round-trip', () => {
  const original = '{\n  // c\n  "a": 1\n}\n';
  const edits = [
    { path: ['b', 'c'], value: 2, mode: 'setIfAbsent', createdParents: [['b']] },
    { path: ['list'], value: 'x', mode: 'arrayAdd', createdParents: [['list']] },
  ];
  const { text, applied } = applyJsonEdits(original, edits);
  assert.deepEqual(parse(text), { a: 1, b: { c: 2 }, list: ['x'] });
  assert.equal(revertJsonEdits(text, applied), original);
});

test('XDG_CONFIG_HOME inside --home moves the OpenCode config', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const xdg = path.join(home, 'xdg');
  lean(home, [...ALL, '--agents', 'opencode-v2'], { ...process.env, XDG_CONFIG_HOME: xdg });
  assert.ok(fs.existsSync(path.join(xdg, 'opencode', 'opencode.jsonc')));
  assert.ok(fs.existsSync(path.join(xdg, 'opencode', 'agents', 'planner.md')));
  assert.ok(!fs.existsSync(path.join(home, '.config', 'opencode')));
});

test('XDG_CONFIG_HOME outside --home is ignored, so a test run cannot escape', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-outside-'));
  lean(home, [...ALL, '--agents', 'opencode-v2'], { ...process.env, XDG_CONFIG_HOME: outside });
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.ok(fs.existsSync(path.join(home, '.config', 'opencode', 'opencode.jsonc')));
});

test('a failed install command exits 1 and still records state', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  fs.writeFileSync(path.join(bin, 'rtk'), '#!/bin/sh\n[ "$1" = "--version" ] && echo "rtk 1.3.0" && exit 0\nexit 1\n', { mode: 0o755 });
  const args = ['--yes', '--agents', 'opencode-v2', '--tools', 'rtk', '--no-gh', '--no-bun', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: { ...hermeticEnv(home), PATH: `${bin}${path.delimiter}${hermeticEnv(home).PATH}` } });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /2 step\(s\) failed/);
  assert.ok(fs.existsSync(path.join(home, '.config', 'lean-agents', 'state.json')));
});

test('--doctor does not flag a file our own commands edited; user edits still show (#470)', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const settings = path.join(home, '.claude', 'settings.json');
  const before = '{"model":"opus","myKey":1}\n';
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, before);
  // rtk init adds a hooks key to the existing file
  fs.writeFileSync(path.join(bin, 'rtk'), `#!/bin/sh\n[ "$1" = "--version" ] && echo "rtk 9.0.0" && exit 0\necho '{"model":"opus","myKey":1,"hooks":{}}' > "${settings}"\n`, { mode: 0o755 });
  for (const name of ['claude', 'npx', 'context-mode']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env, PATH: bin };
  const main = path.join(ROOT, 'scripts', 'lean.mjs');
  const inst = spawnSync(process.execPath, [main, '--home', home, '--yes', '--agents', 'claude', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'], { encoding: 'utf8', env });
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);
  assert.match(fs.readFileSync(settings, 'utf8'), /"hooks"/);
  const row = () => spawnSync(process.execPath, [main, '--home', home, '--doctor'], { encoding: 'utf8', env }).stdout.split('\n').find((l) => l.includes('settings.json'));
  assert.doesNotMatch(row(), /edited since install/);
  const un = spawnSync(process.execPath, [main, '--home', home, '--uninstall', '--yes'], { encoding: 'utf8', env });
  assert.equal(un.status, 0, un.stdout + un.stderr);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
  // second case: a user edit after install still shows
  const inst2 = spawnSync(process.execPath, [main, '--home', home, '--yes', '--agents', 'claude', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'], { encoding: 'utf8', env });
  assert.equal(inst2.status, 0, inst2.stdout + inst2.stderr);
  fs.writeFileSync(settings, '{"mine":1}\n');
  assert.match(row(), /edited since install/);
});

test('--update replaces a stale settings.json hash from before #470; a user key still shows (#492)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, '{"model":"opus"}\n');
  const env = { PATH: process.env.PATH, NVM_DIR: path.join(home, '.nvm'), HOME: home, LEAN_AGENTS_NODE: TOOL_NODE };
  const main = path.join(ROOT, 'scripts', 'lean.mjs');
  const run = (...args) => spawnSync(process.execPath, [main, '--home', home, ...args], { encoding: 'utf8', env });
  const setup = ['--no-exec', '--yes', '--agents', 'claude', '--tools', 'context-mode', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
  const inst = run(...setup);
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);

  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const f of state.files) if (f.path === settings) { delete f.userHash; delete f.ignore; }
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const before = parse(fs.readFileSync(settings, 'utf8'));
  before.enabledPlugins = { 'context-mode@context-mode': true };
  before.extraKnownMarketplaces = {
    'context-mode': { source: { source: 'github', repo: 'mksglu/context-mode', ref: PINS['context-mode-plugin'].version } },
  };
  fs.writeFileSync(settings, `${JSON.stringify(before, null, 2)}\n`);
  const row = () => run('--doctor', '--no-exec').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
  assert.match(row(), /edited since install/, 'the stale hash must show before --update');

  const upd = run('--update', '--no-exec', '--yes');
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.doesNotMatch(row(), /edited since install/);

  const after = parse(fs.readFileSync(settings, 'utf8'));
  after.myOwnKey = 1;
  fs.writeFileSync(settings, `${JSON.stringify(after, null, 2)}\n`);
  assert.match(row(), /edited since install/);
});

test('--update refreshes the user hash only when the file is exactly lean-agents\' JSON plus plugin keys (#492)', () => {
  const main = path.join(ROOT, 'scripts', 'lean.mjs');
  const plugins = {
    enabledPlugins: { 'context-mode@context-mode': true },
    extraKnownMarketplaces: {
      'context-mode': { source: { source: 'github', repo: 'mksglu/context-mode', ref: PINS['context-mode-plugin'].version } },
    },
  };
  const setup = () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, '{"model":"opus"}\n');
    const env = { PATH: process.env.PATH, NVM_DIR: path.join(home, '.nvm'), HOME: home, LEAN_AGENTS_NODE: TOOL_NODE };
    const run = (...args) => spawnSync(process.execPath, [main, '--home', home, ...args], { encoding: 'utf8', env });
    const inst = run('--no-exec', '--yes', '--agents', 'claude', '--tools', 'context-mode', '--privacy', 'standard', '--lang', 'en', '--profile', 'none');
    assert.equal(inst.status, 0, inst.stdout + inst.stderr);
    const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    for (const f of state.files) if (f.path === settings) { delete f.userHash; delete f.ignore; }
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    const write = (extra = {}) => {
      const j = parse(fs.readFileSync(settings, 'utf8'));
      Object.assign(j, { enabledPlugins: plugins.enabledPlugins, extraKnownMarketplaces: plugins.extraKnownMarketplaces }, extra);
      fs.writeFileSync(settings, `${JSON.stringify(j, null, 2)}\n`);
      return j;
    };
    const row = () => run('--doctor', '--no-exec').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
    const update = () => {
      const r = run('--update', '--no-exec', '--yes');
      assert.equal(r.status, 0, r.stdout + r.stderr);
    };
    return { home, settings, run, write, row, update };
  };

  const a = setup();
  a.write({ myOwnKey: 1 });
  assert.match(a.row(), /edited since install/, 'the stale hash shows before --update');
  a.update();
  assert.match(a.row(), /edited since install/, 'a user key before --update still shows edited');

  const b = setup();
  b.write({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }] } });
  b.update();
  assert.match(b.row(), /edited since install/, 'a user hook before --update still shows edited');

  const c = setup();
  const cj = c.write();
  cj.extraKnownMarketplaces['context-mode'].source.repo = 'someone/other';
  fs.writeFileSync(c.settings, `${JSON.stringify(cj, null, 2)}\n`);
  c.update();
  assert.match(c.row(), /edited since install/, 'a changed marketplace repo still shows edited');
});

test('--update ignores plugin keys from an earlier install, even without --terminal (#492)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, '{"model":"opus"}\n');
  const env = { PATH: process.env.PATH, NVM_DIR: path.join(home, '.nvm'), HOME: home };
  const main = path.join(ROOT, 'scripts', 'lean.mjs');
  const run = (...args) => spawnSync(process.execPath, [main, '--home', home, ...args], { encoding: 'utf8', env });
  const inst = run('--no-exec', '--yes', '--agents', 'claude', '--no-tools', '--privacy', 'standard', '--lang', 'en', '--profile', 'none');
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);

  // The 1.2.1 state knows the warp plugin command, but this --update has no --terminal.
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  state.commands = [{ tool: 'warp', desc: 'Warp plugin for Claude Code (needs jq)', ok: true, run: [['claude', 'plugin', 'marketplace', 'add', 'warpdotdev/claude-code-warp'], ['claude', 'plugin', 'install', 'warp@claude-code-warp']], undo: [['claude', 'plugin', 'uninstall', 'warp@claude-code-warp']] }];
  for (const f of state.files) if (f.path === settings) { delete f.userHash; delete f.ignore; }
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const before = parse(fs.readFileSync(settings, 'utf8'));
  before.enabledPlugins = { 'warp@claude-code-warp': true };
  before.extraKnownMarketplaces = { 'claude-code-warp': { source: { source: 'github', repo: 'warpdotdev/claude-code-warp' } } };
  fs.writeFileSync(settings, `${JSON.stringify(before, null, 2)}\n`);
  const row = () => run('--doctor').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
  assert.match(row(), /edited since install/, 'the stale hash shows before --update');

  const upd = run('--update', '--no-exec', '--yes');
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.doesNotMatch(row(), /edited since install/, 'the warp keys from the prior install clear to ok');
});

test('the Antigravity RTK step is described as a rules file (#784)', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  fs.writeFileSync(path.join(bin, 'rtk'), '#!/bin/sh\necho "rtk 1.2.1"\n', { mode: 0o755 });
  const args = ['--yes', '--dry-run', '--json', '--agents', 'antigravity', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
  // The stub bin shadows the tool shims; the helper's own folder keeps the run's node and npm reachable.
  const env = { ...hermeticEnv(home), PATH: `${bin}${path.delimiter}${hermeticEnv(home).PATH}` };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const step = JSON.parse(r.stdout).commands.find((c) => c.run.some((a) => a[0] === 'rtk'));
  assert.ok(step);
  assert.equal(step.desc, 'RTK rules file for Antigravity');
  assert.deepEqual(step.run, [['rtk', 'init', '-g', '--agent', 'antigravity']]);
});

test('an rtk older than the pinned min skips the rtk steps and says how to update (#467)', { skip: process.platform === 'win32' }, () => {
  const run = (v) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
    fs.writeFileSync(path.join(bin, 'rtk'), `#!/bin/sh\necho "rtk ${v}"\n`, { mode: 0o755 });
    const args = ['--yes', '--dry-run', '--json', '--agents', 'opencode-v2', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
    // The stub bin shadows the tool shims; the helper's own folder keeps the run's node and npm reachable.
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: { ...hermeticEnv(home), PATH: `${bin}${path.delimiter}${hermeticEnv(home).PATH}` } });
    assert.equal(r.status, 0, r.stderr);
    return { rtkSteps: JSON.parse(r.stdout).commands.filter((c) => c.run.some((a) => a[0] === 'rtk')).length, err: r.stderr };
  };
  const old = run('0.42.0');
  assert.equal(old.rtkSteps, 0);
  assert.match(old.err, /rtk 0\.42\.0 \(\S+rtk\) is older than v1\.2\.0.*skipped 1 RTK steps/);
  const ok = run('1.2.0');
  assert.ok(ok.rtkSteps > 0);
  assert.doesNotMatch(ok.err, /older than/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  fs.writeFileSync(path.join(bin, 'rtk'), '#!/bin/sh\necho "rtk 0.42.0"\n', { mode: 0o755 });
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none']);
  const doc = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--doctor'], { encoding: 'utf8', env: { ...hermeticEnv(home), PATH: `${bin}${path.delimiter}${hermeticEnv(home).PATH}` } });
  assert.match(doc.stdout, /rtk on PATH.*0\.42\.0, older than v1\.2\.0/);
});

test('winget installs accept agreements, or they stop at a prompt without a TTY', () => {
  for (const tool of ['rtk', 'serena']) assert.ok(prereqFor(tool, 'winget').install[0].includes('--accept-package-agreements'));
});

const NEW = ['--yes', '--no-exec', '--agents', 'antigravity', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--profile', 'none'];

test('Antigravity: files, kept user values, full uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const gemini = path.join(home, '.gemini', 'config');
  fs.mkdirSync(gemini, { recursive: true });
  fs.writeFileSync(path.join(gemini, 'mcp_config.json'), '{\n  // keep me\n  "mcpServers": {}\n}\n');
  const before = snapshot(home);
  lean(home, NEW);

  assert.match(fs.readFileSync(path.join(gemini, 'rules', 'lean-agents.md'), 'utf8'), /managed by lean-agents/);
  const agy = fs.readFileSync(path.join(gemini, 'agents', 'planner.md'), 'utf8');
  assert.match(agy, /^subagent: true$/m);
  assert.match(agy, /^model: pro$/m);
  const agyMcp = parse(fs.readFileSync(path.join(gemini, 'mcp_config.json'), 'utf8'));
  assert.equal(agyMcp.mcpServers.playwright.command, 'npx');
  assert.equal(agyMcp.mcpServers.playwright.type, undefined);

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);
});

test('--all-tools leaves out opt-in and experimental tools; --tools adds them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const all = lean(home, [...NEW, '--dry-run']);
  assert.ok(!/tools: .*(playwright-extension|ponytail|i-have-adhd)/.test(all));
  assert.match(all, /tools: .*serena/);
  const some = lean(home, [...NEW, '--dry-run', '--tools', 'playwright-extension,ponytail']);
  assert.match(some, /tools: .*playwright-extension/);
  assert.match(some, /tools: .*ponytail/);
});

test('--no-core installs only the listed tools, and --update keeps it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const base = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--no-core', '--tools', 'playwright-extension', '--lang', 'en', '--profile', 'none'];
  const plan = lean(home, [...base, '--dry-run']);
  assert.match(plan, /tools: playwright-extension \|/);
  assert.ok(!/rtk init|context-mode/.test(plan));
  lean(home, base);
  const servers = () => Object.keys(JSON.parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8')).mcp.servers);
  assert.deepEqual(servers(), ['playwright-extension']);
  lean(home, ['--update', '--yes', '--no-exec']);
  assert.deepEqual(servers(), ['playwright-extension']);  // A core install updated with --no-core drops RTK and Context Mode from the saved tools.
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(other, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'playwright', '--lang', 'en', '--profile', 'none']);
  assert.match(lean(other, ['--update', '--no-core', '--yes', '--no-exec', '--dry-run']), /tools: playwright \|/);
});

test('--update --dry-run --no-exec runs no version probe and survives an unreadable agents.json', { skip: process.platform === 'win32' && 'sh stubs' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'playwright', '--lang', 'en', '--profile', 'none']);
  fs.writeFileSync(path.join(home, '.config', 'lean-agents', 'agents.json'), '{ not json');
  const bin = path.join(home, 'stubs');
  fs.mkdirSync(bin);
  for (const n of ['claude', 'opencode', 'copilot']) fs.writeFileSync(path.join(bin, n), `#!/bin/sh\ntouch "${path.join(home, `probed-${n}`)}"\necho 9.9.9\n`, { mode: 0o755 });
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: home, NVM_DIR: path.join(home, '.nvm'), LEAN_AGENTS_NODE: process.env.LEAN_AGENTS_NODE };
  lean(home, ['--update', '--yes', '--no-exec', '--dry-run'], env);
  assert.deepEqual(fs.readdirSync(home).filter((n) => n.startsWith('probed-')), []);
});

test('Context Mode v2: Antigravity skips with a note', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const out = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'antigravity', '--tools', 'context-mode', '--lang', 'en']);
  assert.match(out, /no Antigravity agent id in v2\.2\.11/);
  assert.ok(!/plugin install/.test(out));
});

test('--doctor reports a skipped Context Mode as a note, not an error', () => {
  const state = { version: 'test', options: { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard' }, files: [], commands: [] };
  const rows = [];
  const log = console.log;
  console.log = (line) => rows.push(String(line));
  let ok;
  try { ok = doctor({ home: os.tmpdir(), state, exec: false, nodeVersion: '22.23.4' }); } finally { console.log = log; }
  assert.ok(ok, 'a note does not fail the doctor');
  assert.ok(rows.some((r) => /^note\s+context-mode\s+context-mode needs Node >=24\.15\.0, found 22\.23\.4: skipped\. Install nvm or Node 24\.15\+, then run --update/.test(r)));
});

// A fake nvm (nvm.sh plus Node folders; nothing is executed) so no test reads or changes a real nvm.
// It lives inside the target home: the engine ignores an NVM_DIR outside it.
function fakeNvm(versions, home) {
  const dir = path.join(home, 'nvm');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'nvm.sh'), '');
  for (const v of versions) {
    fs.mkdirSync(path.join(dir, 'versions', 'node', `v${v}`, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'versions', 'node', `v${v}`, 'bin', 'node'), '');
  }
  return dir;
}
// An empty NVM_HOME hides a real nvm-windows, which the engine scans wherever it lives.
const oldNode = (nvm, extra = {}) => ({ ...process.env, LEAN_AGENTS_NODE: '22.20.0', NVM_DIR: nvm, NVM_HOME: '', ...extra });

test('the engine drops Context Mode on an old Node without nvm, with the one-line reason', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const plan = (node) => lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'opencode-v2', '--tools', 'context-mode', '--lang', 'en'], { ...process.env, LEAN_AGENTS_NODE: node, NVM_DIR: path.join(home, 'no-nvm'), NVM_HOME: '' });
  const old = plan('22.23.4');
  assert.match(old, /context-mode needs Node >=24\.15\.0, found 22\.23\.4: skipped\. Install nvm or Node 24\.15\+, then run --update\./);
  assert.ok(!/tools: .*context-mode/.test(old));
  const current = plan('24.22.2');
  assert.ok(!/needs Node/.test(current));
  assert.match(current, /tools: .*context-mode/);
});

test('with nvm, Context Mode is registered with an absolute Node in every agent config; reruns, user entries and --uninstall behave', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const nvm = fakeNvm(['22.20.0', '24.22.2'], home);
  const node = path.join(nvm, 'versions', 'node', 'v24.22.2', 'bin', 'node');
  const cli = path.join(nvm, 'versions', 'node', 'v24.22.2', 'lib', 'node_modules', 'context-mode', 'cli.mjs');
  const args = ['--yes', '--no-exec', '--agents', 'opencode-v2,cursor', '--tools', 'context-mode', '--lang', 'en'];
  const cursorFile = path.join(home, '.cursor', 'mcp.json');
  const ocFile = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  // A legacy npx entry from an earlier lean-agents is upgraded; a hand-edited Cursor entry is kept.
  fs.mkdirSync(path.dirname(ocFile), { recursive: true });
  fs.writeFileSync(ocFile, JSON.stringify({ mcp: { servers: { 'context-mode': { type: 'local', command: ['npx', '-y', 'context-mode@2.1.3', 'server'], enabled: true } } } }));
  fs.mkdirSync(path.dirname(cursorFile), { recursive: true });
  fs.writeFileSync(cursorFile, JSON.stringify({ mcpServers: { 'context-mode': { command: 'my-own-ctx', args: [] } } }));
  const out = lean(home, args, oldNode(nvm));
  assert.ok(!/needs Node/.test(out));
  assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')).mcp.servers['context-mode'].command, [node, cli, 'server', '--agent', 'opencode']);
  assert.equal(JSON.parse(fs.readFileSync(cursorFile, 'utf8')).mcpServers['context-mode'].command, 'my-own-ctx');
  // A rerun changes nothing; on a new active Node, leanNode stays on 24.22.2 (#707).
  const before = fs.readFileSync(ocFile, 'utf8');
  lean(home, args, oldNode(nvm));
  assert.equal(fs.readFileSync(ocFile, 'utf8'), before);
  lean(home, args, { ...process.env, LEAN_AGENTS_NODE: TOOL_NODE, NVM_DIR: nvm });
  assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')).mcp.servers['context-mode'].command.slice(0, 2), [node, cli]);
  lean(home, args, oldNode(nvm));
  lean(home, ['--uninstall', '--yes'], oldNode(nvm));
  assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')).mcp.servers['context-mode'].command, ['npx', '-y', 'context-mode@2.1.3', 'server']);
  assert.equal(JSON.parse(fs.readFileSync(cursorFile, 'utf8')).mcpServers['context-mode'].command, 'my-own-ctx');
});

test('entries the user wrote stay: context-mode@latest, and an absolute Node outside the nvm dir', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const nvm = fakeNvm(['22.20.0', '24.22.2'], home);
  const ocFile = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  const args = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'context-mode', '--lang', 'en'];
  fs.mkdirSync(path.dirname(ocFile), { recursive: true });
  for (const command of [['npx', '-y', 'context-mode@latest', 'server'], ['/other/versions/node/v24.0.0/bin/node', '/other/versions/node/v24.0.0/lib/node_modules/context-mode/cli.mjs', 'server']]) {
    fs.writeFileSync(ocFile, JSON.stringify({ mcp: { servers: { 'context-mode': { type: 'local', command, enabled: true } } } }));
    const out = lean(home, args, oldNode(nvm));
    assert.match(out, /kept your values for: mcp\.servers\.context-mode/);
    assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')).mcp.servers['context-mode'].command, command);
    lean(home, ['--uninstall', '--yes'], oldNode(nvm));
    assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')).mcp.servers['context-mode'].command, command, 'uninstall must not delete the user entry');
  }
});

test('an NVM_DIR outside the target home is ignored, so a dev run never reaches the real nvm', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const outside = fakeNvm(['24.22.2'], fs.mkdtempSync(path.join(os.tmpdir(), 'lean-other-')));
  const out = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'opencode-v2', '--tools', 'context-mode', '--lang', 'en'], oldNode(outside));
  assert.match(out, /context-mode needs Node >=24\.15\.0, found 22\.20\.0: skipped/);
});

test('Claude: a run on a new Node removes the absolute Context Mode MCP an earlier run added, once, and adds the plugin', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const nvm = fakeNvm(['22.20.0', '24.22.2'], home);
  const args = ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'context-mode', '--lang', 'en'];
  lean(home, args, oldNode(nvm));
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  delete state.leanNode;
  const record = { desc: 'Context Mode MCP server (user scope)', ok: true, undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'context-mode']] };
  state.commands = [record];
  fs.writeFileSync(stateFile, JSON.stringify(state));
  const plan = (rec) => { state.commands = rec; fs.writeFileSync(stateFile, JSON.stringify(state)); return lean(home, ['--yes', '--dry-run', '--agents', 'claude', '--tools', 'context-mode', '--lang', 'en'], { ...process.env, LEAN_AGENTS_NODE: TOOL_NODE, NVM_DIR: nvm }); };
  const out = plan([record]);
  assert.match(out, /claude mcp remove --scope user context-mode/);
  assert.match(out, /Context Mode plugin/);
  assert.ok(!/claude mcp remove --scope user context-mode/.test(plan([])), 'nothing recorded: nothing to remove');
  assert.ok(!/claude mcp remove --scope user context-mode/.test(plan([{ ...record, undo: [] }])), 'already removed: not removed twice');
});

test('--update replaces an old Claude Context Mode entry without --agent and leaves one that has it', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const nvm = fakeNvm(['22.20.0', '24.22.2'], home);
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'context-mode', '--lang', 'en'], oldNode(nvm));
  const file = path.join(home, '.claude.json');
  const seed = (argv) => fs.writeFileSync(file, JSON.stringify({ mcpServers: { 'context-mode': { command: argv[0], args: argv.slice(1) } } }));
  seed(['npx', '-y', 'context-mode@2.1.4', 'server']);
  const out = lean(home, ['--update', '--yes', '--no-exec', '--dry-run'], oldNode(nvm));
  assert.match(out, /claude mcp remove --scope user context-mode/);
  assert.match(out, /claude mcp add --scope user context-mode -- .* --agent claude-code/);
  assert.ok(out.indexOf('mcp remove') < out.indexOf('mcp add'), 'remove first');
  seed([path.join(nvm, 'versions', 'node', 'v24.22.2', 'bin', 'node'), path.join(nvm, 'versions', 'node', 'v24.22.2', 'lib', 'node_modules', 'context-mode', 'cli.mjs'), 'server', '--agent', 'claude-code']);
  const again = lean(home, ['--update', '--yes', '--no-exec', '--dry-run'], oldNode(nvm));
  assert.doesNotMatch(again, /claude mcp add --scope user context-mode/);
});

test('a Node that nvm has to install is planned with nvm install <major>, an unchanged default alias, and Claude gets the MCP instead of the plugin', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const nvm = fakeNvm(['22.20.0'], home);
  const out = lean(home, ['--yes', '--dry-run', '--agents', 'claude', '--tools', 'context-mode', '--lang', 'en'], oldNode(nvm, { LEAN_AGENTS_NVM_REMOTE: 'v24.22.2'.slice(1) }));
  assert.match(out, /nvm install 24 &&/);
  assert.match(out, /alias\/default/);
  assert.match(out, /claude mcp add --scope user context-mode -- .*v24\.22\.2.*cli\.mjs server/);
  assert.ok(!/context-mode@context-mode/.test(out));
  assert.match(out, /hooks and skills \(the plugin\) are not installed/);
  assert.ok(!fs.existsSync(path.join(nvm, 'versions', 'node', 'v24.22.2')), 'a dry run installs nothing');
});

test('--home reaches child tools, and a failed undo exits 1', { skip: process.platform === 'win32' }, () => {
  // One temp root holds everything; the stub tool writes the HOME it was given, which is the run's --home.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  const tool = path.join(bin, 'lean-agents-rtk');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(tool, `#!/bin/sh\necho "$HOME" > "${path.join(root, 'calls')}"\nexit 0\n`, { mode: 0o755 });
  // HOME and USERPROFILE stay paired on a second temp dir, so the run's real HOME stays out of reach; the skills and the tool
  // shims come from this checkout, as in CI. PATH holds only this Node, no host npm folder: nothing here reaches the network.
  const env = { ...hermeticEnv(bin, { LEAN_AGENTS_SKILL_SOURCE: ROOT, HOME: path.join(root, 'real'), USERPROFILE: path.join(root, 'real') }), XDG_CONFIG_HOME: path.join(root, 'real', '.config') };
  const engine = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  // A lean-owned record is what this test undoes, so the plan is the steps a real install leaves: no package manager, no network.
  const record = { version: '2.7.0', options: { agents: ['opencode-v2'], tools: ['rtk'], home, lang: 'en' }, files: [] };
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const step = { desc: 'RTK plugin for OpenCode', ok: true, owner: 'lean', tool: 'rtk', undo: [[tool, 'init', '-g', '--opencode', '--uninstall']] };
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ ...record, commands: [step] }, null, 2));
  assert.notEqual(engine(['--uninstall', '--yes', '--no-exec']).status, 0, 'undo commands would be lost');
  const undoRun = engine(['--uninstall', '--yes']);
  assert.equal(undoRun.status, 0, undoRun.stdout + undoRun.stderr);
  // --home reaches the child: it runs with --home as HOME, never the host's.
  assert.equal(fs.readFileSync(path.join(root, 'calls'), 'utf8').trim(), home);
  // The same tool, failing, makes the undo fail the run.
  fs.writeFileSync(tool, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(stateFile, JSON.stringify({ ...record, commands: [step] }, null, 2));
  assert.equal(engine(['--uninstall', '--yes']).status, 1);
});

test('--home drops XDG cache, data and state dirs outside it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const inside = path.join(home, 'state');
  const code = `import('${pathToFileURL(path.join(ROOT, 'scripts/lib/system.mjs')).href}').then((m) => { m.isolate(process.argv[1]); console.log(JSON.stringify([process.env.XDG_CACHE_HOME ?? null, process.env.XDG_STATE_HOME])); })`;
  const env = { ...process.env, XDG_CACHE_HOME: path.join(os.tmpdir(), 'real-cache'), XDG_STATE_HOME: inside };
  const r = spawnSync(process.execPath, ['-e', code, home], { encoding: 'utf8', env });
  assert.deepEqual(JSON.parse(r.stdout), [null, inside]);
});

test('real-binary scripts run no agent CLI before HOME is a throwaway', () => {
  const scripts = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => /^real-.*\.sh$/.test(f));
  assert.ok(scripts.length >= 4);
  for (const f of scripts) {
    const lines = fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8').split('\n');
    const home = lines.findIndex((l) => /^HOME="\$\(mktemp -d\)"/.test(l));
    assert.ok(home >= 0, `${f}: no throwaway HOME`);
    const early = lines.slice(0, home).filter((l) => !/^\s*#|command -v/.test(l) && /\b(agy|claude|copilot|opencode|rtk|npx|npm|agent|code)\b/.test(l));
    assert.deepEqual(early, [], `${f}: runs a CLI before HOME is set`);
  }
});

test('release notes come from one CHANGELOG section, and a wrong version stops the build', () => {
  const log = '## [Unreleased]\n\n- soon\n\n## [1.2.0] - 2026-01-02\n\n- first\n- second\n\n## [1.1.0] - 2026-01-01\n\n- old\n';
  assert.equal(releaseNotes(log, '1.2.0'), '- first\n- second');
  assert.equal(releaseNotes(log, '1.1.0'), '- old');
  assert.equal(releaseNotes(log, '9.9.9'), '');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release.mjs'), '9.9.9'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /does not match package.json/);
});

test('without a TTY and without --yes: asks nothing, changes nothing, says why', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const args = ['--no-exec', '--agents', 'claude', '--tools', 'serena', '--privacy', 'standard', '--lang', 'en', '--terminal', 'none', '--bun'];
  // detached starts a new session, which has no controlling terminal: /dev/tty cannot open.
  const noTty = (extra) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args, ...extra], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], detached: true, timeout: 20000 });
  const apply = noTty([]);
  assert.equal(apply.status, 1);
  assert.match(apply.stderr, /no terminal to ask on: pass --yes/);
  assert.deepEqual(fs.readdirSync(home), []);
  const dry = noTty(['--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: nothing was changed/);
  assert.deepEqual(fs.readdirSync(home), []);
});

const NET_BASE = ['--yes', '--no-exec', '--no-tools', '--lang', 'en', '--profile', 'github-copilot'];
const SWITCHES = {
  claude: (s) => Object.keys(parse(s['.claude/settings.json']).env).filter((k) => /^DISABLE_|NONESSENTIAL|DO_NOT_TRACK/.test(k)).sort(),
  'opencode-v2': (s) => { const c = parse(s['.config/opencode/opencode.jsonc'] ?? '{}'); return { share: c.share, update: c.update, policies: c.policies }; },
};
const switchesFor = (agents, flags) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(home, [...NET_BASE, '--agents', agents.join(','), ...flags]);
  const s = snapshot(home);
  return Object.fromEntries(agents.map((a) => [a, SWITCHES[a](s)]));
};

test('--network off turns every telemetry, update and outbound switch off and is recorded', () => {
  const deny = [{ effect: 'deny', action: 'provider.use', resource: 'opencode' }];
  assert.deepEqual(switchesFor(['claude', 'opencode-v2'], ['--network', 'off']), {
    claude: ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'DISABLE_AUTOUPDATER', 'DISABLE_BUG_COMMAND', 'DISABLE_ERROR_REPORTING', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK'],
    'opencode-v2': { share: 'disabled', update: 'disable', policies: deny },
  });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(home, [...NET_BASE, '--agents', 'claude', '--network', 'off']);
  const { options } = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual(options.network, { telemetry: 'off', autoUpdate: 'off', outbound: 'off' });
  assert.equal(options.privacy, 'strict');
});

test('--privacy strict equals --network off; --network on and the --yes default set no switch', () => {
  const agents = ['claude', 'opencode-v2'];
  assert.deepEqual(switchesFor(agents, ['--privacy', 'strict']), switchesFor(agents, ['--network', 'off']));
  const none = { claude: [], 'opencode-v2': { share: undefined, update: undefined, policies: undefined } };
  assert.deepEqual(switchesFor(agents, ['--network', 'on']), none);
  assert.deepEqual(switchesFor(agents, []), none);
});

test('the research agent keeps its web tools unless outbound is off', () => {
  const research = (flags) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
    lean(home, [...NET_BASE, '--agents', 'claude,vscode-copilot', ...flags]);
    const s = snapshot(home);
    return [s['.claude/agents/research.md'], s['.copilot/agents/research.agent.md']];
  };
  for (const flags of [[], ['--network', 'on'], ['--network', 'off', '--outbound', 'on'], ['--telemetry', 'off']]) {
    const [claude, copilot] = research(flags);
    assert.match(claude, /WebFetch, WebSearch/);
    assert.match(copilot, /"web"/);
  }
  for (const flags of [['--network', 'off'], ['--privacy', 'strict'], ['--outbound', 'off']]) {
    const [claude, copilot] = research(flags);
    assert.doesNotMatch(claude, /WebFetch|WebSearch/);
    assert.doesNotMatch(copilot, /"web"/);
  }
});

test('--project drops the research agent web tools when outbound is off', () => {
  const agent = (flags) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const repo = path.join(home, 'repo');
    fs.mkdirSync(repo);
    lean(home, ['--yes', '--no-exec', '--project', repo, '--no-tools', '--lang', 'en', ...flags]);
    return fs.readFileSync(path.join(repo, '.github', 'agents', 'research.agent.md'), 'utf8');
  };
  assert.match(agent(['--network', 'on']), /"web"/);
  assert.doesNotMatch(agent(['--network', 'off']), /"web"/);
});

test('--network off still plans the tools you pick (privacy.md: the preset sets switches, it does not filter tools)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  const out = lean(home, ['--yes', '--no-exec', '--dry-run', '--lang', 'en', '--profile', 'github-copilot', '--agents', 'claude', '--all-tools', '--network', 'off']);
  for (const t of ['serena', 'playwright', 'caveman']) assert.match(out, new RegExp(t, 'i'));
});

test('one category flag overrides the preset', () => {
  const r = switchesFor(['claude', 'opencode-v2'], ['--network', 'off', '--auto-update', 'on']);
  assert.deepEqual(r.claude, ['DISABLE_BUG_COMMAND', 'DISABLE_ERROR_REPORTING', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK']);
  assert.equal(r['opencode-v2'].update, undefined);
  const all = switchesFor(['claude', 'opencode-v2'], ['--auto-update', 'on']);
  assert.ok(!all.claude.includes('DISABLE_AUTOUPDATER') && all['opencode-v2'].update === undefined);
  const kept2 = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(kept2, [...NET_BASE, '--agents', 'claude', '--auto-update', 'on']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(kept2, '.config', 'lean-agents', 'state.json'), 'utf8')).options.keepUpdater, true);
  lean(kept2, ['--update', '--yes', '--no-exec']);
  assert.ok(!('DISABLE_AUTOUPDATER' in parse(fs.readFileSync(path.join(kept2, '.claude', 'settings.json'), 'utf8')).env));
  const envHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  const kept = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', envHome, ...NET_BASE, '--agents', 'claude'], { encoding: 'utf8', env: hermeticEnv(envHome, { DISABLE_AUTOUPDATER: '0' }) });
  assert.equal(kept.status, 0, kept.stderr);
  assert.ok(!('DISABLE_AUTOUPDATER' in parse(fs.readFileSync(path.join(envHome, '.claude', 'settings.json'), 'utf8')).env));
  assert.deepEqual(switchesFor(['claude'], ['--telemetry', 'off']).claude, ['DISABLE_ERROR_REPORTING', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK']);
  const bad = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--outbound', 'maybe'], { encoding: 'utf8', env: hermeticEnv(envHome) });
  assert.match(bad.stderr, /--outbound takes on or off/);
});

test('self-updaters: left on by default (#726), disabled with --auto-update off, undone on uninstall (#182)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  const cfg = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, '{ "update": "notify" }\n');
  lean(home, [...NET_BASE, '--agents', 'opencode-v2,claude']);
  assert.equal(parse(fs.readFileSync(cfg, 'utf8')).update, 'notify');
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(parse(fs.readFileSync(cfg, 'utf8')).update, 'notify');
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(fresh, [...NET_BASE, '--agents', 'opencode-v2,claude', '--auto-update', 'off']);
  const s = snapshot(fresh);
  assert.equal(parse(s['.config/opencode/opencode.jsonc']).update, 'disable');
  assert.equal(parse(s['.claude/settings.json']).env.DISABLE_AUTOUPDATER, '1');
  lean(fresh, ['--uninstall', '--yes', '--no-exec']);
  const after = snapshot(fresh);
  const left = Object.keys(after).filter((f) => !f.startsWith('.config/lean-agents/') && /autoupdate/i.test(after[f]));
  assert.deepEqual(left, [], 'uninstall removes the self-updater switches');
});

test('--update keeps the network choice of a state file that only has privacy', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(home, [...NET_BASE, '--agents', 'opencode-v2', '--privacy', 'strict']);
  const f = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete state.options.network;
  fs.writeFileSync(f, JSON.stringify(state));
  lean(home, ['--update', '--yes', '--no-exec']);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).options.network, { telemetry: 'off', autoUpdate: 'off', outbound: 'off' });
});

test('proxy variables are shown redacted, shared in both cases, and never written to disk', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-proxy-'));
  const env = { ...process.env, https_proxy: 'http://lean-proxy-user-x7:s3cret@127.0.0.1:39187', NO_PROXY: 'localhost', NODE_EXTRA_CA_CERTS: '/etc/corp-ca.pem' };
  delete env.HTTPS_PROXY; delete env.no_proxy;
  const out = lean(home, ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--all-tools', '--network', 'off', '--lang', 'en', '--profile', 'none'], env);
  assert.match(out, /HTTPS_PROXY=set NO_PROXY=set \(loopback missing: 127\.0\.0\.1, ::1\) NODE_EXTRA_CA_CERTS=set/);
  assert.ok(!out.includes('s3cret') && !out.includes('corp-ca') && !out.includes('lean-proxy-user-x7'));
  for (const [f, text] of Object.entries(snapshot(home))) assert.ok(!text.includes('s3cret') && !text.includes('lean-proxy-user-x7') && !text.includes('127.0.0.1:39187'), f);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--doctor', '--no-exec'], { encoding: 'utf8', env });
  assert.match(r.stdout, /network env\s+HTTPS_PROXY=set/);
  assert.ok(!r.stdout.includes('s3cret') && !r.stdout.includes('lean-proxy-user-x7') && !r.stdout.includes('127.0.0.1:39187'));
  const { shareProxy } = await import('../scripts/lib/network.mjs');
  const e = { https_proxy: 'http://p:1', NO_PROXY: 'x', NODE_USE_ENV_PROXY: '0' };
  shareProxy(e);
  assert.deepEqual(e, { https_proxy: 'http://p:1', HTTPS_PROXY: 'http://p:1', NO_PROXY: 'x', no_proxy: 'x', NODE_USE_ENV_PROXY: '0' });
  const e2 = { HTTP_PROXY: 'http://p:1' };
  shareProxy(e2);
  assert.equal(e2.NODE_USE_ENV_PROXY, '1');
});

test('doctor network rows print only set / not set, in text and JSON', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-netrows-'));
  const env = { ...process.env, HTTPS_PROXY: 'http://proxy.example.corp:8080', NO_PROXY: 'localhost,127.0.0.1,::1,10.1.2.3', NODE_EXTRA_CA_CERTS: '/opt/corp/ca-bundle.pem', SSL_CERT_FILE: '/srv/tls/other.pem', http_proxy: 'http://lower.example.corp:3128' };
  for (const k of ['HTTP_PROXY', 'https_proxy', 'no_proxy', 'ALL_PROXY']) delete env[k];
  for (const args of [[], ['--json']]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--doctor', '--no-exec', ...args], { encoding: 'utf8', env });
    for (const leak of ['proxy.example.corp', '8080', '/opt/corp', 'ca-bundle', '10.1.2.3', '/srv/tls', 'lower.example.corp', '3128']) assert.ok(!r.stdout.includes(leak), `${args} leaks ${leak}`);
    for (const row of ['HTTPS_PROXY=set', 'NO_PROXY=set (loopback present)', 'NODE_EXTRA_CA_CERTS=set', 'HTTP_PROXY=set']) assert.ok(r.stdout.includes(row), `${args} lacks ${row}`);
  }
});

test('gh installs at user scope with brew or winget, only when asked for', () => {
  assert.deepEqual(prereqFor('gh', 'brew').install, [['brew', 'install', 'gh']]);
  assert.deepEqual(prereqFor('gh', 'winget').install[0].slice(0, 6), ['winget', 'install', '--id', 'GitHub.cli', '-e', '--scope']);
  assert.equal(prereqFor('gh', null).install, null);
  // Pin PATH: a stub dir with or without gh, plus only the system dir `where` needs on Windows (#549).
  const dir = (home, name, withGh) => {
    const bin = path.join(home, name);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'winget.cmd'), '@exit /b 0\r\n');
    if (withGh) {
      fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      fs.writeFileSync(path.join(bin, 'gh.cmd'), '@exit /b 0\r\n');
    }
    if (process.platform !== 'win32') return { PATH: bin, NVM_DIR: path.join(home, '.nvm'), HOME: home };
    // `where` matches winget.cmd only through PATHEXT, and needs SystemRoot to start.
    const SystemRoot = process.env.SystemRoot || 'C:\\Windows';
    const { PATHEXT } = process.env;
    return { PATH: `${bin}${path.delimiter}${path.join(SystemRoot, 'System32')}`, NVM_DIR: path.join(home, '.nvm'), HOME: home, SystemRoot, PATHEXT };
  };
  const install = prereqFor('gh', process.platform === 'win32' ? 'winget' : 'brew').install[0];
  const command = `$ ${install.join(' ')}`;
  const stateArgs = ['--yes', '--no-exec', '--agents', 'claude', '--no-tools', '--lang', 'en'];
  const planArgs = ['--yes', '--dry-run', '--agents', 'claude', '--no-tools', '--lang', 'en'];

  const missingHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-gh-missing-'));
  const missingEnv = dir(missingHome, 'bin', false);
  lean(missingHome, stateArgs, missingEnv);
  const missingState = path.join(missingHome, '.config', 'lean-agents', 'state.json');
  assert.equal(JSON.parse(fs.readFileSync(missingState, 'utf8')).options.gh, true);
  const missing = lean(missingHome, planArgs, missingEnv);
  assert.ok(missing.includes(command), `plans the missing gh install:\n${missing}`);

  const presentHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-gh-present-'));
  const presentEnv = dir(presentHome, 'bin', true);
  lean(presentHome, stateArgs, presentEnv);
  const presentState = path.join(presentHome, '.config', 'lean-agents', 'state.json');
  assert.equal(JSON.parse(fs.readFileSync(presentState, 'utf8')).options.gh, false);
  const out = lean(presentHome, [...stateArgs, '--gh'], presentEnv);
  assert.match(out, /gh auth login/);
  assert.equal(JSON.parse(fs.readFileSync(presentState, 'utf8')).options.gh, true);
  const present = lean(presentHome, [...planArgs, '--gh'], presentEnv);
  assert.ok(!present.includes(command), `does not reinstall a gh already on PATH:\n${present}`);
});

test('VS Code Copilot: user MCP and strict settings, shared ~/.copilot files written once, full uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const user = vscodeUserDir(home);
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'settings.json'), '{\n  // mine\n  "editor.fontSize": 14\n}\n');
  fs.writeFileSync(path.join(user, 'mcp.json'), '{\n  "servers": { "playwright": { "type": "http", "url": "https://mine" } }\n}\n');
  const before = snapshot(home);
  const out = lean(home, ['--yes', '--no-exec', '--agents', 'vscode-copilot', '--all-tools', '--privacy', 'strict', '--lang', 'en']);
  assert.match(out, /Caveman skills for VS Code Copilot/);

  const mcp = parse(fs.readFileSync(path.join(user, 'mcp.json'), 'utf8')).servers;
  assert.equal(mcp.playwright.url, 'https://mine');
  assert.equal(mcp.serena.type, 'stdio');
  // On Windows an already installed context-mode is run through node.exe directly, as the engine resolves it.
  assert.equal(mcp['context-mode'].command, resolveWindowsContextMode()?.node ?? 'npx');
  const settings = parse(fs.readFileSync(path.join(user, 'settings.json'), 'utf8'));
  assert.equal(settings['editor.fontSize'], 14);
  assert.equal(settings['telemetry.telemetryLevel'], 'off');
  assert.equal(settings['update.mode'], 'none');
  assert.match(fs.readFileSync(path.join(home, '.copilot', 'copilot-instructions.md'), 'utf8'), /lean-agents:start/);
  assert.match(fs.readFileSync(path.join(home, '.copilot', 'agents', 'explore.agent.md'), 'utf8'), /^model: claude-haiku-5\.5$/m);

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);
});

test('--project writes the team files into the repo, keeps user content, and undoes cleanly', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Team rules\n');
  fs.mkdirSync(path.join(repo, '.vscode'));
  fs.writeFileSync(path.join(repo, '.vscode', 'mcp.json'), '{\n  // ours\n  "servers": { "docs": { "type": "http", "url": "https://docs" } }\n}\n');
  const before = snapshot(repo);
  const out = lean(home, ['--yes', '--project', repo, '--tools', 'serena,playwright', '--privacy', 'standard', '--lang', 'en']);
  assert.match(out, /commit these files/);
  assert.doesNotMatch(out, /Commands:/);

  const files = snapshot(repo);
  assert.match(files['AGENTS.md'], /^# Team rules[\s\S]*lean-agents:start/);
  assert.match(files['.github/copilot-instructions.md'], /AGENTS\.md/);
  assert.match(files['.cursor/rules/lean-agents.mdc'], /^---\ndescription: .+\nalwaysApply: true\n---\n/);
  assert.match(files['.github/agents/planner.agent.md'], /^model: claude-opus-5\.5$/m);
  const vscode = parse(files['.vscode/mcp.json']).servers;
  assert.equal(vscode.docs.url, 'https://docs');
  assert.deepEqual(Object.keys(vscode).sort(), ['context-mode', 'docs', 'playwright', 'serena']);
  assert.match(files['.cursor/agents/review.md'], /^readonly: true$/m);
  const cursor = JSON.parse(files['.cursor/mcp.json']).mcpServers;
  assert.equal(cursor.serena.command, 'uvx');
  for (const [f, text] of Object.entries(files)) {
    assert.ok(!text.includes(home) && !text.includes(repo) && !text.includes(os.homedir()), `${f} holds a local path`);
  }
  // State stays in the user's home, never in the repo; a user install is not touched.
  assert.ok(!fs.existsSync(path.join(home, '.config', 'lean-agents', 'state.json')));
  assert.equal(fs.readdirSync(path.join(home, '.config', 'lean-agents', 'projects')).length, 1);

  // Another spelling of the same folder finds the same state.
  const spelled = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--project', '.', '--doctor'], { encoding: 'utf8', cwd: repo, env: hermeticEnv(home) });
  assert.equal(spelled.status, 0, spelled.stdout);
  assert.match(spelled.stdout, /AGENTS\.md/);
  lean(home, ['--project', repo, '--uninstall', '--yes']);
  assert.deepEqual(snapshot(repo), before);
});

test('--project refuses --agents', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--project', home, '--agents', 'claude', '--dry-run', '--yes'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--project writes repository files only/);
});

test('Cursor: subagents, MCP, kept user values, no global rules, full uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const dir = path.join(home, '.cursor');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mcp.json'), '{\n  "mcpServers": { "serena": { "command": "mine" } }\n}\n');
  const before = snapshot(home);
  const out = lean(home, ['--yes', '--no-exec', '--agents', 'cursor', '--all-tools', '--privacy', 'strict', '--lang', 'en']);
  assert.match(out, /rtk init -g --agent cursor/);
  assert.match(out, /skills@\d[\d.]* add JuliusBrussee\/caveman#[0-9a-f]{40} .* -a cursor -g/);
  assert.match(out, /Privacy Mode in Cursor/);

  const mcp = JSON.parse(fs.readFileSync(path.join(dir, 'mcp.json'), 'utf8')).mcpServers;
  assert.equal(mcp.serena.command, 'mine');
  assert.equal(mcp.playwright.command, 'npx');
  assert.equal(mcp['context-mode'], undefined, 'Context Mode has no Cursor agent id: no broken entry');
  assert.match(out, /Context Mode has no Cursor agent id/);
  const agent = fs.readFileSync(path.join(dir, 'agents', 'debug.md'), 'utf8');
  assert.match(agent, /^model: inherit$/m);
  assert.match(agent, /^readonly: false$/m);
  assert.ok(!fs.existsSync(path.join(dir, 'rules')), 'Cursor user rules live in its settings UI');

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);
});

test('VS Code Insiders: its user dir gets MCP and strict settings when it exists, stable only if it exists too (#718), full uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const args = ['--yes', '--no-exec', '--agents', 'vscode-copilot', '--tools', 'serena', '--privacy', 'strict', '--lang', 'en', '--profile', 'none'];
  lean(home, args);
  assert.ok(!fs.existsSync(path.dirname(vscodeUserDir(home, 'Code - Insiders'))), 'no Insiders folder is created');
  lean(home, ['--uninstall', '--yes', '--no-exec']);

  const insiders = vscodeUserDir(home, 'Code - Insiders');
  fs.mkdirSync(insiders, { recursive: true });
  fs.writeFileSync(path.join(insiders, 'settings.json'), '{\n  // mine\n  "editor.fontSize": 13\n}\n');
  const mine = () => Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  const before = mine();
  lean(home, args);
  assert.ok(!fs.existsSync(path.dirname(vscodeUserDir(home))), 'uninstall left no stable folder');
  for (const user of [insiders]) {
    assert.equal(parse(fs.readFileSync(path.join(user, 'mcp.json'), 'utf8')).servers.serena.type, 'stdio', user);
    assert.equal(parse(fs.readFileSync(path.join(user, 'settings.json'), 'utf8'))['telemetry.telemetryLevel'], 'off', user);
  }
  assert.ok(!fs.existsSync(path.join(vscodeUserDir(home), 'mcp.json')), 'no stray stable mcp.json (#718)');
  assert.equal(parse(fs.readFileSync(path.join(insiders, 'settings.json'), 'utf8'))['editor.fontSize'], 13);
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.deepEqual(mine(), before);
});

test('with --home, %APPDATA% outside it is never written (VS Code)', { skip: process.platform !== 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-appdata-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2,vscode-copilot', '--tools', 'serena', '--privacy', 'strict', '--lang', 'en', '--profile', 'none'], { ...process.env, APPDATA: appData });
  assert.deepEqual(fs.readdirSync(appData), []);
  const roaming = path.join(home, 'AppData', 'Roaming');
  assert.ok(fs.existsSync(path.join(roaming, 'Code', 'User', 'mcp.json')));
});

test('playwright-extension: opt-in, written for agents without a browser, never for Claude Code, and undone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const args = ['--yes', '--no-exec', '--lang', 'en', '--privacy', 'standard', '--profile', 'github-copilot'];
  const all = lean(home, [...args, '--agents', 'opencode-v2', '--all-tools', '--dry-run']);
  assert.ok(!/tools: .*playwright-extension/.test(all));
  assert.ok(!all.includes('Playwright Extension'));

  const before = snapshot(home);
  const out = lean(home, [...args, '--agents', 'opencode-v2,cursor,vscode-copilot,claude', '--tools', 'playwright-extension']);
  assert.match(out, /chromewebstore\.google\.com\/detail\/playwright-extension\/mmlmfjhmonkocbjadbfplnigmagldckm/);
  assert.match(out, /docs\/browser-extension\.md/);
  assert.ok(!/claude mcp add .*playwright-extension/.test(out));
  assert.ok(!out.includes('PLAYWRIGHT_MCP_EXTENSION_TOKEN'));
  const read = (...p) => parse(fs.readFileSync(path.join(...p), 'utf8'));
  const ext = ['-y', npmSpec('playwright-mcp'), '--extension'];
  assert.deepEqual(read(home, '.config', 'opencode', 'opencode.jsonc').mcp.servers['playwright-extension'].command, ['npx', ...ext]);
  assert.deepEqual(read(home, '.cursor', 'mcp.json').mcpServers['playwright-extension'].args, ext);
  assert.deepEqual(read(vscodeUserDir(home), 'mcp.json').servers['playwright-extension'].args, ext);
  assert.ok(!read(home, '.cursor/mcp.json').mcpServers.playwright);

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);
});

test('re-run (#304): --add-tools keeps the saved agents and profile, a plain re-run says it changes them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--tools', 'serena', '--profile', 'github-copilot', '--lang', 'en']);
  const add = lean(home, ['--yes', '--no-exec', '--dry-run', '--add-tools', 'caveman']);
  assert.match(add, /plan for claude, opencode-v2\n/);
  assert.match(add, /tools: rtk, context-mode, serena, caveman \| .*profile: github-copilot/);
  assert.ok(!add.includes('Note: your saved setup'));
  const rerun = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--tools', 'serena']);
  assert.match(rerun, /Note: your saved setup is claude, opencode-v2 with profile github-copilot; this run changes it/);
  assert.ok(!lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'opencode-v2,claude', '--tools', 'serena', '--profile', 'github-copilot']).includes('Note: your saved setup'), 'same agents in another order');

  lean(home, ['--yes', '--no-exec', '--add-tools', 'caveman']);
  const { options } = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual([options.agents, options.tools, options.profile], [['claude', 'opencode-v2'], ['rtk', 'context-mode', 'serena', 'caveman'], 'github-copilot']);
  const run = (h, args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', h, ...args], { encoding: 'utf8' });
  assert.match(run(home, ['--yes', '--no-exec', '--dry-run', '--add-tools', 'nope']).stderr, /unknown tools: nope/);
  assert.match(run(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-')), ['--yes', '--no-exec', '--dry-run', '--add-tools', 'serena']).stderr, /nothing to update/);
});

test('bunInstall: pinned zip on Windows, Homebrew on macOS, SHA256 check before extraction', () => {
  const { sha256 } = PINS.bun;
  const mac = bunInstall('/h', '/h/state', 'darwin', 'brew');
  assert.deepEqual([mac.run, mac.undo], [[['brew', 'install', 'oven-sh/bun/bun']], [['brew', 'uninstall', 'bun']]]);
  assert.equal(bunInstall('/h', '/h/state', 'darwin', null), null);
  const win = bunInstall('/h', '/h/state', 'win32', 'winget', 'x64');
  assert.equal(win.run[0][0], 'curl.exe');
  assert.equal(win.run[1][3], sha256['windows-x64']);
  assert.match(win.run[2].at(-1), /^\$ErrorActionPreference = 'Stop';.*ZipFile\]::ExtractToDirectory.*bun\.exe.*SetEnvironmentVariable/s);
  assert.doesNotMatch(win.run[2].at(-1), /Expand-Archive/);
  assert.match(win.undo[1].at(-1), /SetEnvironmentVariable/);
  assert.match(bunInstall("C:\\Users\\O'Neil", 'C:\\s', 'win32', 'winget', 'x64').run[2].at(-1), /O''Neil/);
  assert.match(bunInstall("C:\\Users\\O’Neil", 'C:\\s', 'win32', 'winget', 'x64').run[2].at(-1), /O’’Neil/, 'typographic quote is doubled');
});

test('bunPathCommand returns the same PowerShell strings as bunInstall on Windows', () => {
  const b = bunPathCommand("C:\\Users\\O'Neil");
  assert.equal(b.desc, 'put ~\\.bun\\bin on your user PATH (open a new terminal)'); // literal-tilde: hardcoded Windows bun path text
  assert.equal(b.tool, 'bun-path');
  assert.equal(b.run[0][0], 'powershell');
  assert.match(b.run[0].at(-1), /SetEnvironmentVariable\('Path'/);
  assert.match(b.run[0].at(-1), /O''Neil/);
  assert.match(b.undo[0].at(-1), /Environment\]::SetEnvironmentVariable\('Path'/);
  assert.match(b.skipIfOutput.cmd.at(-1), /-contains '[^']*O''Neil[^']*'\.TrimEnd\('\\'\)\) \{ exit 0 \}/);
  const win = bunInstall("C:\\Users\\O'Neil", 'C:\\s', 'win32', 'winget', 'x64');
  assert.ok(win.run[2].at(-1).includes(b.run[0].at(-1))); // bunInstall's run script contains the path-add part
  assert.equal(win.undo[1].at(-1), b.undo[0].at(-1)); // undo path-remove part is exactly the same
});

test('bunPathCommand and bunInstall normalize Windows PATH entries by trimming trailing backslashes', () => {
  const b = bunPathCommand("C:\\Users\\O'Neil");
  assert.ok(b.run[0].at(-1).includes("TrimEnd('\\')"));
  assert.ok(b.undo[0].at(-1).includes("TrimEnd('\\')"));
  assert.ok(b.skipIfOutput.cmd.at(-1).includes("TrimEnd('\\')"));
  const win = bunInstall("C:\\Users\\O'Neil", 'C:\\s', 'win32', 'winget', 'x64');
  assert.ok(win.run[2].at(-1).includes(b.run[0].at(-1)));
  assert.equal(win.undo[1].at(-1), b.undo[0].at(-1));
});

test('verify-sha256: a mismatch deletes the file and exits 1 so the chain stops before extraction', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-sha-'));
  const file = path.join(dir, 'bun.zip');
  fs.writeFileSync(file, 'not bun');
  const script = path.join(ROOT, 'scripts', 'lib', 'verify-sha256.mjs');
  const bad = spawnSync(process.execPath, [script, file, 'a'.repeat(64)], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /SHA256 mismatch/);
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file, 'not bun');
  const want = spawnSync(process.execPath, ['-e', `console.log(require('crypto').createHash('sha256').update('not bun').digest('hex'))`], { encoding: 'utf8' }).stdout.trim();
  assert.equal(spawnSync(process.execPath, [script, file, want], { encoding: 'utf8' }).status, 0);
  assert.ok(fs.existsSync(file));
});

test('Bun: on by default with Context Mode, --no-bun is saved and reused, --update keeps it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const args = ['--yes', '--no-exec', '--agents', 'claude', '--lang', 'en', '--privacy', 'standard'];
  assert.match(lean(home, [...args, '--dry-run']), /bun: on/);
  assert.match(lean(home, [...args, '--dry-run', '--no-bun']), /bun: off/);
  lean(home, [...args, '--no-bun']);
  const state = () => JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.equal(state().options.bun, false);
  lean(home, ['--update', '--yes', '--no-exec']);
  assert.equal(state().options.bun, false);
});

test('~/.bunfig.toml: telemetry block at the top only with telemetry off, user content kept, undone', () => {
  const args = ['--yes', '--no-exec', '--agents', 'claude', '--lang', 'en'];
  const std = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(std, [...args, '--privacy', 'standard']);
  assert.ok(!fs.existsSync(path.join(std, '.bunfig.toml')));

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const file = path.join(home, '.bunfig.toml');
  const mine = '[install]\nregistry = "https://example.test"\n';
  fs.writeFileSync(file, mine);
  lean(home, [...args, '--privacy', 'strict']);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith('# lean-agents:start\ntelemetry = false\n# lean-agents:end\n'));
  assert.ok(text.endsWith(mine));
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(fs.readFileSync(file, 'utf8'), mine);

  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(fresh, [...args, '--privacy', 'strict']);
  assert.ok(fs.existsSync(path.join(fresh, '.bunfig.toml')));
  lean(fresh, ['--uninstall', '--yes', '--no-exec']);
  assert.ok(!fs.existsSync(path.join(fresh, '.bunfig.toml')));
});

test('#843 playwright-extension rules: Claude Code gets playwright-cli attach, other agents also get the MCP tools line', () => {
  const args = ['--yes', '--no-exec', '--lang', 'en', '--privacy', 'standard', '--tools', 'playwright-extension'];
  const rules = (agents) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    lean(home, [...args, '--agents', agents]);
    return fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8');
  };
  const claude = rules('claude');
  assert.match(claude, /playwright-cli attach --extension=chrome/);
  assert.doesNotMatch(claude, /Playwright MCP tools/);
  const oc = rules('opencode-v2');
  assert.match(oc, /Playwright MCP tools/);
  assert.match(oc, /playwright-cli attach --extension=chrome/);
});

test('terminals: nothing detected means no integration; --terminal adds Warp and Orca and uninstall undoes it', () => {
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const env = { ...process.env, PATH: `${bare}${path.delimiter}${path.dirname(process.execPath)}`, LOCALAPPDATA: '' };
  const base = ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--tools', 'rtk'];
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-empty-'));
  const oldPath = process.env.PATH;
  process.env.PATH = bare;
  try { assert.deepEqual(detectTerminals(empty, { platform: 'linux', env: {} }), [], 'nothing found: no prompt, no change'); } finally { process.env.PATH = oldPath; }
  fs.mkdirSync(path.join(empty, 'Applications', 'Warp.app'), { recursive: true });
  assert.deepEqual(detectTerminals(empty, { platform: 'darwin', env: {} }).filter((t) => t === 'warp'), ['warp']);

  fs.writeFileSync(path.join(bare, 'orca'), '#!/bin/sh\n', { mode: 0o755 });
  if (process.platform === 'win32') fs.writeFileSync(path.join(bare, 'orca.cmd'), '@echo off\r\n'); // CI has no real orca (#728)
  fs.writeFileSync(path.join(bare, 'warp-terminal'), '#!/bin/sh\n', { mode: 0o755 });
  process.env.PATH = bare;
  // `where` finds no extensionless stub on Windows.
  if (process.platform !== 'win32') try {
    assert.deepEqual(detectTerminals(empty, { platform: 'darwin', system: true, env: {} }).sort(), ['orca', 'warp']);
    assert.deepEqual(detectTerminals(empty, { platform: 'linux', system: true, env: {} }), ['warp'], 'linux orca is a screen reader');
    assert.deepEqual(detectTerminals(empty, { platform: 'darwin', system: false, env: {} }).filter((t) => t === 'orca'), [], '--home ignores PATH');
  } finally { process.env.PATH = oldPath; }
  if (process.platform === 'darwin') {
    const h = userHome();
    fs.mkdirSync(path.join(h, 'Applications', 'Orca.app'), { recursive: true });
    assert.match(lean(h, [...base, '--dry-run'], env), /terminals: orca/, 'detected terminal is the default');
  }
  assert.doesNotMatch(lean(userHome(), [...base, '--dry-run', '--terminal', 'none'], env), /terminals:/);

  const home = userHome();
  const before = snapshot(home);
  const plan = lean(home, [...base, '--dry-run', '--terminal', 'both'], env);
  assert.match(plan, /claude plugin install warp@claude-code-warp/);
  assert.match(plan, /orca(\.cmd)? skills install --skill orca-cli --skill orchestration --skill orca-computer-use --agent claude,opencode2 --json/);
  lean(home, [...base, '--terminal', 'warp']);
  const oc = parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8'), [], { allowTrailingComma: true });
  assert.ok(oc.plugins.includes(npmSpec('warp-opencode')));
  lean(home, ['--uninstall', '--yes']);
  const after = snapshot(home);
  for (const k of Object.keys(before)) assert.equal(after[k], before[k], `${k} restored`);
});

test('terminals: all-off network prints the Warp and Orca privacy switches', () => {
  const out = lean(userHome(), ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--network', 'off', '--terminal', 'both']);
  assert.match(out, /telemetry_enabled = false/);
  assert.match(out, /DO_NOT_TRACK=1/);
});

const NO_PROXY_ENV = { HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', NO_PROXY: '', http_proxy: '', https_proxy: '', all_proxy: '', no_proxy: '' };

test('Orca on Windows: skill for Cursor and VS Code Copilot, telemetry and NO_PROXY commands only for the real home', () => {
  const win = { terminals: ['orca'], agents: ['cursor', 'vscode-copilot'], platform: 'win32' };
  const skill = terminalCommands({ ...win, network: {}, env: {}, find: () => 'orca', run: () => ({ ok: false, out: '' }) }).find((c) => c.tool === 'orca' && c.desc.startsWith('Orca skills ('));
  assert.deepEqual(skill.run[0].slice(1, 3), ['skills', 'install'], 'Orca\'s own installer, not the Skills CLI');
  assert.equal(skill.run[0][skill.run[0].indexOf('--agent') + 1], 'cursor,copilot', 'Orca ids: cursor, copilot');

  const rd = (user, machine = null) => (scope) => (scope === 'User' ? user : machine);
  const proxied = { HTTPS_PROXY: 'http://proxy.invalid:8080' };
  const text = (c) => c.run.flat().join(' ');
  const cmds = terminalCommands({ ...win, network: { telemetry: 'off' }, env: proxied, readEnv: rd('corp.invalid,localhost') });
  const dnt = cmds.find((c) => /DO_NOT_TRACK/.test(text(c)));
  assert.ok(dnt.skipIfOutput, 'a value you already set is never overwritten');
  assert.match(dnt.skipIfOutput.cmd.join(' '), /'Machine'/, 'nor one set machine-wide');
  assert.match(dnt.undo.flat().join(' '), /DO_NOT_TRACK.*\$null/);
  assert.ok(cmds.some((c) => /ORCA_TELEMETRY_DISABLED/.test(text(c))));
  const np = cmds.find((c) => /NO_PROXY/.test(text(c)));
  assert.match(np.desc, /add 127\.0\.0\.1, ::1 to/, 'only the entries missing from the user value');
  assert.doesNotMatch(np.undo.flat().join(' '), /'localhost'/, 'undo never removes what you had');
  assert.doesNotMatch(np.undo.flat().join(' '), /'Machine'/, 'a user value existed: nothing else to drop');

  // No user value: the machine value is the starting point, and undo drops the var once only that is left.
  const fromMachine = terminalCommands({ ...win, network: {}, env: proxied, readEnv: rd(null, 'corp.invalid') }).find((c) => /NO_PROXY/.test(text(c)));
  assert.match(text(fromMachine), /\$v=\[Environment\]::GetEnvironmentVariable\('NO_PROXY','User'\); if \(-not \$v\) \{ \$v=\[Environment\]::GetEnvironmentVariable\('NO_PROXY','Machine'\)/);
  assert.match(fromMachine.undo.flat().join(' '), /'Machine'/);
  // A value set only in this shell is not persisted anywhere, so it does not count as covered.
  const sessionOnly = terminalCommands({ ...win, network: {}, env: { ...proxied, NO_PROXY: 'localhost,127.0.0.1,::1' }, readEnv: rd(null) });
  assert.ok(sessionOnly.some((c) => /NO_PROXY/.test(text(c))));

  const covered = terminalCommands({ ...win, network: {}, env: proxied, readEnv: rd('localhost,127.0.0.1,::1') });
  assert.ok(!covered.some((c) => /NO_PROXY/.test(text(c))));
  assert.ok(!terminalCommands({ ...win, network: {}, env: {}, readEnv: rd(null) }).some((c) => /NO_PROXY/.test(text(c))), 'no proxy, no change');
  const cidr = terminalCommands({ ...win, network: {}, env: proxied, readEnv: rd('127.0.0.0/8') });
  assert.match(cidr.find((c) => /NO_PROXY/.test(text(c))).desc, /localhost, 127\.0\.0\.1, ::1/, 'a CIDR does not count');
  const away = terminalCommands({ ...win, network: { telemetry: 'off' }, env: proxied, system: false, readEnv: rd(null) });
  assert.deepEqual(away.filter((c) => /powershell/.test(text(c))), [], '--home never touches the machine');
  assert.deepEqual(terminalCommands({ ...win, platform: 'darwin', network: { telemetry: 'off' }, env: proxied, readEnv: rd(null) }).filter((c) => /powershell/.test(text(c))), []);
});

test('shellNotice: Git Bash present, missing, and non-Windows', () => {
  assert.equal(shellNotice({ platform: 'linux', env: { MSYSTEM: 'MINGW64' } }), null);
  assert.equal(shellNotice({ platform: 'darwin', env: {} }), null);
  const ok = shellNotice({ platform: 'win32', env: { MSYSTEM: 'MINGW64' } });
  assert.equal(ok.ok, true);
  assert.match(ok.text, /Git Bash found/);
  const bad = shellNotice({ platform: 'win32', env: {} });
  assert.equal(bad.ok, false);
  assert.match(bad.text, /RTK.*more tokens.*winget install Git\.Git/s);
});

test('Git Bash: marked .bashrc block with the Cursor aliases and loopback NO_PROXY, undone byte for byte', () => {
  const home = userHome();
  const rc = path.join(home, '.bashrc');
  const mine = '# mine\nexport FOO=1\n';
  fs.writeFileSync(rc, mine);
  const args = { home, terminals: ['orca'], agents: ['cursor'], platform: 'win32', env: { MSYSTEM: 'MINGW64', HTTPS_PROXY: 'http://proxy.invalid:8080' } };
  assert.deepEqual(gitBashActions({ ...args, platform: 'linux' }), []);
  assert.deepEqual(gitBashActions({ ...args, env: {} }), [], 'no Git Bash found');
  const actions = gitBashActions(args);
  const [p] = planActions(actions);
  assert.match(p.after, /alias agent='MSYSTEM= SHELL= agent\.cmd'/);
  assert.match(p.after, /alias cursor-agent='MSYSTEM= SHELL= cursor-agent\.cmd'/);
  assert.match(p.after, /for h in localhost 127\.0\.0\.1 ::1; do/);
  assert.doesNotMatch(p.after, /proxy\.invalid/, 'proxy values never reach disk');
  const entries = applyActions([p], path.join(home, 'bk'), home);
  assert.match(fs.readFileSync(rc, 'utf8'), /export FOO=1/);
  // The NO_PROXY loop appends only what is missing and keeps the user's entries.
  const body = p.after.match(/for h in[\s\S]*export NO_PROXY no_proxy/)[0];
  const shell = spawnSync('bash', ['-c', `NO_PROXY='corp.invalid,localhost'\n${body}\necho "$NO_PROXY|$no_proxy"`], { encoding: 'utf8', env: { PATH: process.env.PATH, NO_PROXY: 'corp.invalid,localhost' } });
  if (!shell.error) assert.equal(shell.stdout.trim(), 'corp.invalid,localhost,127.0.0.1,::1|localhost,127.0.0.1,::1');
  undoActions(entries);
  assert.equal(fs.readFileSync(rc, 'utf8'), mine);
  assert.deepEqual(gitBashActions({ ...args, agents: ['claude'], terminals: [] }), []);
  assert.doesNotMatch(gitBashActions({ ...args, env: { MSYSTEM: 'MINGW64' } })[0].body, /NO_PROXY/, 'no proxy, no NO_PROXY');
});

test('gitBashPath: the standard install folders, missing, and non-Windows', () => {
  assert.equal(gitBashPath({ platform: 'darwin', env: {} }), null, 'non-Windows: no path, even with env set');
  assert.equal(gitBashPath({ platform: 'win32', env: {} }), null, 'nothing found');
  assert.equal(gitBashPath({ platform: 'win32', env: { MSYSTEM: 'MINGW64' } }), null, 'MSYSTEM alone carries no path');
  const home = userHome();
  const bash = path.join(home, 'Git', 'bin', 'bash.exe');
  fs.mkdirSync(path.dirname(bash), { recursive: true });
  fs.writeFileSync(bash, '');
  assert.equal(gitBashPath({ platform: 'win32', env: { ProgramFiles: home } }), bash, 'found under ProgramFiles');
  assert.equal(gitBashPath({ platform: 'win32', env: { 'ProgramFiles(x86)': home } }), bash, 'found under ProgramFiles(x86)');
  assert.equal(gitBashPath({ platform: 'win32', env: { LOCALAPPDATA: path.dirname(home) } }), null, 'LOCALAPPDATA root also needs \\Programs');
});

test('shellEdit (#124 follow-up): Windows + Git Bash found only, setIfAbsent, --shell default opts out', () => {
  const home = userHome();
  const bash = path.join(home, 'Git', 'bin', 'bash.exe');
  fs.mkdirSync(path.dirname(bash), { recursive: true });
  fs.writeFileSync(bash, '');
  const found = { platform: 'win32', env: { ProgramFiles: home } };
  assert.deepEqual(shellEdit(found), { path: ['shell'], value: bash, mode: 'setIfAbsent' });
  assert.equal(shellEdit({ ...found, platform: 'darwin' }), null, 'non-Windows');
  assert.equal(shellEdit({ platform: 'win32', env: {} }), null, 'Git Bash not found');
  assert.equal(shellEdit({ ...found, shell: 'default' }), null, '--shell default opts out even when found');
});

// Real Windows only: process.platform and env here are the actual ones, which the adapters use directly.
// The runner's real Git Bash (windows-latest images ship it) proves setIfAbsent, kept, opt-out and uninstall together.
test('OpenCode shell default on Windows: written, kept if user-set, --shell default opts out, --uninstall removes it', { skip: process.platform !== 'win32' }, () => {
  const bash = gitBashPath();
  assert.ok(bash, 'this runner is expected to have Git Bash (windows-latest image)');
  const read = (home) => parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8'));

  const fresh = userHome();
  lean(fresh, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk', '--lang', 'en', '--profile', 'none']);
  assert.equal(read(fresh).shell, bash, 'absent: written');

  const theirs = userHome();
  fs.mkdirSync(path.join(theirs, '.config', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(theirs, '.config', 'opencode', 'opencode.jsonc'), JSON.stringify({ shell: 'C:\\mine\\bash.exe' }));
  lean(theirs, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk', '--lang', 'en', '--profile', 'none']);
  assert.equal(read(theirs).shell, 'C:\\mine\\bash.exe', 'user-set: kept');

  const optOut = userHome();
  lean(optOut, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk', '--lang', 'en', '--profile', 'none', '--shell', 'default']);
  assert.equal(read(optOut).shell, undefined, '--shell default: not written');

  lean(fresh, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(read(fresh).shell, undefined, '--uninstall: removed');
});

test('Cursor behind a proxy: only useHttp1ForAgent is merged into cli-config.json and uninstall restores it', () => {
  const home = userHome();
  const cfg = path.join(home, '.cursor', 'cli-config.json');
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  const mine = '{\n  "editor": { "vimMode": true }\n}\n';
  fs.writeFileSync(cfg, mine);
  const base = ['--yes', '--no-exec', '--agents', 'cursor', '--tools', 'serena', '--terminal', 'none'];
  lean(home, base, { ...process.env, ...NO_PROXY_ENV });
  assert.equal(fs.readFileSync(cfg, 'utf8'), mine, 'no proxy, no change');
  lean(home, base, { ...process.env, ...NO_PROXY_ENV, HTTPS_PROXY: 'http://proxy.invalid:8080' });
  const text = fs.readFileSync(cfg, 'utf8');
  assert.deepEqual(parse(text), { editor: { vimMode: true }, network: { useHttp1ForAgent: true } });
  assert.doesNotMatch(text, /proxy\.invalid/);
  lean(home, ['--uninstall', '--yes']);
  assert.equal(fs.readFileSync(cfg, 'utf8'), mine);
});

test('Still needed from you: printed after install and by --doctor, Orca hooks found even when PowerShell-encoded', () => {
  const home = userHome();
  const out = lean(home, ['--yes', '--no-exec', '--agents', 'cursor', '--tools', 'serena', '--terminal', 'orca'], { PATH: process.env.PATH, HOME: home, ...NO_PROXY_ENV });
  assert.match(out, /Still needed from you:/);
  assert.match(out, /agent login/);
  assert.match(out, /User Rules/);
  assert.match(out, /Install CLI & Skills|first launch/);
  const none = lean(userHome(), ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'rtk', '--terminal', 'none'], { ...process.env, ...NO_PROXY_ENV });
  assert.doesNotMatch(none, /Still needed/);

  const hook = Buffer.from('curl http://127.0.0.1:%ORCA_AGENT_HOOK_PORT%/hook/cursor', 'utf16le').toString('base64');
  const checks = (h) => stillNeeded({ home: h, terminals: ['orca'], agents: ['cursor'], platform: 'darwin' }).filter((t) => t.check);
  assert.equal(checks(home)[0].check(), false);
  fs.writeFileSync(path.join(home, '.cursor', 'hooks.json'), JSON.stringify({ hooks: { beforeShellExecution: [{ command: `powershell -EncodedCommand ${hook}` }] } }));
  assert.equal(checks(home)[0].check(), true);
  assert.match(lean(home, ['--doctor', '--no-exec'], { PATH: process.env.PATH, HOME: home, ...NO_PROXY_ENV }), /ok\s+still needed\s+Orca: the first launch/);
});

test('Antigravity app and CLI install only through verified ids, else print the vendor link', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agy-'));
  const runs = (pm, platform) => antigravityPrereqs(pm, platform, home).map((c) => c.run?.[0]?.join(' ') ?? 'manual');
  assert.deepEqual(runs('brew', 'darwin').filter((r) => /--cask antigravity$/.test(r)), []); // the agent platform app is not a default install (#1)
  assert.ok(runs('brew', 'darwin').every((r) => !r.startsWith('winget')));
  assert.deepEqual(antigravityPrereqs('brew', 'darwin', home, false).filter((c) => c.desc.includes('app')), []);
  // The Windows CLI id has no documented scope, so it is never run; only the app (scope user) is.
  assert.ok(antigravityPrereqs(null, 'win32', home).every((c) => c.manual || c.note));
  assert.ok(!runs('winget', 'win32').some((r) => r.includes('AntigravityCLI')));
});

test('core/pins.json: every pin has version, date and a CI job that exists; no plan fetches @latest or an unpinned skill', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  for (const [key, p] of Object.entries(PINS)) {
    // Installer scripts are pinned by SHA256, not by a version number; Warp releases are date-stamped.
    if (p.version !== 'script' && key !== 'warp-app') assert.match(p.version, /^v?\d+\.\d+\.\d+$/, key);
    assert.match(p.verified, /^\d{4}-\d{2}-\d{2}$/, key);
    assert.ok(new RegExp(`^  ${p.ci}:`, 'm').test(ci), `${key}: no CI job ${p.ci}`);
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const tools = 'serena,playwright,playwright-extension,caveman,copilot-usage,context-mode';
  const out = ['claude,cursor', 'opencode-v2,antigravity,vscode-copilot']
    .map((agents) => lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', agents, '--tools', tools, '--terminal', 'orca'])).join('\n');
  assert.ok(!/@latest/.test(out), 'plan contains @latest');
  // lean-update ships in this repo and pins its own release tag (core/pins.json note).
  for (const line of out.split('\n').filter((l) => /skills[@ ].* add /.test(l))) assert.match(line, /skills@\d[\d.]* add (\S+#[0-9a-f]{40}|estebanmr99\/lean-agents#v\d\S*)\b/, line);
});

test('#777 the installed rules name playwright-cli and its skill, and name the MCP only for playwright-mcp', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const rule = (agents, tools, lang) => {
    lean(home, ['--yes', '--no-exec', '--agents', agents, '--tools', tools, '--lang', lang, '--profile', 'none']);
    return fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8').split(/\r?\n/).find((l) => /playwright/i.test(l)) ?? '';
  };
  for (const lang of ['en', 'es']) {
    const cli = rule('opencode-v2', 'playwright', lang);
    assert.match(cli, /`playwright-cli`/, `${lang}: the CLI is named`);
    assert.match(cli, /skill/, `${lang}: so is its skill`);
    assert.doesNotMatch(cli, /playwright-mcp/, `${lang}: no MCP mention for a CLI-only install`);
    assert.match(rule('vscode-copilot', 'playwright-mcp', lang), /`playwright-mcp`/, `${lang}: the MCP tool gets the line`);
  }
});

test('--doctor reports no pin drift after install and a changed row when a recorded pin differs', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'caveman', '--lang', 'en', '--profile', 'none']);
  assert.match(lean(home, ['--doctor', '--no-exec']), /ok\s+pinned versions/);
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.pins.caveman = 'v0.0.1';
  fs.writeFileSync(file, JSON.stringify(state));
  assert.match(lean(home, ['--doctor', '--no-exec']), /changed\s+pin caveman.*installed v0\.0\.1/);
});

test('--update prints old -> new for pins in use; --doctor --json lists them under behind', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'caveman', '--lang', 'en', '--profile', 'none']);
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.pins.caveman = 'v0.0.1';
  state.pins['playwright-mcp'] = '0.0.1'; // not installed: must not be reported
  fs.writeFileSync(file, JSON.stringify(state));
  const json = JSON.parse(lean(home, ['--doctor', '--no-exec', '--json']));
  assert.deepEqual(json.behind, [{ tool: 'caveman', installed: 'v0.0.1', pinned: PINS.caveman.version }]);
  const plan = JSON.parse(lean(home, ['--update', '--yes', '--no-exec', '--dry-run', '--json']));
  assert.deepEqual(plan.behind, json.behind);
  const out = lean(home, ['--update', '--yes', '--no-exec']);
  assert.match(out, new RegExp(`caveman: v0\\.0\\.1 -> ${PINS.caveman.version.replace(/\./g, '\\.')}`));
  assert.ok(!/playwright-mcp:/.test(out));
  assert.deepEqual(JSON.parse(lean(home, ['--doctor', '--no-exec', '--json'])).behind, []);
});

test('pinned OpenCode plugins: an old unversioned entry is replaced in place, a user-chosen version is kept, uninstall removes the pinned entry', () => {
  const run = (initial) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ plugins: initial }));
    const args = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk', '--terminal', 'warp', '--lang', 'en', '--profile', 'none'];
    const out = lean(home, args);
    const edit = () => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('{', '{"theme":"x",'));
    return { home, file, out, edit, plugins: () => parse(fs.readFileSync(file, 'utf8')).plugins };
  };
  const warp = npmSpec('warp-opencode');

  const old = run(['mine', '@warp-dot-dev/opencode-warp']);
  assert.deepEqual(old.plugins(), ['mine', warp]);
  old.edit();
  lean(old.home, ['--yes', '--no-exec', '--uninstall']);
  assert.deepEqual(old.plugins(), ['mine']);

  const own = run(['@warp-dot-dev/opencode-warp@0.1.0']);
  assert.deepEqual(own.plugins(), ['@warp-dot-dev/opencode-warp@0.1.0']);
  assert.match(own.out, /kept your values for: plugins/);
  own.edit();
  lean(own.home, ['--yes', '--no-exec', '--uninstall']);
  assert.deepEqual(own.plugins(), ['@warp-dot-dev/opencode-warp@0.1.0']);
});

test('--version prints the package.json version and writes nothing', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-version-'));
  const env = hermeticEnv(home);
  const out = lean(env.HOME, ['--version'], env);
  assert.equal(out.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.deepEqual(fs.readdirSync(env.HOME), []);
});


const teamHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-team-'));
const runTeam = (home, args) => {
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], {
    encoding: 'utf8', env: hermeticEnv(home, { LEAN_AGENTS_NODE: process.execPath }),
  });
};

const install = (home, extra = []) => runTeam(home, [
  '--no-core', '--no-bun', '--no-gh', '--yes', '--no-exec', '--agents', 'claude,opencode-v2,antigravity',
  '--tools', 'egm,lean-team', ...extra,
]);
const roster = (home) => path.join(home, '.config', 'lean-agents', 'team.json');
const teamCommand = (home) => path.join(home, '.config', 'opencode', 'commands', 'lean-team.md');

function cleanTeamHome(home) { fs.rmSync(home, { recursive: true, force: true }); }

test('dry run plans EGM commands and lean-team skill installs for each selected agent', () => {
  const home = teamHome();
  try {
    const r = install(home, ['--dry-run', '--json']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const plan = JSON.parse(r.stdout);
    const egm = plan.commands.filter((c) => c.tool === 'egm');
    assert.equal(egm.length, 2);
    const claude = egm.find((c) => c.agent === 'claude');
    assert.deepEqual(claude.run, [
      ['claude', 'plugin', 'marketplace', 'add', 'google/elephant-goldfish-model#v0.2.0'],
      ['claude', 'plugin', 'install', 'egm@egm'],
    ]);
    const claudePlan = claudeAdapter({
      home, core: { agents: [], mcp: {} }, profile: null, rulesPath: '', adhdCommand: null,
      opts: { tools: ['egm'], prior: [], terminals: [], network: { telemetry: 'on', outbound: 'on', autoUpdate: 'off' } },
    });
    const claudeUndo = claudePlan.commands.find((c) => c.tool === 'egm').undo;
    assert.deepEqual(claudeUndo, [
      ['claude', 'plugin', 'uninstall', 'egm@egm'],
      ['claude', 'plugin', 'marketplace', 'remove', 'egm'],
    ]);
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ extraKnownMarketplaces: { egm: { source: { source: 'github', repo: 'someone/egm' } } } }));
    const keptMarketplace = claudeAdapter({
      home, core: { agents: [], mcp: {} }, profile: null, rulesPath: '', adhdCommand: null,
      opts: { tools: ['egm'], prior: [], terminals: [], network: { telemetry: 'on', outbound: 'on', autoUpdate: 'off' } },
    });
    const keptUndo = keptMarketplace.commands.find((c) => c.tool === 'egm').undo;
    assert.deepEqual(keptUndo, [['claude', 'plugin', 'uninstall', 'egm@egm']]);
    const agy = egm.find((c) => c.agent === 'antigravity');
    assert.deepEqual(agy.run, []);
    assert.match(agy.desc, /install by hand with `agy plugin install https:\/\/github.com\/google\/elephant-goldfish-model`/);
    assert.deepEqual(egmCommands(['antigravity'])[0].run, []);
    assert.deepEqual(egmCommands(['antigravity'])[0].undo, []);

    const skills = plan.commands.filter((c) => c.tool === 'lean-team');
    assert.deepEqual(skills.map((c) => c.desc), [
      'lean-team skill for claude-code', 'lean-team skill for opencode', 'lean-team skill for antigravity-cli',
    ]);
    for (const c of skills) {
      assert.equal(c.filesOnly, true);
      // The release tag follows package.json, so bumping the version never leaves this test stale.
      const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
      assert.equal(c.run[0][4], `estebanmr99/lean-agents#v${version}`);

    }
    assert.equal(leanTeamCommands(['claude'])[0].optional, true);
    assert.deepEqual(leanTeamCommands(['claude'])[0].undo[0].slice(3), ['remove', 'lean-team', '-a', 'claude-code', '-g', '-y']);
    assert.ok(plan.files.some((f) => f.path.replace(/\\/g, '/').endsWith('/.config/lean-agents/team.json')));
  } finally { cleanTeamHome(home); }
});

test('--all-tools excludes experimental EGM and its help hint is explicit', () => {
  const home = teamHome();
  try {
    const r = runTeam(home, ['--no-core', '--no-bun', '--no-gh', '--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude', '--all-tools']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.ok(!JSON.parse(r.stdout).commands.some((command) => command.tool === 'egm'));
    const help = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--help'], { encoding: 'utf8', env: hermeticEnv(home) });
    assert.match(help.stdout, /--all-tools leaves out .*egm/);
  } finally { cleanTeamHome(home); }
});

test('removing note-only EGM from Antigravity-only setup clears the saved tool', () => {
  const home = teamHome();
  try {
    const installed = runTeam(home, ['--no-core', '--no-bun', '--no-gh', '--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'egm']);
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).options.tools.includes('egm'));
    const removed = runTeam(home, ['--remove-tools', 'egm', '--yes', '--no-exec']);
    assert.equal(removed.status, 0, removed.stderr || removed.stdout);
    assert.ok(!JSON.parse(fs.readFileSync(stateFile, 'utf8')).options.tools.includes('egm'));
  } finally { cleanTeamHome(home); }
});

test('install writes the team roster and command; uninstall removes only unchanged defaults', () => {
  const home = teamHome();
  try {
    fs.mkdirSync(path.dirname(roster(home)), { recursive: true });
    fs.writeFileSync(roster(home), JSON.stringify({ orchestrator: { agent: 'my-agent', model: 'my-model' } }, null, 2) + '\n');
    const r = install(home);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    let team = JSON.parse(fs.readFileSync(roster(home), 'utf8'));
    assert.deepEqual(team.orchestrator, { agent: 'my-agent', model: 'my-model' });
    assert.deepEqual(team.worker, { agent: 'opencode2', model: 'github-copilot/gpt-6-luna' });
    assert.deepEqual(team.auditor, { agent: 'antigravity', model: 'gemini-4-neon-high' });
    assert.deepEqual(team.security, team.auditor);
    assert.deepEqual(team.po, { agent: 'claude', model: 'opus' });
    assert.deepEqual(team.orchestratorAlternatives.map((x) => x.model), ['opus', 'gemini-4-neon-high', 'github-copilot/gpt-6.2-sol']);
    assert.deepEqual(team.orchestratorAlternatives.map((x) => x.agent), ['claude', 'antigravity', 'opencode2']);
    assert.match(fs.readFileSync(teamCommand(home), 'utf8'), /managed by lean-agents/);
    const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
    let output = '';
    const write = process.stdout.write;
    process.stdout.write = (text) => { output += text; return true; };
    try { doctor({ home, state, exec: false, nodeVersion: '24.22.2', json: true, env: { HOME: home, USERPROFILE: home } }); }
    finally { process.stdout.write = write; }
    assert.match(JSON.parse(output).rows.find((x) => x.item === 'lean-team command (opencode-v2)').detail, /skill missing/);
    team.auditor = { agent: 'user-auditor', model: 'user-model' };
    fs.writeFileSync(roster(home), JSON.stringify(team, null, 2) + '\n');
    const u = runTeam(home, ['--uninstall', '--yes', '--no-exec']);
    assert.equal(u.status, 0, u.stderr || u.stdout);
    assert.equal(fs.existsSync(teamCommand(home)), false);
    team = JSON.parse(fs.readFileSync(roster(home), 'utf8'));
    assert.deepEqual(team, {
      orchestrator: { agent: 'my-agent', model: 'my-model' },
      auditor: { agent: 'user-auditor', model: 'user-model' },
    });
  } finally { cleanTeamHome(home); }
});
