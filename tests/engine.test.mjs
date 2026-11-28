// End-to-end tests of the engine in a temporary HOME. External commands are never run (--no-exec).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { applyJsonEdits, revertJsonEdits, plan as planActions, apply as applyActions, undo as undoActions } from '../scripts/lib/fsops.mjs';
import { diffModels } from '../scripts/models-refresh.mjs';
import { releaseNotes } from '../scripts/release.mjs';
import { prereqFor, antigravityPrereqs, bunInstall, bunPathCommand } from '../scripts/lib/system.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { detectTerminals, terminalCommands, gitBashActions, stillNeeded, shellNotice, gitBashPath } from '../scripts/lib/terminals.mjs';
import { vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { shellEdit } from '../scripts/lib/adapters/opencode-v2.mjs';
import { npmSpec, PINS } from '../scripts/lib/pins.mjs';
import { compare as compareVersions } from '../scripts/lib/node-runtime.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--profile', 'vertex-gemini', '--adhd-always', '--ponytail-mode', 'lite'];

// The host Node must not decide whether Context Mode is planned (it needs Node 24.15+); child engines inherit this.
process.env.LEAN_AGENTS_NODE ??= '24.22.2';
// The Claude adapter respects an exported DISABLE_AUTOUPDATER (#284); a developer shell must not change what these tests expect.
delete process.env.DISABLE_AUTOUPDATER;

function lean(home, args, env = process.env) {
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
  assert.equal(oc.agents.plan.model, 'google-vertex/gemini-4-argon');
  assert.ok(oc.mcp.servers.serena && oc.mcp.servers.playwright && oc.mcp.servers['context-mode']);
  assert.equal(oc.share, 'disabled');

  assert.match(fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8'), /^# My rules\n[\s\S]*lean-agents:start/);
  assert.match(fs.readFileSync(path.join(home, '.claude', 'agents', 'explore.md'), 'utf8'), /model: haiku/);
  assert.match(fs.readFileSync(path.join(home, '.config', 'opencode', 'agents', 'planner.md'), 'utf8'), /model: google-vertex\/gemini-4-argon/);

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
  assert.match(out, /This restores \d+ files and undoes 3 commands\./);
  assert.match(out, /- undo: do another thing \(claude\)/);
  assert.match(out, /- undo: do something/);
  assert.doesNotMatch(out, /do without undo/);
  assert.match(out, /Nothing changed\./);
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
  ]) assert.ok(rules.includes(text), text);
  const core = fs.readFileSync(path.join(ROOT, 'core', 'AGENTS.md'), 'utf8');
  for (const placeholder of ['{{LANG_RULE}}', '{{SERENA_HINT}}', '{{TOOL_RULES}}']) assert.ok(core.includes(placeholder), placeholder);
  assert.ok(Buffer.byteLength(core) <= 1600, 'core/AGENTS.md stays within the 1,600-byte limit');
});

test('AGENTS.es.md mirrors the English rules line for line, placeholders included', () => {
  const lines = (name) => fs.readFileSync(path.join(ROOT, 'core', name), 'utf8').trimEnd().split('\n');
  const en = lines('AGENTS.md');
  const es = lines('AGENTS.es.md');
  const slots = (rows) => rows.flatMap((line, i) => (line.match(/\{\{\w+\}\}/g) ?? []).map((p) => `${i}:${p}`));
  assert.equal(es.length, en.length, 'one Spanish line per English rule');
  assert.deepEqual(slots(es), slots(en), 'placeholders sit on the same lines');
  assert.ok(fs.statSync(path.join(ROOT, 'core', 'AGENTS.es.md')).size <= 2000, 'core/AGENTS.es.md stays within the 2,000-byte limit');
});

test('rules say when to use each installed tool', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'playwright', '--lang', 'en', '--privacy', 'standard']);
  const rules = fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8');
  for (const text of ['ctx_batch_execute', 'ctx_fetch_and_index', 'Playwright', 'ToolSearch']) assert.ok(rules.includes(text), text);
  assert.doesNotMatch(rules, /Serena|\{\{/);
});

test('OpenCode 1.x gets singular keys, no Context Mode MCP, and a clean uninstall', () => {
  const home = userHome();
  const before = snapshot(home);
  assert.match(lean(home, ['--dry-run', '--yes', '--no-exec', '--agents', 'opencode-v1', '--tools', 'context-mode', '--lang', 'en']), /npm install -g context-mode@\d/);
  const args = ['--yes', '--no-exec', '--agents', 'opencode-v1', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--profile', 'anthropic-api', '--ponytail-mode', 'lite'];
  lean(home, args);
  const oc = parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8'), [], { allowTrailingComma: true });
  assert.equal(oc.agent.plan.model, 'anthropic/claude-opus-5-5');
  assert.ok(oc.mcp.serena.enabled && oc.mcp.playwright.enabled);
  assert.equal(oc.mcp['context-mode'], undefined);
  assert.deepEqual(oc.plugin, [npmSpec('context-mode'), npmSpec('ponytail'), npmSpec('opencode-dcp')]);
  assert.equal(oc.compaction.reserved, 40000);
  assert.equal(oc.autoupdate, false);
  assert.equal(oc.experimental.openTelemetry, false);
  assert.deepEqual(oc.disabled_providers, ['opencode']);
  assert.equal(oc.agents ?? oc.plugins ?? oc.update ?? oc.policies, undefined, 'no 2.x keys');
  const dcp = parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'dcp.jsonc'), 'utf8'));
  assert.deepEqual([dcp.compress.minContextLimit, dcp.compress.maxContextLimit], [100000, 160000]);

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const now = snapshot(home);
  const left = Object.keys(now).filter((f) => !f.startsWith('.config/lean-agents/'));
  assert.deepEqual(left.sort(), Object.keys(before).sort(), 'no files may be left behind');
  assert.equal(now['.config/opencode/opencode.jsonc'], before['.config/opencode/opencode.jsonc']);
});

test('OpenCode 1.x and 2.x cannot be configured together', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec', '--dry-run', '--agents', 'opencode-v1,opencode-v2'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pick one/);
});

test('unknown tools are rejected and DCP only applies to OpenCode 1.x', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const base = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--privacy', 'standard', '--lang', 'en', '--profile', 'anthropic-api'];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...base, '--tools', 'playwrite'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown tools: playwrite/);
  lean(home, [...base, '--all-tools']);
  const { tools } = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8')).options;
  assert.ok(tools.includes('playwright') && !tools.includes('dcp'));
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

test('XDG_CONFIG_HOME inside --home moves the OpenCode and Ponytail config', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const xdg = path.join(home, 'xdg');
  lean(home, [...ALL, '--agents', 'opencode-v2'], { ...process.env, XDG_CONFIG_HOME: xdg });
  assert.ok(fs.existsSync(path.join(xdg, 'opencode', 'opencode.jsonc')));
  assert.ok(fs.existsSync(path.join(xdg, 'opencode', 'agents', 'planner.md')));
  if (process.platform !== 'win32') assert.ok(fs.existsSync(path.join(xdg, 'ponytail', 'config.json')));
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
  for (const name of ['rtk', 'context-mode']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // the lean-update skill install
  const args = ['--yes', '--agents', 'opencode-v1', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: { ...process.env, PATH: bin } });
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
  const env = { PATH: process.env.PATH, NVM_DIR: path.join(home, '.nvm'), HOME: home };
  const main = path.join(ROOT, 'scripts', 'lean.mjs');
  const run = (...args) => spawnSync(process.execPath, [main, '--home', home, ...args], { encoding: 'utf8', env });
  const setup = ['--no-exec', '--yes', '--agents', 'claude', '--tools', 'ponytail', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
  const inst = run(...setup);
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);

  // A 1.2.1 state: the hash came from the json step, before `claude plugin` added the keys below.
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const f of state.files) if (f.path === settings) { delete f.userHash; delete f.ignore; }
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const before = parse(fs.readFileSync(settings, 'utf8'));
  // ponytail only: on Node < 24.15 context-mode runs as an MCP server and its plugin keys are not ours.
  before.enabledPlugins = { 'ponytail@ponytail': true };
  before.extraKnownMarketplaces = {
    ponytail: { source: { source: 'github', repo: 'DietrichGebert/ponytail' } },
  };
  fs.writeFileSync(settings, `${JSON.stringify(before, null, 2)}\n`);
  const row = () => run('--doctor').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
  assert.match(row(), /edited since install/, 'the stale hash must show before --update');

  const upd = run('--update', '--no-exec', '--yes');
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.doesNotMatch(row(), /edited since install/);

  // A key lean-agents does not write is still the user's edit.
  const after = parse(fs.readFileSync(settings, 'utf8'));
  after.myOwnKey = 1;
  fs.writeFileSync(settings, `${JSON.stringify(after, null, 2)}\n`);
  assert.match(row(), /edited since install/);
});

test('--update refreshes the user hash only when the file is exactly lean-agents\' JSON plus plugin keys (#492)', () => {
  const main = path.join(ROOT, 'scripts', 'lean.mjs');
  const plugins = {
    enabledPlugins: { 'context-mode@context-mode': true, 'ponytail@ponytail': true },
    extraKnownMarketplaces: {
      'context-mode': { source: { source: 'github', repo: 'mksglu/context-mode' } },
      ponytail: { source: { source: 'github', repo: 'DietrichGebert/ponytail' } },
    },
  };
  const setup = () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, '{"model":"opus"}\n');
    const env = { PATH: process.env.PATH, NVM_DIR: path.join(home, '.nvm'), HOME: home };
    const run = (...args) => spawnSync(process.execPath, [main, '--home', home, ...args], { encoding: 'utf8', env });
    const inst = run('--no-exec', '--yes', '--agents', 'claude', '--tools', 'context-mode,ponytail', '--privacy', 'standard', '--lang', 'en', '--profile', 'none');
    assert.equal(inst.status, 0, inst.stdout + inst.stderr);
    // A 1.2.1 state: no user-only hash, so --doctor compares the whole file.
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
    const row = () => run('--doctor').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
    const update = () => {
      const r = run('--update', '--no-exec', '--yes');
      assert.equal(r.status, 0, r.stdout + r.stderr);
    };
    return { home, settings, run, write, row, update };
  };

  // (a) A user key present before --update is not blessed by the hash refresh.
  const a = setup();
  a.write({ myOwnKey: 1 });
  assert.match(a.row(), /edited since install/, 'the stale hash shows before --update');
  a.update();
  assert.match(a.row(), /edited since install/, 'a user key before --update still shows edited');

  // (b) A user hook present before --update is not blessed either.
  const b = setup();
  b.write({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }] } });
  b.update();
  assert.match(b.row(), /edited since install/, 'a user hook before --update still shows edited');

  // (c) A changed marketplace repo is an edit, not one of our keys.
  const c = setup();
  const cj = c.write();
  cj.extraKnownMarketplaces.ponytail.source.repo = 'someone/other';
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

test('an rtk older than the pinned min skips the rtk steps and says how to update (#467)', { skip: process.platform === 'win32' }, () => {
  const run = (v) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
    fs.writeFileSync(path.join(bin, 'rtk'), `#!/bin/sh\necho "rtk ${v}"\n`, { mode: 0o755 });
    const args = ['--yes', '--dry-run', '--json', '--agents', 'opencode-v1', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: { ...process.env, PATH: bin } });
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
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v1', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none']);
  const doc = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--doctor'], { encoding: 'utf8', env: { ...process.env, PATH: bin } });
  assert.match(doc.stdout, /rtk on PATH.*0\.42\.0, older than v1\.2\.0/);
});

test('winget installs accept agreements, or they stop at a prompt without a TTY', () => {
  for (const tool of ['rtk', 'serena']) assert.ok(prereqFor(tool, 'winget').install[0].includes('--accept-package-agreements'));
});

const NEW = ['--yes', '--no-exec', '--agents', 'copilot-cli,antigravity', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--profile', 'none', '--adhd-always', '--ponytail-mode', 'off'];

test('Copilot CLI and Antigravity: files, kept user values, full uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const copilot = path.join(home, '.copilot');
  const gemini = path.join(home, '.gemini', 'config');
  fs.mkdirSync(copilot, { recursive: true });
  fs.mkdirSync(gemini, { recursive: true });
  fs.writeFileSync(path.join(copilot, 'copilot-instructions.md'), '# mine\n');
  fs.writeFileSync(path.join(copilot, 'mcp-config.json'), '{\n  "mcpServers": { "playwright": { "type": "http", "url": "https://mine" } }\n}\n');
  fs.writeFileSync(path.join(gemini, 'mcp_config.json'), '{\n  // keep me\n  "mcpServers": {}\n}\n');
  const before = snapshot(home);
  lean(home, NEW);

  const rules = fs.readFileSync(path.join(copilot, 'copilot-instructions.md'), 'utf8');
  assert.match(rules, /^# mine/);
  assert.match(rules, /lean-agents:start/);
  const mcp = JSON.parse(fs.readFileSync(path.join(copilot, 'mcp-config.json'), 'utf8')).mcpServers;
  assert.equal(mcp.playwright.url, 'https://mine');
  assert.equal(mcp.serena.type, 'local');
  assert.equal(mcp.serena.command, 'uvx');
  assert.ok(!mcp['context-mode'], 'Context Mode comes from the plugin, never also as MCP');
  assert.equal(JSON.parse(fs.readFileSync(path.join(copilot, 'settings.json'), 'utf8')).autoUpdate, false);
  const agent = fs.readFileSync(path.join(copilot, 'agents', 'explore.agent.md'), 'utf8');
  assert.match(agent, /^model: claude-haiku-5\.5$/m);
  assert.match(agent, /^tools: \["read","search"\]$/m);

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

test('--all-tools leaves out opt-in tools; --tools adds them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const all = lean(home, [...NEW, '--dry-run']);
  assert.ok(!all.includes('gsd-core'));
  assert.match(all, /tools: .*codeburn/);
  assert.ok(!/tools: .*autoskills/.test(all));
  const some = lean(home, [...NEW, '--dry-run', '--tools', 'gsd,autoskills']);
  assert.match(some, /@opengsd\/gsd-core@\d[\d.]* --copilot --global/);
  assert.match(some, /@opengsd\/gsd-core@\d[\d.]* --antigravity --global/);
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

test('GSD plans --cursor and skips agents without an installer instead of crashing', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const out = lean(home, ['--no-exec', '--yes', '--dry-run', '--agents', 'cursor,vscode-copilot', '--tools', 'gsd']);
  assert.match(out, /@opengsd\/gsd-core@\d[\d.]* --cursor --global/);
  assert.match(out, /no installer for vscode-copilot: skipped/);
});

test('Context Mode v2: Copilot CLI adds only the MCP server (undo: mcp remove), Antigravity skips with a note', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const out = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'copilot-cli,antigravity', '--tools', 'context-mode', '--lang', 'en']);
  assert.match(out, /\$ node .*copilot-context-mode\.mjs/);
  assert.match(out, /context-mode setup --print copilot-cli/);
  assert.match(out, /no Antigravity agent id in v2\.1\.7/);
  assert.ok(!/plugin install/.test(out));
});

test('--uninstall leaves Copilot mcp-config.json valid (mcpServers present) or removes the file lean-agents created', () => {
  const run = (home, before) => {
    const file = path.join(home, '.copilot', 'mcp-config.json');
    if (before) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, before); }
    lean(home, ['--yes', '--no-exec', '--agents', 'copilot-cli', '--tools', 'serena', '--lang', 'en']);
    // `copilot mcp add` / `remove` rewrite the file, so it no longer matches lean-agents' hash.
    fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n`);
    lean(home, ['--uninstall', '--yes', '--no-exec']);
    return file;
  };
  const created = run(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-')));
  assert.ok(!fs.existsSync(created), 'a file lean-agents created is removed');
  const kept = run(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-')), '{ "other": 1 }\n');
  const after = JSON.parse(fs.readFileSync(kept, 'utf8'));
  assert.equal(after.other, 1);
  assert.deepEqual(after.mcpServers, {});
});

test('--doctor reports a skipped Context Mode as a note, not an error', () => {
  const state = { version: 'test', options: { agents: ['copilot-cli'], tools: ['rtk', 'context-mode'], privacy: 'standard' }, files: [], commands: [] };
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
const oldNode = (nvm, extra = {}) => ({ ...process.env, LEAN_AGENTS_NODE: '22.20.0', NVM_DIR: nvm, ...extra });

test('the engine drops Context Mode and GSD on an old Node without nvm, with the one-line reason', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const plan = (node) => lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'copilot-cli', '--tools', 'context-mode,gsd', '--lang', 'en'], { ...process.env, LEAN_AGENTS_NODE: node, NVM_DIR: path.join(home, 'no-nvm') });
  const old = plan('22.23.4');
  assert.match(old, /context-mode needs Node >=24\.15\.0, found 22\.23\.4: skipped\. Install nvm or Node 24\.15\+, then run --update\./);
  assert.match(old, /gsd needs Node >=24\.0\.0, found 22\.23\.4: skipped/);
  assert.ok(!/tools: .*(context-mode|gsd)/.test(old));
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
  // A rerun changes nothing; on a new Node the entry flips back to npx.
  const before = fs.readFileSync(ocFile, 'utf8');
  lean(home, args, oldNode(nvm));
  assert.equal(fs.readFileSync(ocFile, 'utf8'), before);
  lean(home, args, { ...process.env, LEAN_AGENTS_NODE: '24.22.2', NVM_DIR: nvm });
  assert.deepEqual(JSON.parse(fs.readFileSync(ocFile, 'utf8')).mcp.servers['context-mode'].command.slice(0, 2), ['npx', '-y']);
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
  const record = { desc: 'Context Mode MCP server (user scope)', ok: true, undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'context-mode']] };
  state.commands = [record];
  fs.writeFileSync(stateFile, JSON.stringify(state));
  const plan = (rec) => { state.commands = rec; fs.writeFileSync(stateFile, JSON.stringify(state)); return lean(home, ['--yes', '--dry-run', '--agents', 'claude', '--tools', 'context-mode', '--lang', 'en'], { ...process.env, LEAN_AGENTS_NODE: '24.22.2', NVM_DIR: nvm }); };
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

test('copilot-context-mode.mjs finds the package next to the linked command, and says where it looked when it cannot', { skip: process.platform === 'win32' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-cm-'));
  const nodeDir = path.dirname(process.execPath);
  const tools = path.join(tmp, 'tools');
  fs.mkdirSync(tools);
  // Only node and npm: a real global context-mode on the developer's PATH must not leak in.
  for (const bin of ['node', 'npm']) fs.symlinkSync(path.join(nodeDir, bin), path.join(tools, bin));
  const stub = path.join(tmp, 'stub');
  fs.mkdirSync(stub);
  fs.writeFileSync(path.join(stub, 'copilot'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${tmp}/calls.txt"\n`, { mode: 0o755 });
  const run = (extra) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'copilot-context-mode.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmp, NPM_CONFIG_PREFIX: path.join(tmp, 'elsewhere'), PATH: [...extra, stub, tools].join(path.delimiter) },
  });
  // Windows-style layout: the shim sits next to node_modules, and `npm root -g` points somewhere else.
  const prefix = path.join(tmp, 'prefix');
  fs.mkdirSync(path.join(prefix, 'node_modules', 'context-mode'), { recursive: true });
  fs.writeFileSync(path.join(prefix, 'node_modules', 'context-mode', 'server.mjs'), '');
  fs.writeFileSync(path.join(prefix, 'context-mode'), '#!/bin/sh\n', { mode: 0o755 });
  const found = run([prefix]);
  assert.equal(found.status, 0, found.stderr);
  assert.match(fs.readFileSync(path.join(tmp, 'calls.txt'), 'utf8'), new RegExp(`mcp add context-mode -- .*${path.join('prefix', 'node_modules', 'context-mode', 'server.mjs').replace(/[\\/]/g, '[\\\\/]')} --agent copilot-cli`));
  const missing = run([]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /context-mode 2 not found under npm root -g \(looked in: .*elsewhere.*\); run npm i -g context-mode@2\.1\.4/);
});

test('GSD defaults use profile models, and existing defaults survive uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const file = path.join(home, '.gsd', 'defaults.json');
  fs.mkdirSync(path.dirname(file));
  const mine = '{\n  "model_overrides": { "gsd-planner": "mine" }\n}\n';
  fs.writeFileSync(file, mine);
  lean(home, [...NEW, '--agents', 'copilot-cli', '--tools', 'gsd']);
  const on = JSON.parse(fs.readFileSync(file, 'utf8')).model_overrides;
  assert.equal(on['gsd-planner'], 'mine');
  assert.equal(on['gsd-debugger'], 'claude-opus-5.5');
  assert.equal(on['gsd-plan-checker'], 'claude-haiku-5.5');
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(fs.readFileSync(file, 'utf8'), mine);
});

test('every GSD defaults file maps agents to tiers of its profile', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'profiles'), { withFileTypes: true }).filter((e) => e.isDirectory());
  assert.ok(dirs.length >= 6);
  for (const d of dirs) {
    const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles', `${d.name}.json`), 'utf8'));
    const gsd = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles', d.name, 'gsd-defaults.json'), 'utf8'));
    for (const tier of Object.values(gsd.model_overrides)) assert.ok(profile.tiers[tier], `${d.name}: ${tier}`);
  }
});

test('adhd-skill flips the flag in every installed copy and back', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const a = path.join(home, '.claude', 'plugins', 'cache', 'i-have-adhd', 'i-have-adhd', '0.4.1', 'skills', 'i-have-adhd', 'SKILL.md');
  const b = path.join(home, '.agents', 'skills', 'i-have-adhd', 'SKILL.md');
  const text = '---\nname: i-have-adhd\ndisable-model-invocation: true\n---\nbody\n';
  for (const f of [a, b]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  const script = (mode, h) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'adhd-skill.mjs'), mode, h], { encoding: 'utf8' }).status;
  assert.equal(script('on', home), 0);
  for (const f of [a, b]) assert.match(fs.readFileSync(f, 'utf8'), /disable-model-invocation: false/);
  assert.equal(script('off', home), 0);
  for (const f of [a, b]) assert.equal(fs.readFileSync(f, 'utf8'), text);
  assert.equal(script('on', fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'))), 1, 'a missing skill must fail the install');
});

test('diffModels skips models the profile already uses and models with other outputs (issue #6)', () => {
  const text = { output: ['text'] };
  const catalog = { acme: { models: {
    'k-3': { id: 'k-3', family: 'k', release_date: '2026-01-01', modalities: text },
    'k-3.1-pro': { id: 'k-3.1-pro', family: 'k', release_date: '2026-02-01', modalities: text },
    'f-1': { id: 'f-1', family: 'f', release_date: '2026-01-01', modalities: text },
    'f-image': { id: 'f-image', family: 'f', release_date: '2026-03-01', modalities: { output: ['text', 'image'] } },
  } } };
  const tiers = { balanced: { model: 'acme/k-3' }, strong: { model: 'acme/k-3.1-pro' }, fast: { model: 'acme/f-1' } };
  assert.deepEqual(diffModels([{ name: 'p', tiers }], catalog), { missing: [], newer: [] });
  catalog.acme.models['f-2'] = { id: 'f-2', family: 'f', release_date: '2026-02-01' };
  assert.deepEqual(diffModels([{ name: 'p', tiers }], catalog).newer, [{ profile: 'p', model: 'acme/f-1', latest: 'acme/f-2' }]);
});

test('diffModels reports missing IDs and newer family members, and skips aliases', () => {
  const catalog = { acme: { models: {
    'a-1': { id: 'a-1', family: 'a', release_date: '2026-01-01' },
    'a-2': { id: 'a-2', family: 'a', release_date: '2026-02-01' },
    'a-3': { id: 'a-3', family: 'a', release_date: '2026-03-01' },
    'b-1': { id: 'b-1', family: 'b', release_date: '2026-09-01' },
  } } };
  const tiers = { fast: { model: 'acme/a-1' }, balanced: { model: 'acme/b-1' }, strong: { model: 'acme/gone' }, alias: { model: 'opus' } };
  assert.deepEqual(diffModels([{ name: 'p', tiers }], catalog), {
    missing: [{ profile: 'p', model: 'acme/gone' }],
    newer: [{ profile: 'p', model: 'acme/a-1', latest: 'acme/a-3' }],
  });
});

test('--home reaches child tools, and a failed undo exits 1', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-real-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const rtk = path.join(bin, 'rtk');
  fs.writeFileSync(rtk, '#!/bin/sh\necho "$XDG_CONFIG_HOME" > "$HOME/rtk-ran"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'context-mode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // the lean-update skill install
  const env = { ...process.env, HOME: real, XDG_CONFIG_HOME: path.join(real, '.config'), PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const engine = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  const r = engine(['--yes', '--agents', 'opencode-v1', '--tools', 'rtk', '--privacy', 'standard', '--lang', 'en', '--profile', 'none']);
  assert.equal(r.status, 0, r.stdout);
  assert.ok(!fs.existsSync(path.join(real, 'rtk-ran')));
  assert.equal(fs.readFileSync(path.join(home, 'rtk-ran'), 'utf8').trim(), path.join(home, '.config'));

  assert.notEqual(engine(['--uninstall', '--yes', '--no-exec']).status, 0, 'undo commands would be lost');
  fs.writeFileSync(rtk, '#!/bin/sh\nexit 1\n');
  assert.equal(engine(['--uninstall', '--yes']).status, 1);
});

test('GSD ignores --profile when no OpenCode agent is selected', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, [...NEW, '--agents', 'copilot-cli', '--tools', 'gsd', '--profile', 'anthropic-api']);
  const models = JSON.parse(fs.readFileSync(path.join(home, '.gsd', 'defaults.json'), 'utf8')).model_overrides;
  assert.equal(models['gsd-debugger'], 'claude-opus-5.5');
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

const NET_BASE = ['--yes', '--no-exec', '--no-tools', '--lang', 'en', '--profile', 'anthropic-api'];
const SWITCHES = {
  claude: (s) => Object.keys(parse(s['.claude/settings.json']).env).filter((k) => /^DISABLE_|NONESSENTIAL|DO_NOT_TRACK/.test(k)).sort(),
  'opencode-v2': (s) => { const c = parse(s['.config/opencode/opencode.jsonc'] ?? '{}'); return { share: c.share, update: c.update, policies: c.policies }; },
  'opencode-v1': (s) => { const c = parse(s['.config/opencode/opencode.jsonc'] ?? '{}'); return { share: c.share, autoupdate: c.autoupdate, otel: c.experimental?.openTelemetry, disabled: c.disabled_providers }; },
  'copilot-cli': (s) => parse(s['.copilot/settings.json'] ?? '{}').autoUpdate,
};
const switchesFor = (agents, flags) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(home, [...NET_BASE, '--agents', agents.join(','), ...flags]);
  const s = snapshot(home);
  return Object.fromEntries(agents.map((a) => [a, SWITCHES[a](s)]));
};

test('--network off turns every telemetry, update and outbound switch off and is recorded', () => {
  const deny = [{ effect: 'deny', action: 'provider.use', resource: 'opencode' }];
  assert.deepEqual(switchesFor(['claude', 'opencode-v2', 'copilot-cli'], ['--network', 'off']), {
    claude: ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'DISABLE_AUTOUPDATER', 'DISABLE_BUG_COMMAND', 'DISABLE_ERROR_REPORTING', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK'],
    'opencode-v2': { share: 'disabled', update: 'disable', policies: deny },
    'copilot-cli': false,
  });
  assert.deepEqual(switchesFor(['opencode-v1'], ['--network', 'off'])['opencode-v1'], { share: 'disabled', autoupdate: false, otel: false, disabled: ['opencode'] });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(home, [...NET_BASE, '--agents', 'claude', '--network', 'off']);
  const { options } = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual(options.network, { telemetry: 'off', autoUpdate: 'off', outbound: 'off' });
  assert.equal(options.privacy, 'strict');
});

test('--privacy strict equals --network off; --network on and the --yes default set no switch', () => {
  const agents = ['claude', 'opencode-v2', 'copilot-cli'];
  assert.deepEqual(switchesFor(agents, ['--privacy', 'strict']), switchesFor(agents, ['--network', 'off']));
  // Self-updaters are off for every managed install, whatever the network choice (#182).
  const none = { claude: ['DISABLE_AUTOUPDATER'], 'opencode-v2': { share: undefined, update: 'disable', policies: undefined }, 'copilot-cli': false };
  assert.deepEqual(switchesFor(agents, ['--network', 'on']), none);
  assert.deepEqual(switchesFor(agents, []), none);
});

test('the research agent keeps its web tools unless outbound is off', () => {
  const research = (flags) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
    lean(home, [...NET_BASE, '--agents', 'claude,copilot-cli', ...flags]);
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
  const out = lean(home, ['--yes', '--no-exec', '--dry-run', '--lang', 'en', '--profile', 'anthropic-api', '--agents', 'claude', '--all-tools', '--network', 'off']);
  for (const t of ['serena', 'codeburn', 'ponytail']) assert.match(out, new RegExp(t, 'i'));
});

test('one category flag overrides the preset', () => {
  const r = switchesFor(['claude', 'opencode-v2'], ['--network', 'off', '--auto-update', 'on']);
  // an explicit --auto-update on writes no updater switch (#284)
  assert.deepEqual(r.claude, ['DISABLE_BUG_COMMAND', 'DISABLE_ERROR_REPORTING', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK']);
  assert.equal(r['opencode-v2'].update, undefined);
  const all = switchesFor(['claude', 'opencode-v1', 'copilot-cli'], ['--auto-update', 'on']);
  assert.ok(!all.claude.includes('DISABLE_AUTOUPDATER') && all['opencode-v1'].autoupdate === undefined && all['copilot-cli'] === undefined);
  // the choice is saved, so --update keeps it
  const kept2 = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(kept2, [...NET_BASE, '--agents', 'claude', '--auto-update', 'on']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(kept2, '.config', 'lean-agents', 'state.json'), 'utf8')).options.keepUpdater, true);
  lean(kept2, ['--update', '--yes', '--no-exec']);
  assert.ok(!('DISABLE_AUTOUPDATER' in parse(fs.readFileSync(path.join(kept2, '.claude', 'settings.json'), 'utf8')).env));
  // a plain preset on keeps the managed default and says why
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  assert.match(lean(home, [...NET_BASE, '--agents', 'claude', '--network', 'on'], { PATH: process.env.PATH, NVM_DIR: process.env.NVM_DIR ?? '', HOME: home }), /auto-update: claude keep their own updater off because --update owns updates/);
  // a DISABLE_AUTOUPDATER the user already exported is respected
  const envHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  const kept = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', envHome, ...NET_BASE, '--agents', 'claude'], { encoding: 'utf8', env: { PATH: process.env.PATH, NVM_DIR: process.env.NVM_DIR ?? '', HOME: envHome, DISABLE_AUTOUPDATER: '0' } });
  assert.equal(kept.status, 0, kept.stderr);
  assert.ok(!('DISABLE_AUTOUPDATER' in parse(fs.readFileSync(path.join(envHome, '.claude', 'settings.json'), 'utf8')).env));
  assert.deepEqual(switchesFor(['claude'], ['--telemetry', 'off']).claude, ['DISABLE_AUTOUPDATER', 'DISABLE_ERROR_REPORTING', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK']);
  const bad = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--outbound', 'maybe'], { encoding: 'utf8' });
  assert.match(bad.stderr, /--outbound takes on or off/);
});

test('self-updaters: off by default for opencode-v1, kept when the user set them, undone on uninstall (#182)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  const cfg = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, '{ "autoupdate": true }\n');
  const out = lean(home, [...NET_BASE, '--agents', 'opencode-v1,claude,copilot-cli']);
  assert.equal(parse(fs.readFileSync(cfg, 'utf8')).autoupdate, true);
  assert.match(out, /kept your values for: autoupdate/);
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(parse(fs.readFileSync(cfg, 'utf8')).autoupdate, true);
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-net-'));
  lean(fresh, [...NET_BASE, '--agents', 'opencode-v1,claude,copilot-cli']);
  const s = snapshot(fresh);
  assert.equal(parse(s['.config/opencode/opencode.jsonc']).autoupdate, false);
  assert.equal(parse(s['.claude/settings.json']).env.DISABLE_AUTOUPDATER, '1');
  assert.equal(parse(s['.copilot/settings.json']).autoUpdate, false);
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
  const { shareProxy, redactUrl } = await import('../scripts/lib/network.mjs');
  assert.equal(redactUrl('http://ci:p@ss@host:3128'), 'http://***@host:3128');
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
    const { SystemRoot, PATHEXT } = process.env;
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

test('undocumented settings: asked only when relevant, kept when another agent set them up, never guessed', async () => {
  const { unverifiedItems, notesFile } = await import('../scripts/lib/unverified.mjs');
  const { preset } = await import('../scripts/lib/network.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const o = (agents, tools, net) => ({ agents, tools, network: preset(net) });
  const ids = (items) => items.map((i) => `${i.id}${i.kept ? ':kept' : ''}`);
  assert.deepEqual(ids(unverifiedItems(o(['claude'], ['rtk'], 'on'), home, { platform: 'darwin', env: {} })), []);
  assert.deepEqual(ids(unverifiedItems(o(['antigravity'], ['serena', 'playwright', 'gsd', 'autoskills', 'dcp'], 'off'), home, { platform: 'darwin', env: {} })),
    ['antigravity', 'serena', 'download-hosts', 'dcp', 'gsd', 'autoskills']);
  assert.deepEqual(ids(unverifiedItems(o(['claude'], ['gsd'], 'on'), home, { platform: 'win32', env: { https_proxy: 'http://p:1' } })), ['winget-proxy', 'download-hosts']);
  fs.mkdirSync(path.join(home, '.serena'));
  fs.writeFileSync(path.join(home, '.serena', 'serena_config.yml'), 'x: 1\n');
  fs.mkdirSync(path.join(home, '.gsd'));
  const gsd = path.join(home, '.gsd', 'defaults.json');
  fs.writeFileSync(gsd, '{}\n');
  const both = o(['claude'], ['serena', 'gsd'], 'off');
  assert.deepEqual(ids(unverifiedItems(both, home, { platform: 'darwin', env: {} })), ['serena:kept', 'gsd:kept']);
  assert.deepEqual(ids(unverifiedItems(both, home, { platform: 'darwin', env: {}, stateFiles: [{ path: gsd }] })), ['serena:kept', 'gsd']);

  const item = { id: 'serena', label: 'Serena config' };
  const line = notesFile(home, item, 'proxy http://u:s3cret@127.0.0.1:8080');
  assert.equal(line.path, path.join(home, '.config', 'lean-agents', 'notes', 'serena.md'));
  assert.match(line.content, /managed by lean-agents[\s\S]*Source: pasted\n\nproxy http:\/\/\*\*\*@127\.0\.0\.1:8080\n$/);
  assert.match(notesFile(home, item, 'HTTPS_PROXY=u:pw@10.0.0.1:8080 password: hunter2').content, /HTTPS_PROXY=\*\*\*@10\.0\.0\.1:8080 password: \*\*\*\n$/);
  // A relative name is pasted text, even when such a file exists (npm test runs in the repo root).
  assert.match(notesFile(home, item, 'package.json').content, /Source: pasted\n\npackage\.json\n$/);
  const src = path.join(home, 'it-notes.txt');
  fs.writeFileSync(src, 'line 1\nline 2 http://a:b@c\n');
  assert.match(notesFile(home, item, src).content, /Source: .*it-notes\.txt\n\nline 1\nline 2 http:\/\/\*\*\*@c\n$/);
  assert.match(notesFile(home, item, '~/it-notes.txt').content, /Source: .*it-notes\.txt/); // literal-tilde: user-typed input path, not an expected OS path
});

test('--yes keeps every tool default for undocumented settings and writes no notes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  // A host proxy adds the Windows-only winget-proxy item.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?|all)_proxy$/i.test(k)));
  lean(home, ['--yes', '--no-exec', '--agents', 'antigravity', '--tools', 'serena,playwright', '--network', 'off', '--lang', 'en'], env);
  const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual(state.options.unverified, { antigravity: 'default', serena: 'default', 'download-hosts': 'default' });
  assert.ok(!fs.existsSync(path.join(home, '.config', 'lean-agents', 'notes')));
});

test('VS Code Copilot: user MCP and strict settings, shared ~/.copilot files written once, full uninstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const user = vscodeUserDir(home);
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'settings.json'), '{\n  // mine\n  "editor.fontSize": 14\n}\n');
  fs.writeFileSync(path.join(user, 'mcp.json'), '{\n  "servers": { "playwright": { "type": "http", "url": "https://mine" } }\n}\n');
  const before = snapshot(home);
  const out = lean(home, ['--yes', '--no-exec', '--agents', 'vscode-copilot', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--adhd-always', '--ponytail-mode', 'off']);
  assert.match(out, /Caveman skills for VS Code Copilot/);

  const mcp = parse(fs.readFileSync(path.join(user, 'mcp.json'), 'utf8')).servers;
  assert.equal(mcp.playwright.url, 'https://mine');
  assert.equal(mcp.serena.type, 'stdio');
  assert.equal(mcp['context-mode'].command, 'npx');
  const settings = parse(fs.readFileSync(path.join(user, 'settings.json'), 'utf8'));
  assert.equal(settings['editor.fontSize'], 14);
  assert.equal(settings['telemetry.telemetryLevel'], 'off');
  assert.equal(settings['update.mode'], 'none');
  assert.match(fs.readFileSync(path.join(home, '.copilot', 'copilot-instructions.md'), 'utf8'), /lean-agents:start/);
  assert.match(fs.readFileSync(path.join(home, '.copilot', 'agents', 'explore.agent.md'), 'utf8'), /^model: claude-haiku-5\.5$/m);

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);

  // With Copilot CLI too, the shared ~/.copilot files and skills come from one adapter only.
  const both = lean(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-')), ['--yes', '--no-exec', '--dry-run', '--agents', 'copilot-cli,vscode-copilot', '--all-tools', '--privacy', 'standard', '--lang', 'en', '--adhd-always', '--ponytail-mode', 'off']);
  assert.equal(both.match(/copilot-instructions\.md/g).length, 1);
  assert.doesNotMatch(both, /for VS Code Copilot/);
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
  const spelled = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--project', '.', '--doctor'], { encoding: 'utf8', cwd: repo });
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
  const out = lean(home, ['--yes', '--no-exec', '--agents', 'cursor', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--adhd-always', '--ponytail-mode', 'off']);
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

test('VS Code Insiders: its user dir gets MCP and strict settings when it exists, stable too, full uninstall', () => {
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
  for (const user of [vscodeUserDir(home), insiders]) {
    assert.equal(parse(fs.readFileSync(path.join(user, 'mcp.json'), 'utf8')).servers.serena.type, 'stdio', user);
    assert.equal(parse(fs.readFileSync(path.join(user, 'settings.json'), 'utf8'))['telemetry.telemetryLevel'], 'off', user);
  }
  assert.equal(parse(fs.readFileSync(path.join(insiders, 'settings.json'), 'utf8'))['editor.fontSize'], 13);
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.deepEqual(mine(), before);
});

test('with --home, %APPDATA% outside it is never written (Ponytail, VS Code)', { skip: process.platform !== 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-appdata-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2,vscode-copilot', '--tools', 'ponytail,serena', '--privacy', 'strict', '--lang', 'en', '--profile', 'none', '--ponytail-mode', 'lite'], { ...process.env, APPDATA: appData });
  assert.deepEqual(fs.readdirSync(appData), []);
  const roaming = path.join(home, 'AppData', 'Roaming');
  assert.ok(fs.existsSync(path.join(roaming, 'ponytail', 'config.json')));
  assert.ok(fs.existsSync(path.join(roaming, 'Code', 'User', 'mcp.json')));
});

test('playwright-extension: opt-in, written for agents without a browser, never for Claude Code, and undone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const args = ['--yes', '--no-exec', '--lang', 'en', '--privacy', 'standard', '--profile', 'github-copilot', '--adhd-always', '--ponytail-mode', 'off'];
  const all = lean(home, [...args, '--agents', 'opencode-v2', '--all-tools', '--dry-run']);
  assert.ok(!/tools: .*playwright-extension/.test(all));
  assert.ok(!all.includes('Playwright Extension'));

  const before = snapshot(home);
  const out = lean(home, [...args, '--agents', 'opencode-v2,copilot-cli,cursor,vscode-copilot,claude', '--tools', 'playwright-extension']);
  assert.match(out, /chromewebstore\.google\.com\/detail\/playwright-extension\/mmlmfjhmonkocbjadbfplnigmagldckm/);
  assert.match(out, /docs\/browser-extension\.md/);
  assert.ok(!/claude mcp add .*playwright-extension/.test(out));
  assert.ok(!out.includes('PLAYWRIGHT_MCP_EXTENSION_TOKEN'));
  const read = (...p) => parse(fs.readFileSync(path.join(...p), 'utf8'));
  const ext = ['-y', npmSpec('playwright-mcp'), '--extension'];
  assert.deepEqual(read(home, '.config', 'opencode', 'opencode.jsonc').mcp.servers['playwright-extension'].command, ['npx', ...ext]);
  assert.deepEqual(read(home, '.copilot', 'mcp-config.json').mcpServers['playwright-extension'].args, ext);
  assert.deepEqual(read(home, '.cursor', 'mcp.json').mcpServers['playwright-extension'].args, ext);
  assert.deepEqual(read(vscodeUserDir(home), 'mcp.json').servers['playwright-extension'].args, ext);
  for (const f of ['.copilot/mcp-config.json', '.cursor/mcp.json']) assert.ok(!read(home, f).mcpServers.playwright, f);

  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);
});

test('code-mode (#304): opt-in, sets the Claude user env only when absent, warns, and is undone', () => {
  const args = ['--yes', '--no-exec', '--lang', 'en', '--privacy', 'standard', '--profile', 'none', '--agents', 'claude'];
  const env = (h) => parse(fs.readFileSync(path.join(h, '.claude', 'settings.json'), 'utf8')).env ?? {};
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const all = lean(home, [...args, '--all-tools', '--dry-run']);
  assert.ok(!/tools: .*code-mode/.test(all));

  const before = snapshot(home);
  const out = lean(home, [...args, '--tools', 'code-mode']);
  assert.match(out, /resumes only with it on/);
  assert.equal(env(home).CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, '1');
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  const after = Object.fromEntries(Object.entries(snapshot(home)).filter(([f]) => !f.startsWith('.config/lean-agents/')));
  assert.deepEqual(after, before);

  // The user's own value (here: off) is kept on install and on uninstall.
  const mine = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  fs.mkdirSync(path.join(mine, '.claude'));
  fs.writeFileSync(path.join(mine, '.claude', 'settings.json'), '{ "env": { "CLAUDE_CODE_EXPERIMENTAL_CODE_MODE": "0" } }\n');
  lean(mine, [...args, '--tools', 'code-mode']);
  assert.equal(env(mine).CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, '0');
  lean(mine, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(env(mine).CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, '0');
});

test('re-run (#304): --add-tools keeps the saved agents and profile, a plain re-run says it changes them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--tools', 'serena', '--profile', 'vertex-gemini', '--lang', 'en']);
  const add = lean(home, ['--yes', '--no-exec', '--dry-run', '--add-tools', 'code-mode']);
  assert.match(add, /plan for claude, opencode-v2\n/);
  assert.match(add, /tools: rtk, context-mode, serena, code-mode \| .*profile: vertex-gemini/);
  if (compareVersions(PINS['claude-code'].version, '2.1.323') < 0) assert.match(add, /takes effect once the pin moves/);
  assert.ok(!add.includes('Note: your saved setup'));
  const rerun = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--tools', 'serena']);
  assert.match(rerun, /Note: your saved setup is claude, opencode-v2 with profile vertex-gemini; this run changes it/);
  assert.ok(!lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'opencode-v2,claude', '--tools', 'serena', '--profile', 'vertex-gemini']).includes('Note: your saved setup'), 'same agents in another order');

  lean(home, ['--yes', '--no-exec', '--add-tools', 'code-mode']);
  const { options } = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual([options.agents, options.tools, options.profile], [['claude', 'opencode-v2'], ['rtk', 'context-mode', 'serena', 'code-mode'], 'vertex-gemini']);
  const run = (h, args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', h, ...args], { encoding: 'utf8' });
  assert.match(run(home, ['--yes', '--no-exec', '--dry-run', '--add-tools', 'nope']).stderr, /unknown tools: nope/);
  assert.match(run(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-')), ['--yes', '--no-exec', '--dry-run', '--add-tools', 'serena']).stderr, /nothing to update/);
});

test('bunInstall: pinned zip, SHA256 check before extraction, undo only for what it installs', () => {
  const { version, sha256 } = PINS.bun;
  const linux = bunInstall('/h', '/h/state', 'linux', null, 'x64');
  assert.equal(linux.run[0].at(-1), `https://github.com/oven-sh/bun/releases/download/bun-v${version}/bun-linux-x64.zip`);
  assert.deepEqual(linux.run[1].slice(2), [linux.run[0][3], sha256['linux-x64']]);
  assert.deepEqual(linux.run[2], ['mkdir', '-p', path.join('/h', '.bun', 'bin')]);
  assert.equal(linux.run[3][0], 'unzip');
  assert.equal(linux.undo[0].at(-1), path.join('/h', '.bun'));
  assert.match(bunInstall('/h', '/h/state', 'linux', null, 'arm64').run[0].at(-1), /bun-linux-aarch64\.zip$/);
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

test('playwright-extension alone adds no Playwright rule lines for a Claude-only install', () => {
  const args = ['--yes', '--no-exec', '--lang', 'en', '--privacy', 'standard', '--tools', 'playwright-extension'];
  const rules = (agents) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    lean(home, [...args, '--agents', agents]);
    return fs.readFileSync(path.join(home, '.config', 'lean-agents', 'AGENTS.md'), 'utf8');
  };
  assert.doesNotMatch(rules('claude'), /Playwright/);
  assert.match(rules('opencode-v2'), /Playwright/);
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
  assert.match(plan, /skills@\d[\d.]* add stablyai\/orca#[0-9a-f]{40} --skill orca-cli -a claude-code opencode -g -y/);
  lean(home, [...base, '--terminal', 'warp']);
  const oc = parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), 'utf8'), [], { allowTrailingComma: true });
  assert.ok(oc.plugins.includes(npmSpec('warp-opencode')));
  lean(home, ['--uninstall', '--yes']);
  const after = snapshot(home);
  for (const k of Object.keys(before)) assert.equal(after[k], before[k], `${k} restored`);

  const v1 = userHome();
  lean(v1, ['--yes', '--no-exec', '--agents', 'opencode-v1', '--tools', 'rtk', '--terminal', 'warp']);
  const oc1 = parse(fs.readFileSync(path.join(v1, '.config', 'opencode', 'opencode.jsonc'), 'utf8'), [], { allowTrailingComma: true });
  assert.ok(oc1.plugin.includes(npmSpec('warp-opencode')));
});

test('terminals: all-off network prints the Warp and Orca privacy switches', () => {
  const out = lean(userHome(), ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--network', 'off', '--terminal', 'both']);
  assert.match(out, /telemetry_enabled = false/);
  assert.match(out, /DO_NOT_TRACK=1/);
});

const NO_PROXY_ENV = { HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', NO_PROXY: '', http_proxy: '', https_proxy: '', all_proxy: '', no_proxy: '' };

test('--update apps: adoption, hint (not JSON), no dry-run prompt, newer never downgraded, uninstall keeps an adopted app', () => {
  const home = userHome();
  const orcaApp = path.join(home, 'Applications', 'Orca.app');
  fs.mkdirSync(orcaApp, { recursive: true });
  const base = ['--yes', '--no-exec', '--agents', 'claude', '--no-tools', '--network', 'off', '--lang', 'en', '--profile', 'none'];
  const childEnv = (versions) => ({
    PATH: process.env.PATH,
    HOME: home,
    NVM_DIR: process.env.NVM_DIR ?? path.join(home, '.nvm'),
    ...(versions && { LEAN_AGENTS_APP_VERSIONS: JSON.stringify(versions) }),
  });
  const run = (args, versions) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: childEnv(versions) });
  const ok = (args, versions) => { const r = run(args, versions); assert.equal(r.status, 0, r.stderr || r.stdout); return r; };

  ok(base);
  // Non-interactive without the flag: one hint through the normal update-note channel.
  const dry = ok(['--update', '--yes', '--no-exec', '--dry-run'], { orca: '1.4.257' }).stdout;
  assert.match(dry, /Orca app 1\.4\.257 -> 1\.4\.280 is not managed: run --update --install-terminal orca to update it/);
  // --json stdout stays one JSON object; the hint goes to stderr.
  const json = ok(['--update', '--yes', '--no-exec', '--dry-run', '--json'], { orca: '1.4.257' });
  assert.match(json.stderr, /is not managed: run --update --install-terminal orca/);
  assert.doesNotMatch(json.stdout, /not managed/);
  assert.doesNotThrow(() => JSON.parse(json.stdout));
  // A dry run without --yes plans and never waits for an answer.
  const planned = ok(['--update', '--no-exec', '--dry-run'], { orca: '1.4.257' }).stdout;
  assert.match(planned, /Dry run: nothing was changed/);
  assert.match(planned, /is not managed: run --update --install-terminal orca/);
  // Newer than the pin: no row and no downgrade.
  const newer = ok(['--update', '--install-terminal', 'orca', '--yes', '--no-exec', '--dry-run'], { orca: '1.4.300' }).stdout;
  assert.doesNotMatch(newer, /orca app 1\.4\.300/);
  assert.doesNotMatch(newer, /-> 1\.4\.280/);

  // --install-terminal adopts it: state remembers it as adopted and managed.
  ok(['--update', '--install-terminal', 'orca', '--yes', '--no-exec'], { orca: '1.4.257' });
  const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.ok(state.options.installTerminals.includes('orca'));
  assert.ok(state.options.adoptedTerminals.includes('orca'));
  assert.ok(fs.existsSync(orcaApp));

  // Undo never removes an adopted app: no Orca undo command is planned.
  const undo = ok(['--uninstall', '--yes', '--no-exec', '--dry-run']).stdout;
  assert.doesNotMatch(undo, /Orca\.app/);
  assert.ok(fs.existsSync(orcaApp), 'the adopted app stays on disk');
});

test('--update apps: an answered "no" is remembered, not asked again, and --install-terminal overrides it', () => {
  const home = userHome();
  fs.mkdirSync(path.join(home, 'Applications', 'Orca.app'), { recursive: true });
  const base = ['--yes', '--no-exec', '--agents', 'claude', '--no-tools', '--network', 'off', '--lang', 'en', '--profile', 'none'];
  const askEnv = (answer) => ({
    PATH: process.env.PATH,
    HOME: home,
    NVM_DIR: process.env.NVM_DIR ?? path.join(home, '.nvm'),
    LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ orca: '1.4.257' }),
    LEAN_AGENTS_TEST: '1',
    LEAN_AGENTS_TEST_FORCE_ASK: '1',
    LEAN_AGENTS_TEST_APP_ANSWERS: answer,
  });
  const run = (args, answer) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: askEnv(answer) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return r.stdout;
  };
  const state = () => JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8')).options;
  run(base, '');

  const first = run(['--update', '--yes', '--no-exec'], 'n');
  assert.match(first, /is not managed: run --update --install-terminal orca/);
  assert.ok(state().declinedTerminals.includes('orca'));
  assert.ok(!state().adoptedTerminals.includes('orca'));

  // A later --update does not ask again: a "yes" left waiting must not adopt it.
  run(['--update', '--yes', '--no-exec'], 'y');
  assert.ok(state().declinedTerminals.includes('orca'));
  assert.ok(!state().adoptedTerminals.includes('orca'));

  // The explicit flag overrides the remembered no.
  run(['--update', '--install-terminal', 'orca', '--yes', '--no-exec'], '');
  assert.ok(state().adoptedTerminals.includes('orca'));
  assert.ok(!state().declinedTerminals.includes('orca'));
});

test('Orca on Windows: skill for Cursor and VS Code Copilot, telemetry and NO_PROXY commands only for the real home', () => {
  const win = { terminals: ['orca'], agents: ['cursor', 'vscode-copilot'], platform: 'win32' };
  const skill = terminalCommands({ ...win, network: {}, env: {} }).find((c) => c.desc === 'Orca skill orca-cli');
  assert.deepEqual(skill.run[0].slice(-5), ['-a', 'cursor', 'github-copilot', '-g', '-y']);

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
  assert.ok(runs('brew', 'darwin').includes('brew install --cask antigravity'));
  assert.ok(runs('brew', 'darwin').every((r) => !r.startsWith('winget')));
  // Without a package route the app is only a note; a missing CLI is a manual step.
  const linux = antigravityPrereqs('brew', 'linux', home);
  assert.ok(linux.some((c) => c.note) && !linux.some((c) => c.note && c.manual));
  assert.deepEqual(antigravityPrereqs('brew', 'darwin', home, false).filter((c) => c.desc.includes('app')), []);
  // The Windows CLI id has no documented scope, so it is never run; only the app (scope user) is.
  assert.ok(antigravityPrereqs(null, 'win32', home).every((c) => c.manual || c.note));
  assert.ok(!runs('winget', 'win32').some((r) => r.includes('AntigravityCLI')));
});

test('core/pins.json: every pin has version, date and a CI job that exists; no plan fetches @latest or an unpinned skill', () => {
  const ci = ['ci.yml', 'fresh-machine.yml'].map((f) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', f), 'utf8')).join('\n');
  for (const [key, p] of Object.entries(PINS)) {
    // Installer scripts are pinned by SHA256, not by a version number.
    if (p.version !== 'script' && key !== 'warp-app') assert.match(p.version, /^v?\d+\.\d+\.\d+$/, key);
    assert.match(p.verified, /^\d{4}-\d{2}-\d{2}$/, key);
    // A pin may name a job in ci.yml, or a workflow file such as fresh-machine.yml whose jobs cover it.
    const workflow = path.join(ROOT, '.github', 'workflows', `${p.ci}.yml`);
    assert.ok(new RegExp(`^  ${p.ci}:`, 'm').test(ci) || fs.existsSync(workflow), `${key}: no CI job ${p.ci}`);
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const tools = 'serena,playwright,playwright-extension,caveman,i-have-adhd,dcp,codeburn,gsd,autoskills,context-mode';
  const out = ['claude,opencode-v1,copilot-cli,cursor', 'opencode-v2,antigravity,vscode-copilot']
    .map((agents) => lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', agents, '--tools', tools, '--terminal', 'orca'])).join('\n');
  assert.ok(!/@latest/.test(out), 'plan contains @latest');
  for (const line of out.split('\n').filter((l) => /skills[@ ].* add /.test(l))) assert.match(line, /skills@\d[\d.]* add (\S+#[0-9a-f]{40}|estebanmr99\/lean-agents#v\d\S*)\b/, line);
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

test('every agent gets the lean-update skill from the pinned tag, with an undo', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const out = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude,opencode-v2,copilot-cli,vscode-copilot,cursor,antigravity', '--tools', 'rtk']);
  const adds = out.split('\n').filter((l) => /--skill lean-update/.test(l));
  for (const flag of ['claude-code', 'opencode', 'github-copilot', 'cursor', 'antigravity-cli']) {
    assert.equal(adds.filter((l) => l.includes(`-a ${flag} `)).length, 1, flag);
  }
  for (const l of adds) assert.match(l, /skills@\d[\d.]* add estebanmr99\/lean-agents#v\d+\.\d+\.\d+ --skill lean-update/);
});

test('--uninstall removes the lean-update skill', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const log = path.join(bin, 'npx.log');
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  lean(home, ['--yes', '--agents', 'claude', '--no-tools', '--no-core', '--no-gh', '--no-bun', '--lang', 'en', '--profile', 'none'], env);
  lean(home, ['--uninstall', '--yes'], env);
  assert.match(fs.readFileSync(log, 'utf8'), /skills@\d[\d.]* remove lean-update -g -y/);
});

test('the coordinate skill is opt-in: not by default, not with --all-tools, installed when selected, removed by --uninstall', { skip: process.platform === 'win32' }, () => {
  const plan = (args) => lean(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-')), ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--lang', 'en', '--profile', 'none', ...args]);
  assert.doesNotMatch(plan(['--tools', 'rtk']), /--skill coordinate/);
  assert.doesNotMatch(plan(['--all-tools']), /--skill coordinate/);
  assert.match(plan(['--tools', 'coordinate']), /skills@\d[\d.]* add \S+ --skill coordinate -a claude-code -g -y/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const log = path.join(bin, 'npx.log');
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  lean(home, ['--yes', '--agents', 'claude', '--tools', 'coordinate', '--no-core', '--no-gh', '--no-bun', '--lang', 'en', '--profile', 'none'], env);
  assert.match(fs.readFileSync(log, 'utf8'), /--skill coordinate -a claude-code/);
  lean(home, ['--uninstall', '--yes'], env);
  assert.match(fs.readFileSync(log, 'utf8'), /skills@\d[\d.]* remove coordinate -g -y/);
});

test('--uninstall preserves an --adopt record and points --update/--undo at it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const env = { NVM_DIR: path.join(home, '.nvm'), PATH: `${path.join(home, '.nvm', 'versions', 'node', 'v22.20.0', 'bin')}${path.delimiter}${process.env.PATH}` };

  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2', '--lang', 'en', '--profile', 'none'], env);

  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  st.adopt = { files: [], dirs: [], npm: [], backupDir: null };
  fs.writeFileSync(stateFile, JSON.stringify(st));

  const u = lean(home, ['--uninstall', '--yes', '--no-exec'], env);
  assert.ok(u.includes(' kept: the --adopt record; undo it with --adopt --undo'), 'printed instructions');

  const after = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(after.adoptOnly, true);
  assert.ok(after.adopt);
  assert.equal(after.options.migrateOnly, true, 'has options from adopt shape');
  assert.equal(after.files.length, 0);

  const dr = lean(home, ['--adopt', '--undo', '--dry-run'], env);
  assert.ok(dr.includes('--adopt --undo --dry-run: would restore'), 'can dry run undo');

  const engine = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
  const ud = engine(['--update', '--dry-run']);
  assert.notEqual(ud.status, 0);
  assert.ok(ud.stderr.includes('only --adopt ran here'), ud.stderr);
});

test('--update prints old -> new for pins in use; --doctor --json lists them under behind', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  lean(home, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'caveman', '--lang', 'en', '--profile', 'none']);
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.pins.caveman = 'v0.0.1';
  state.pins['codeburn'] = '0.0.1'; // not installed: must not be reported
  fs.writeFileSync(file, JSON.stringify(state));
  const json = JSON.parse(lean(home, ['--doctor', '--no-exec', '--json']));
  assert.deepEqual(json.behind, [{ tool: 'caveman', installed: 'v0.0.1', pinned: PINS.caveman.version }]);
  const plan = JSON.parse(lean(home, ['--update', '--yes', '--no-exec', '--dry-run', '--json']));
  assert.deepEqual(plan.behind, json.behind);
  const out = lean(home, ['--update', '--yes', '--no-exec']);
  assert.match(out, new RegExp(`caveman: v0\\.0\\.1 -> ${PINS.caveman.version.replace(/\./g, '\\.')}`));
  assert.ok(!/codeburn:/.test(out));
  assert.deepEqual(JSON.parse(lean(home, ['--doctor', '--no-exec', '--json'])).behind, []);
});

test('--update installs a pinned npm tool again when it is behind, and records the command once', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const log = path.join(bin, 'calls.log');
  for (const name of ['npm', 'npx', 'context-mode', 'rtk']) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $@" >> "${log}"\n`, { mode: 0o755 });
  // An empty process list: an OpenCode running on the host must not trigger the #488 stop.
  fs.writeFileSync(path.join(bin, 'ps'), '#!/bin/sh\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, LEAN_AGENTS_SKILL_SOURCE: '' };
  const args = ['--yes', '--agents', 'opencode-v1', '--tools', 'context-mode', '--no-gh', '--no-bun', '--lang', 'en', '--profile', 'none'];
  lean(home, args, env);
  assert.ok(!/npm install -g/.test(fs.readFileSync(log, 'utf8')), 'context-mode is on PATH: no install');
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.pins['context-mode'] = '0.0.1';
  fs.writeFileSync(file, JSON.stringify(state));
  lean(home, ['--update', '--yes'], env);
  assert.match(fs.readFileSync(log, 'utf8'), new RegExp(`npm install -g context-mode@${PINS['context-mode'].version.replace(/\./g, '\\.')}`));
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  const descs = after.commands.map((c) => c.desc);
  assert.equal(new Set(descs).size, descs.length, 'no command recorded twice');
});

test('pinned OpenCode plugins: an old unversioned entry is replaced in place, a user-chosen version is kept, uninstall removes the pinned entry', () => {
  const run = (initial) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ plugins: initial }));
    const args = ['--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'ponytail', '--terminal', 'warp', '--lang', 'en', '--profile', 'none'];
    const out = lean(home, args);
    // A user edit after the install keeps uninstall on the per-key revert path instead of restoring the whole backup.
    const edit = () => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('{', '{"theme":"x",'));
    return { home, file, out, edit, plugins: () => parse(fs.readFileSync(file, 'utf8')).plugins };
  };
  const ponytail = npmSpec('ponytail');
  const warp = npmSpec('warp-opencode');

  const old = run(['mine', '@dietrichgebert/ponytail', '@warp-dot-dev/opencode-warp']);
  assert.deepEqual(old.plugins(), ['mine', ponytail, warp]);
  old.edit();
  lean(old.home, ['--yes', '--no-exec', '--uninstall']);
  assert.deepEqual(old.plugins(), ['mine']);

  const own = run(['@dietrichgebert/ponytail@1.2.3']);
  assert.deepEqual(own.plugins(), ['@dietrichgebert/ponytail@1.2.3', warp]);
  assert.match(own.out, /kept your values for: plugins/);
  own.edit();
  lean(own.home, ['--yes', '--no-exec', '--uninstall']);
  assert.deepEqual(own.plugins(), ['@dietrichgebert/ponytail@1.2.3']);
});

test('DCP plugin spec (#212): a bare or @latest entry moves to the pin, an exact user version is kept, never a second entry', async () => {
  const pkg = PINS['opencode-dcp'].source;
  const dcp = npmSpec('opencode-dcp');
  const { opencodeV2Adapter } = await import('../scripts/lib/adapters/opencode-v2.mjs');
  const { loadCore } = await import('../scripts/lib/render.mjs');
  const { plan, apply } = await import('../scripts/lib/fsops.mjs');
  const setup = (key, initial) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
    const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ [key]: initial }));
    return { home, file, read: () => parse(fs.readFileSync(file, 'utf8'))[key].filter((v) => v === 'mine' || v.startsWith(pkg)) };
  };
  // OpenCode 1.x: a normal install. OpenCode 2: the upgrade's dcp step, which applies the 2.x adapter's actions.
  const v1 = (initial) => { const f = setup('plugin', initial); lean(f.home, ['--yes', '--no-exec', '--agents', 'opencode-v1', '--tools', 'dcp', '--lang', 'en', '--profile', 'none']); return f.read(); };
  const v2 = (initial) => {
    const f = setup('plugins', initial);
    const { actions } = opencodeV2Adapter({ home: f.home, core: loadCore(ROOT), profile: null, opts: { tools: ['dcp'], network: {}, terminals: [], platform: 'linux', env: {}, shell: 'default' }, rulesPath: path.join(f.home, 'rules.md') });
    apply(plan(actions.filter((x) => x.path === f.file), [], [f.home]), path.join(f.home, 'b'), f.home);
    return f.read();
  };
  const kept = setup('plugin', ['mine', `${pkg}@latest`]);
  lean(kept.home, ['--yes', '--no-exec', '--agents', 'opencode-v1', '--tools', 'dcp', '--lang', 'en', '--profile', 'none']);
  fs.writeFileSync(kept.file, fs.readFileSync(kept.file, 'utf8').replace('{', '{"theme":"x",')); // keeps uninstall on the per-key path
  lean(kept.home, ['--yes', '--no-exec', '--uninstall']);
  assert.deepEqual(kept.read(), ['mine', `${pkg}@latest`], 'uninstall restores the entry the user had');
  for (const run of [v1, v2]) {
    assert.deepEqual(run(['mine']), ['mine', dcp], run.name);
    assert.deepEqual(run(['mine', `${pkg}@latest`]), ['mine', dcp], run.name);
    assert.deepEqual(run([pkg]), [dcp], run.name);
    assert.deepEqual(run([`${pkg}@3.0.0`]), [`${pkg}@3.0.0`], run.name);
  }
});

test('--version prints the package.json version and writes nothing', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-version-'));
  const out = lean(home, ['--version']);
  assert.equal(out.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('--dry-run marks an install that is already there as skipped and lists none of its commands', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const args = ['--no-exec', '--yes', '--dry-run', '--agents', 'opencode-v2', '--tools', 'i-have-adhd', '--privacy', 'standard', '--lang', 'en'];
  assert.match(lean(home, args), /git clone/);
  fs.mkdirSync(path.join(home, '.config', 'opencode', 'vendor', 'i-have-adhd'), { recursive: true });
  const out = lean(home, args);
  assert.match(out, /i-have-adhd checkout for OpenCode \(opencode-v2\)?: already there, skipped/);
  assert.doesNotMatch(out, /git clone/);
});
