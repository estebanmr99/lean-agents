// #846: --uninstall must leave an MCP entry the user replaced after lean wrote it where it is, and say so (#840's rule), while
// an entry still as lean wrote it goes. Temp HOME only; the engine runs --no-exec and every undo command is a no-op.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { untagFile } from './helpers/untag-840.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = { PATH: process.env.PATH, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE };
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: { ...env, HOME: home } });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });

// `serena` through the two file-owning agents: opencode-v2 (`mcp.servers.serena`) and vscode-copilot (a 2.6.0 file entry with
// untagged edits). claude's servers go through the `claude` CLI, so they live in ~/.claude.json, a command record.
const agents = ['opencode-v2', 'vscode-copilot'];
const USER = { type: 'local', command: ['my-own-serena'] };
// File and key path each agent wrote the entry at (the VS Code dir comes from the file itself: macOS or AppData).
const opencode = (home) => path.join(home, '.config', 'opencode', 'opencode.jsonc');
const vscode = (home) => path.join(home, '.copilot', 'mcp-config.json');
const entryAt = (agent, home) => (agent === 'opencode-v2' ? [opencode(home), ['mcp', 'servers']] : [vscode(home), ['mcpServers']]);
const get = (doc, keys) => keys.reduce((o, k) => o?.[k], doc);

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-un-mcp-'));
  const own = opencode(home);
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, `{\n  // mine\n  "theme": "system",\n  "mcp": { "servers": { "mine": { "type": "local", "command": ["mine"] } } }\n}\n`);
  const r = run(home, ['--no-exec', '--yes', '--agents', agents.join(','), '--tools', 'serena']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // 2.6.0 saved no tool tag: keep it that way so the shared undo code, not a tag, decides.
  untagFile(home, [{ file: opencode(home), keys: ['mcp', 'servers'] }, { file: vscode(home), keys: ['mcpServers'] }]);
  const lean = {}; // each agent's serena as lean wrote it
  for (const a of agents) lean[a] = get(read(entryAt(a, home)[0]), entryAt(a, home)[1])?.serena;
  for (const a of agents) assert.ok(lean[a], `${a} wrote serena`);
  return { home, lean };
}

for (const agent of agents) {
  test(`#846 --uninstall left a ${agent} serena entry the user replaced, and said so`, () => {
    const { home, lean } = setup();
    const [file, keys] = entryAt(agent, home);
    const before = read(file);
    get(before, keys).serena = USER;
    fs.writeFileSync(file, JSON.stringify(before, null, 2));

    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const now = read(file);
    assert.deepEqual(get(now, keys).serena, USER, `the user entry stays:\n${r.stdout}`);
    assert.match(r.stdout, new RegExp(`^Kept: an entry in .+${path.basename(file)} \\(changed after lean wrote it`, 'm'), `the output names the kept entry:\n${r.stdout}`);
    assert.ok(r.stdout.includes(`changed after lean wrote it) ~${file.slice(home.length)}`), `the file's line says why it stays:\n${r.stdout}`);
    // Its record stays, so a later --uninstall takes the entry once lean's value is back.
    assert.ok(JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).files.some((f) => f.path === file), 'the record stays in state.json');
    if (agent === 'opencode-v2') {
      assert.equal(now.theme, 'system', 'the user key stays');
      assert.equal(now.mcp.servers.mine?.command?.[0], 'mine', 'the user server stays');
      for (const k of ['$schema', 'instructions', 'default_agent']) assert.equal(now[k], undefined, `lean's ${k} is out`);
    }
    // Lean's value back: the next --uninstall takes the entry and archives the state.
    get(now, keys).serena = lean[agent];
    fs.writeFileSync(file, JSON.stringify(now, null, 2));
    const r2 = run(home, ['--uninstall', '--yes']);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.equal(get(read(file), keys)?.serena, undefined, 'the retry removes the entry');
    assert.ok(fs.readdirSync(path.dirname(stateFile(home))).some((f) => f.startsWith('state.uninstalled-')), 'the state is archived');
    fs.rmSync(home, { recursive: true, force: true });
  });

  test(`#846 --uninstall removes an unchanged ${agent} serena entry and keeps the user's own`, () => {
    const { home } = setup();
    const [file, keys] = entryAt(agent, home);
    const r = run(home, ['--uninstall', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /^Kept: serena /m, `nothing is kept:\n${r.stdout}`);
    if (fs.existsSync(file)) {
      const now = read(file);
      assert.equal(get(now, keys)?.serena, undefined, 'serena is gone');
      if (agent === 'opencode-v2') {
        assert.equal(now.theme, 'system', 'the user key stays');
        assert.equal(now.mcp.servers.mine?.command?.[0], 'mine', 'the user server stays');
      }
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
}
