// Focused checks for the restored OpenCode 2 adapters and doctor rows.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { dcpTuiActions, opencodeV2Adapter } from '../scripts/lib/adapters/opencode-v2.mjs';
import { dcpHealthRow, doctor } from '../scripts/lib/doctor.mjs';
import { plan } from '../scripts/lib/fsops.mjs';
import { loadCore } from '../scripts/lib/render.mjs';
import { PINS, npmSpec } from '../scripts/lib/pins.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const CORE = loadCore(ROOT);
let serial = 0;

function scratch() {
  const dir = path.join(ROOT, 'tests', `.restored-adapters-${process.pid}-${++serial}`);
  const home = path.join(dir, 'home');
  fs.rmSync(dir, { recursive: true, force: true });
  return { dir, home, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}

const opencodeDir = (home) => path.join(home, '.config', 'opencode');
const dcpSpec = npmSpec('opencode-dcp');

function adapterOpts(tools, extra = {}) {
  return {
    tools,
    network: { outbound: 'on' },
    terminals: [],
    platform: process.platform,
    env: {},
    shell: 'default',
    adhdAlways: false,
    prior: [],
    ...extra,
  };
}

function runEngine(home, args) {
  return spawnSync(process.execPath, [
    ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--no-exec', ...args,
  ], {
    encoding: 'utf8',
    env: hermeticEnv(home, { LEAN_AGENTS_NODE: process.versions.node }),
  });
}

test('DCP TUI detection uses the injected filesystem', () => {
  const dir = path.join('isolated', 'opencode');
  const files = new Map([
    [path.join(dir, 'opencode.jsonc'), JSON.stringify({ plugins: [dcpSpec] })],
    [path.join(dir, 'cli.json'), JSON.stringify({ plugins: [dcpSpec, 'keep-me'] })],
  ]);
  const reads = [];
  const fsx = {
    existsSync: (file) => files.has(file),
    readFileSync: (file) => {
      reads.push(file);
      if (!files.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return files.get(file);
    },
  };

  const actions = dcpTuiActions(dir, { fsx });
  assert.ok(reads.includes(path.join(dir, 'opencode.jsonc')));
  assert.equal(actions.length, 1);
  assert.equal(actions[0].path, path.join(dir, 'cli.json'));
});

test('copilot usage and DCP TUI edits merge into one planned cli.json action', (t) => {
  const { home, clean } = scratch();
  t.after(clean);
  const dir = opencodeDir(home);
  const meter = path.join(dir, 'plugins', 'copilot-usage-tui', 'tui.js');
  const cli = path.join(dir, 'cli.json');
  write(path.join(dir, 'opencode.jsonc'), { plugins: [dcpSpec] });
  write(meter, '// lean-agents#123 hand-made meter\n');
  write(cli, { plugins: [dcpSpec, pathToFileURL(meter).href] });

  const { actions } = opencodeV2Adapter({
    home,
    core: CORE,
    profile: null,
    opts: adapterOpts(['copilot-usage', 'dcp']),
    rulesPath: path.join(home, 'AGENTS.md'),
  });
  const cliActions = actions.filter((a) => a.kind === 'json' && a.path === cli);
  assert.equal(cliActions.length, 1);
  const planned = plan(actions, [home]);
  const cliPlan = planned.find((a) => a.path === cli);
  assert.ok(cliPlan.applied.some((e) => e.value === dcpSpec && e.mode === 'arrayRemove'));
  assert.ok(cliPlan.applied.some((e) => e.tool === 'copilot-usage' && e.mode === 'arrayRemove'));
});

test('--remove-tools dcp keeps an updated cli.json free of the duplicate entry', (t) => {
  const { home, clean } = scratch();
  t.after(clean);
  const dir = opencodeDir(home);
  const cli = path.join(dir, 'cli.json');
  const initial = runEngine(home, ['--yes', '--agents', 'opencode-v2', '--tools', 'dcp']);
  assert.equal(initial.status, 0, initial.stderr || initial.stdout);
  write(cli, { plugins: [dcpSpec, 'keep-me'] });

  const update = runEngine(home, ['--yes', '--update']);
  assert.equal(update.status, 0, update.stderr || update.stdout);
  assert.deepEqual(parse(fs.readFileSync(cli, 'utf8')).plugins, ['keep-me']);

  const remove = runEngine(home, ['--yes', '--remove-tools', 'dcp']);
  assert.equal(remove.status, 0, remove.stderr || remove.stdout);
  assert.deepEqual(parse(fs.readFileSync(cli, 'utf8')).plugins, ['keep-me']);

  const secondUpdate = runEngine(home, ['--yes', '--update']);
  assert.equal(secondUpdate.status, 0, secondUpdate.stderr || secondUpdate.stdout);
  assert.deepEqual(parse(fs.readFileSync(cli, 'utf8')).plugins, ['keep-me']);
});

test('always-on flag actions are scoped to Claude and OpenCode and omitted when disabled', (t) => {
  const { home, clean } = scratch();
  t.after(clean);
  const marker = '.i-have-adhd-always';
  const enabled = adapterOpts(['i-have-adhd'], { adhdAlways: true });
  const claudeOn = claudeAdapter({
    home, core: CORE, profile: null, opts: enabled, rulesPath: path.join(home, 'AGENTS.md'), adhdCommand: {},
  });
  const openCodeOn = opencodeV2Adapter({
    home, core: CORE, profile: null, opts: enabled, rulesPath: path.join(home, 'AGENTS.md'),
  });
  assert.ok([...claudeOn.actions, ...openCodeOn.actions].some((a) => path.basename(a.path) === marker && a.tool === 'i-have-adhd'));

  const disabled = adapterOpts(['i-have-adhd']);
  const claudeOff = claudeAdapter({
    home, core: CORE, profile: null, opts: disabled, rulesPath: path.join(home, 'AGENTS.md'), adhdCommand: {},
  });
  const openCodeOff = opencodeV2Adapter({
    home, core: CORE, profile: null, opts: disabled, rulesPath: path.join(home, 'AGENTS.md'),
  });
  assert.ok(![...claudeOff.actions, ...openCodeOff.actions].some((a) => path.basename(a.path) === marker));
});

test('OpenCode undo allows an XDG_CONFIG_HOME root outside the isolated home', (t) => {
  const { dir, home, clean } = scratch();
  t.after(clean);
  const xdg = path.join(dir, 'xdg-config');
  const vendor = path.join(xdg, 'opencode', 'vendor', 'i-have-adhd');
  write(path.join(vendor, 'package.json'), '{}');

  const { commands } = opencodeV2Adapter({
    home,
    core: CORE,
    profile: null,
    opts: adapterOpts(['i-have-adhd']),
    rulesPath: path.join(home, 'AGENTS.md'),
  });
  const undo = commands.find((c) => c.tool === 'i-have-adhd').undo[0];
  const script = undo[3];
  // The undo lives in the spawned script and calls os.homedir() itself, so this test sets the sentinel dir as its HOME;
  // overriding os.homedir() in the parent's wrapper could never reach it and just hid that the script reads HOME itself.
  const wrapper = [
    'const source = process.env.UNDO_SOURCE;',
    'process.argv[1] = process.argv[2];',
    "await import('data:text/javascript,' + encodeURIComponent(source));",
  ].join('\n');
  // The real HOME is a sentinel here: it must come out of the undo exactly as it went in.
  const realHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-real-home-')));
  t.after(() => fs.rmSync(realHome, { recursive: true, force: true }));
  fs.mkdirSync(path.join(realHome, '.config', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(realHome, '.config', 'opencode', 'sentinel'), 'untouched');
  const before = snapshot(realHome);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', wrapper, script, vendor], {
    encoding: 'utf8',
    env: hermeticEnv(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-env-')), { HOME: realHome, USERPROFILE: realHome, UNDO_SOURCE: script, XDG_CONFIG_HOME: xdg }),
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(snapshot(realHome), before, 'the undo touched the real HOME');
  assert.equal(fs.existsSync(vendor), false);
  // The script itself names no absolute path beyond its argv and the stated homes, so a literal or a user dir cannot be written.
  const literals = [...script.matchAll(/(['"`])((?:\/(?:[\w.-]+\/)*)[\w.-]*)\1/g)].map((m) => m[2]);
  const derived = (p) => p === '/' || p.startsWith(ROOT) || p.startsWith(path.dirname(realHome)) || p.startsWith(xdg) || p.startsWith(home);
  assert.deepEqual(literals.filter((p) => !derived(p)), [], 'the undo script names an absolute path outside home and xdg');
});

// Every relative path under root with its content, so a write anywhere in the tree shows up as a diff.
function snapshot(root) {
  const seen = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full);
      if (entry.isDirectory()) {
        seen[`${rel}${path.sep}`] = '';
        walk(full);
      } else {
        seen[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(root);
  return seen;
}

test('doctor reports DCP health only for the OpenCode 2 cache layout', (t) => {
  const { home, clean } = scratch();
  t.after(clean);
  const pkg = PINS['opencode-dcp'];
  const dir = opencodeDir(home);
  const config = path.join(dir, 'opencode.jsonc');
  const cachePkg = path.join(
    home, '.cache', 'opencode', 'npm', '@tarquinen', `opencode-dcp@${pkg.version}`,
    '123', 'node_modules', '@tarquinen', 'opencode-dcp',
  );
  write(config, { plugins: [dcpSpec] });
  write(path.join(cachePkg, 'package.json'), { name: pkg.source, version: pkg.version, dependencies: {} });

  const reads = [];
  const fsx = new Proxy(fs, {
    get(target, key) {
      if (key === 'readFileSync') return (file, ...args) => {
        reads.push(file);
        return fs.readFileSync(file, ...args);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  assert.equal(dcpHealthRow({ home, fsx }).status, 'ok');
  assert.ok(reads.includes(config), 'DCP health uses the injected filesystem for server config');

  const state = {
    version: 'test',
    options: { agents: ['opencode-v2'], tools: ['dcp'], privacy: 'default', network: { outbound: 'on' } },
    files: [],
    commands: [],
    pins: {},
  };
  const rows = [];
  doctor({ home, state, exec: false, fsx, collect: rows });
  const dcp = rows.find((r) => r.item === 'DCP');
  assert.equal(dcp.status, 'ok');
  assert.match(dcp.detail, new RegExp(`resolved: ${PINS['opencode-dcp'].version.replace(/\./g, '\\.')}`));

  const legacyRows = [];
  doctor({ home, state: { ...state, options: { ...state.options, agents: ['opencode'] } }, exec: false, fsx, collect: legacyRows });
  assert.ok(!legacyRows.some((r) => r.item === 'DCP'));
});
