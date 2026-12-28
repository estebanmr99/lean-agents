// #846: --uninstall keeps an MCP entry the user replaced after lean wrote it, and still removes the ones lean wrote unchanged.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, modify, applyEdits } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--no-exec', ...args], { encoding: 'utf8', env: hermeticEnv(home, { USERPROFILE: home, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE }) });
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });
const get = (doc, keys) => keys.reduce((o, k) => o?.[k], doc);
const replace = (file, keys, value) => {
  let text = fs.readFileSync(file, 'utf8');
  const edits = modify(text, keys, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } });
  text = applyEdits(text, edits);
  fs.writeFileSync(file, text);
};

// The serena server object in each shared config, where lean writes it.
const oc = (home) => [path.join(home, '.config', 'opencode', 'opencode.jsonc'), ['mcp', 'servers', 'serena']];
const ag = (home) => [path.join(home, '.gemini', 'config', 'mcp_config.json'), ['mcpServers', 'serena']];
const MINE_OC = { type: 'local', command: ['my-own-serena'] };
const MINE_AG = { command: 'my-own-serena' };

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-846-'));
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), '{\n  // mine\n  "theme": "system"\n}\n');
  const r = run(home, ['--agents', 'claude,opencode-v2,antigravity', '--tools', 'serena', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return home;
}

const serena = (home, [file, keys]) => get(read(file), keys);

test('uninstall keeps a replaced serena entry in opencode and antigravity and reports it', () => {
  const home = setup();
  try {
    replace(...oc(home), MINE_OC);
    replace(...ag(home), MINE_AG);
    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(serena(home, oc(home)), MINE_OC);
    assert.deepEqual(serena(home, ag(home)), MINE_AG);
    assert.equal(read(oc(home)[0]).theme, 'system');
    assert.match(r.stdout, /kept your value for mcp\.servers\.serena/);
    assert.match(r.stdout, /kept your value for mcpServers\.serena/);
    assert.doesNotMatch(r.stdout, /reverted our keys\s+\S*mcp_config\.json/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('uninstall removes unchanged lean keys from a file the user edited elsewhere', () => {
  const home = setup();
  try {
    replace(oc(home)[0], ['username'], 'me');
    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const [ofile, okeys] = oc(home);
    assert.ok(fs.existsSync(ofile));
    assert.equal(read(ofile).theme, 'system');
    assert.equal(read(ofile).username, 'me');
    assert.equal(read(ofile).default_agent, undefined);
    assert.equal(get(read(ofile), ['mcp', 'servers', 'context-mode']), undefined);
    assert.equal(get(read(ofile), okeys), undefined);
    const [afile, akeys] = ag(home);
    if (fs.existsSync(afile)) assert.equal(get(read(afile), akeys), undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('lifecycle install, update, remove-tools, uninstall keeps the user entry', () => {
  const home = setup();
  try {
    replace(...oc(home), MINE_OC);
    replace(...ag(home), MINE_AG);
    for (const args of [['--update', '--yes'], ['--remove-tools', 'serena', '--yes'], ['--uninstall', '--yes']]) {
      const r = run(home, args);
      assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
      assert.deepEqual(serena(home, oc(home)), MINE_OC);
      assert.deepEqual(serena(home, ag(home)), MINE_AG);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// dcp on opencode-v2 writes the opencode.jsonc plugin list and dcp.jsonc.
const ocFile = (home) => path.join(home, '.config', 'opencode', 'opencode.jsonc');

function setupDcp(pre) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-846-'));
  if (pre) {
    fs.mkdirSync(path.dirname(ocFile(home)), { recursive: true });
    fs.writeFileSync(ocFile(home), pre);
  }
  const r = run(home, ['--agents', 'opencode-v2', '--tools', 'dcp', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return home;
}

test('uninstall keeps an enabled flag the user put back after lean removed it', () => {
  const pre = JSON.stringify({ mcp: { servers: { foo: { type: 'local', command: ['foo'], enabled: true } } } }, null, 2) + '\n';
  const home = setupDcp(pre);
  try {
    assert.equal(get(read(ocFile(home)), ['mcp', 'servers', 'foo', 'enabled']), undefined);
    replace(ocFile(home), ['mcp', 'servers', 'foo', 'enabled'], false);
    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(get(read(ocFile(home)), ['mcp', 'servers', 'foo', 'enabled']), false);
    assert.match(r.stdout, /kept your value for mcp\.servers\.foo\.enabled/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('uninstall keeps a plugins value the user replaced with {}', () => {
  const home = setupDcp();
  try {
    replace(ocFile(home), ['plugins'], {});
    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(fs.existsSync(ocFile(home)));
    assert.deepEqual(read(ocFile(home)).plugins, {});
    assert.match(r.stdout, /kept your value for plugins/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('uninstall keeps a plugin the user repinned', () => {
  const home = setupDcp();
  try {
    const plugins = read(ocFile(home)).plugins;
    const next = plugins.map((p) => (p.startsWith('@tarquinen/opencode-dcp@') ? '@tarquinen/opencode-dcp@3.0.0' : p));
    replace(ocFile(home), ['plugins'], next);
    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(fs.existsSync(ocFile(home)));
    assert.deepEqual(read(ocFile(home)).plugins, ['@tarquinen/opencode-dcp@3.0.0']);
    assert.match(r.stdout, /kept your value for plugins/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('--remove-tools dcp prints the kept value of a tool-owned file', () => {
  const home = setupDcp();
  try {
    const dcp = path.join(home, '.config', 'opencode', 'dcp.jsonc');
    replace(dcp, ['compress', 'minContextLimit'], 50000);
    const r = run(home, ['--remove-tools', 'dcp', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(read(dcp).compress.minContextLimit, 50000);
    assert.match(r.stdout, /kept your value for compress\.minContextLimit/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
