// #840: --remove-tools must take a tool's MCP entry out of every shared agent config it wrote (untagged edits in 2.6.0).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = { PATH: process.env.PATH, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: TOOL_NODE };
// No real tool run: every command the plan undoes is replaced by a no-op that reports success, in a copy of state.json.
const run = (home, args) => {
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  if (fs.existsSync(file)) {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of s.commands ?? []) c.undo = [[process.execPath, '-e', '0']];
    fs.writeFileSync(file, JSON.stringify(s));
  }
  return spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: { ...env, HOME: home } });
};
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });

const agents = ['claude', 'opencode-v2', 'antigravity', 'vscode-copilot'];
// The key each agent's adapter writes a server under.
const shared = (home) => [
  { file: path.join(home, '.config', 'opencode', 'opencode.jsonc'), keys: ['mcp', 'servers'], own: true },
  { file: path.join(home, '.gemini', 'config', 'mcp_config.json'), keys: ['mcpServers'] },
  { file: path.join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'), keys: ['servers'] },
  { file: path.join(home, '.copilot', 'mcp-config.json'), keys: ['mcpServers'] },
].filter((f) => fs.existsSync(f.file));

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rm-mcp-'));
  // A real OpenCode file with the user's own key and comment, so removal is checked against what was there before.
  const own = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, `{\n  // mine\n  "theme": "system",\n  "mcp": { "servers": { "mine": { "type": "local", "command": ["mine"] } } }\n}\n`);
  const r = run(home, ['--no-exec', '--yes', '--agents', agents.join(','), '--tools', 'playwright,serena,playwright-extension']);
  assert.equal(r.status, 0, r.stderr);
  for (const f of shared(home)) assert.ok(fs.existsSync(f.file), `${f.file} was written`);
  return home;
}

// A copy of the shared configs as 2.6.0 left them: every edit untagged, the way 2.6.0 wrote state.json.
function untag(home) {
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  for (const f of s.files) for (const e of f.applied ?? []) delete e.tool;
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
}

for (const tool of ['playwright', 'serena', 'playwright-extension']) {
  for (const state of ['tagged', 'untagged']) {
    test(`#840 --remove-tools ${tool} removes its entry from every shared config (${state} state)`, () => {
      const home = setup();
      if (state === 'untagged') untag(home);
      const before = new Map(shared(home).map((f) => [f.file, read(f.file)]));
      const others = ['serena', 'playwright', 'playwright-extension'].filter((t) => t !== tool);

      const r = run(home, ['--remove-tools', tool, '--yes']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, new RegExp(`Removed: ${tool}\\.`));
      for (const f of shared(home)) {
        const doc = read(f.file);
        for (const k of f.keys) {
          assert.equal(doc?.[k]?.[tool], undefined, `${tool} is gone from ${path.basename(f.file)}`);
          // antigravity writes serena and playwright only; a tool an agent never wrote is absent, not lost.
          for (const t of others) if (before.get(f.file)?.[k]?.[t]) assert.deepEqual(doc?.[k]?.[t], before.get(f.file)[k][t], `${t} stays in ${path.basename(f.file)}`);
          // Everything outside the keys list is the user's or another tool's; it comes back byte for byte.
          const rest = ({ ...d }) => { const r = { ...d }; for (const key of f.keys) delete r[key]; return r; };
          assert.deepEqual(rest(doc), rest(before.get(f.file)), `${path.basename(f.file)}: only server entries changed`);
          // The comment cannot survive a JSON edit, but the user's values and server must.
          if (f.own) {
            assert.equal(doc?.theme, 'system', 'the user key stays');
            assert.equal(doc?.mcp?.servers?.mine?.command?.[0], 'mine', 'the user server stays');
          }
        }
      }
      assert.ok(!JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).options.tools.includes(tool), 'the tool is no longer saved');
      fs.rmSync(home, { recursive: true, force: true });
    });
  }
}

test('#840 --uninstall still removes every MCP entry lean wrote', () => {
  const home = setup();
  const r = run(home, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(stateFile(home)), 'uninstall archived the state');
  for (const f of shared(home)) {
    if (!fs.existsSync(f.file)) continue; // a file lean created for its servers alone is deleted
    const doc = read(f.file);
    for (const k of f.keys) for (const t of ['serena', 'playwright', 'playwright-extension', 'context-mode']) assert.equal(doc?.[k]?.[t], undefined, `${t} is gone from ${path.basename(f.file)}`);
    if (f.own) assert.equal(doc?.mcp?.servers?.mine?.command?.[0], 'mine', 'the user server stays');
  }
  fs.rmSync(home, { recursive: true, force: true });
});
