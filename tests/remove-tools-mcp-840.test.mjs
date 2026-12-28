// #840: --remove-tools must take a tool's MCP entry out of every shared agent config it wrote, including the untagged edits of a
// 2.6.0 state, and leave every server it does not own (the user's, a team's) where it is.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { editTool } from '../scripts/lib/remove-edits.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { seedHome } from './helpers/playwright-mcp-28.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });
// No real tool run: every command the plan undoes is replaced by a no-op that reports success, in a copy of state.json.
const run = (home, args) => {
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  if (fs.existsSync(file)) {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of s.commands ?? []) c.undo = [[process.execPath, '-e', '0']];
    fs.writeFileSync(file, JSON.stringify(s));
  }
  return spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: env(home) });
};
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const read = (p) => parse(fs.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });
const get = (doc, keys) => keys.reduce((o, k) => o?.[k], doc);

const agents = ['claude', 'opencode-v2', 'antigravity', 'vscode-copilot'];
// The shared configs each agent writes, with the path its server object lives at. The VS Code dir comes from the engine's own
// helper, so the test reads and checks the file this platform actually writes (macOS and Windows), never a filtered-out nothing.
const shared = (home) => [['opencode-v2', path.join(home, '.config', 'opencode', 'opencode.jsonc'), ['mcp', 'servers']],
  ['antigravity', path.join(home, '.gemini', 'config', 'mcp_config.json'), ['mcpServers']],
  ['vscode-copilot', path.join(vscodeUserDir(home), 'mcp.json'), ['servers']],
  ['vscode-copilot', path.join(home, '.copilot', 'mcp-config.json'), ['mcpServers']]]
  .map(([agent, file, keys]) => ({ agent, file, keys, own: agent === 'opencode-v2' }));
// `jira` is written into the OpenCode file by the user (`jira-mine`) and into the others by lean as a team server (2.6.0 recorded
// no tool tag for it). Neither belongs to a tool, so both must survive `--remove-tools playwright`.
const TEAM = [{ name: 'jira', command: 'jira-mcp', args: ['--stdio'] }];

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rm-mcp-'));
  // A real OpenCode file with the user's own key, server and comment, so removal is checked against what was there before.
  const own = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, `{\n  // mine\n  "theme": "system",\n  "mcp": { "servers": { "jira": { "type": "local", "command": ["jira-mine"] }, "mine": { "type": "local", "command": ["mine"] } } }\n}\n`);
  const custom = path.join(home, 'custom.json');
  fs.writeFileSync(custom, JSON.stringify({ servers: TEAM }));
  // #777: `playwright` is the CLI + skill now; the MCP entry these files carry is the `playwright-mcp` tool's. #923: 2.9.0 writes
  // none, so the Playwright MCP entries and records are the ones 2.8 left (helpers/playwright-mcp-28.mjs).
  const r = run(home, ['--no-exec', '--yes', '--agents', agents.join(','), '--tools', 'serena,playwright-extension', '--custom-file', custom]);
  assert.equal(r.status, 0, r.stderr);
  seedHome(home);
  // No existsSync filter: a file this platform does not write must fail the test, not turn it into a no-op.
  for (const f of shared(home)) assert.ok(fs.existsSync(f.file), `${f.file} was written`);
  return home;
}

// A copy of the shared configs as 2.6.0 left them: every edit untagged and carrying the full server path the file shows.
function untag(home) {
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  for (const f of s.files) {
    const pattern = shared(home).find((x) => x.file === f.path);
    for (const e of f.applied ?? []) {
      // The MCP entry keeps the server key `playwright` (the 2.6.0 shape); every other entry keeps its own id.
      const id = e.tool === 'playwright-mcp' ? 'playwright' : e.tool ?? (pattern ? e.path.at(-1) : null);
      delete e.tool;
      if (pattern && id) e.path = [...pattern.keys, id];
    }
  }
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
}

for (const tool of ['playwright-mcp', 'serena', 'playwright-extension']) {
  for (const state of ['tagged', 'untagged']) {
    test(`#840 --remove-tools ${tool} removes its entry from every shared config (${state} state)`, () => {
      const home = setup();
      if (state === 'untagged') untag(home);
      const before = new Map(shared(home).map((f) => [f.file, read(f.file)]));
      const others = ['serena', 'playwright-mcp', 'playwright-extension'].filter((t) => t !== tool);

      const r = run(home, ['--remove-tools', tool, '--yes']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, new RegExp(`Removed: ${tool}\\.`));
      for (const f of shared(home)) {
        const now = get(read(f.file), f.keys);
        const was = get(before.get(f.file), f.keys);
        assert.ok(now && typeof now === 'object', `${path.basename(f.file)}: ${f.keys.join('.')} is still an object`);
        // The MCP server is keyed `playwright` in every client, whichever tool wrote it.
        const key = tool === 'playwright-mcp' ? 'playwright' : tool;
        assert.equal(now[key], undefined, `${key} is gone from ${path.basename(f.file)}`);
        // antigravity writes serena and the playwright server only; a tool an agent never wrote is absent, not lost.
        for (const t of others) { const k = t === 'playwright-mcp' ? 'playwright' : t; if (was[k]) assert.deepEqual(now[k], was[k], `${k} stays in ${path.basename(f.file)}`); }
        // The user's jira and lean's team jira are not this tool's: each stays exactly as it was.
        if (was.jira) assert.deepEqual(now.jira, was.jira, `jira stays in ${path.basename(f.file)}`);
        // The comment cannot survive a JSON edit, but the user's values and servers must.
        if (f.own) {
          const doc = read(f.file);
          assert.equal(doc?.theme, 'system', 'the user key stays');
          assert.equal(doc?.mcp?.servers?.mine?.command?.[0], 'mine', 'the user server stays');
        }
      }
      assert.ok(!JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).options.tools.includes(tool), 'the tool is no longer saved');
      fs.rmSync(home, { recursive: true, force: true });
    });
  }
}

test('#840 --remove-tools playwright-mcp keeps a team server (jira) in the same files (2.6.0 state)', () => {
  const home = setup();
  untag(home);
  const r = run(home, ['--remove-tools', 'playwright-mcp', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Removed: playwright-mcp\./);
  for (const f of shared(home)) {
    const now = get(read(f.file), f.keys);
    assert.ok(now && typeof now === 'object', `${path.basename(f.file)}: ${f.keys.join('.')} stays`);
    assert.equal(now.playwright, undefined, `playwright is gone from ${path.basename(f.file)}`);
    assert.deepEqual(now.jira?.command, f.own ? ['jira-mine'] : 'jira-mcp', `jira stays in ${path.basename(f.file)}`);
  }
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  assert.ok(!s.options.tools.includes('playwright-mcp'), 'playwright-mcp is no longer saved');
  assert.ok(s.options.tools.includes('serena') && s.options.tools.includes('playwright-extension'), 'the other tools stay');
  fs.rmSync(home, { recursive: true, force: true });
});

test('#840 resolver: only the parents lean writes, only a core MCP tool id', () => {
  assert.equal(editTool({ path: ['mcp', 'servers', 'playwright'] }), 'playwright');
  assert.equal(editTool({ path: ['mcpServers', 'serena'] }), 'serena');
  assert.equal(editTool({ path: ['servers', 'playwright-extension'] }), 'playwright-extension');
  assert.equal(editTool({ tool: 'playwright', path: ['servers', 'x'] }), 'playwright', 'a tag wins over the path');
  assert.equal(editTool({ path: ['foo', 'servers', 'serena'] }), null);
  assert.equal(editTool({ path: ['mcp', 'servers', 'servers', 'x'] }), null);
  assert.equal(editTool({ path: ['servers', 'jira'] }), null, 'a team server is not a tool');
  assert.equal(editTool({ path: ['mcp', 'mcpServers', 'serena'] }), null);
});

test('#840 untagged edits at other paths stay, and the plan does not claim an edit it keeps', () => {
  const home = setup();
  untag(home);
  const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  // Two shapes lean never writes, in the state and in the file alike: neither may be reverted.
  const extra = [['foo', 'servers', 'serena'], ['mcp', 'servers', 'servers', 'x']];
  const doc = read(file);
  doc.foo = { servers: { serena: { type: 'local', command: ['mine'] } } };
  doc.mcp.servers.servers = { x: { type: 'local', command: ['mine'] } };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  const entry = s.files.find((f) => f.path === file);
  for (const p of extra) entry.applied.push({ path: p, value: get(doc, p), mode: 'set' });
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));

  const r = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const now = read(file);
  assert.deepEqual(get(now, extra[0]), { type: 'local', command: ['mine'] }, 'an [foo, servers] entry is not ours');
  assert.deepEqual(get(now, extra[1]), { type: 'local', command: ['mine'] }, 'a path past mcp.servers is not ours');
  assert.equal(now.mcp.servers.serena, undefined, 'the real serena entry is gone');
  assert.match(r.stdout, /Removed: serena\./);
  fs.rmSync(home, { recursive: true, force: true });
});

test('#840 a tool whose untagged entry the user replaced is kept, not reported as removed', () => {
  const home = setup();
  untag(home);
  const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  const doc = read(file);
  doc.mcp.servers.serena = { type: 'local', command: ['my-own-serena'] };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));

  const r = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /Removed: serena\./, 'an entry the revert keeps is not reported as removed');
  assert.equal(read(file).mcp.servers.serena?.command?.[0], 'my-own-serena', 'the user entry stays');
  assert.ok(JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).options.tools.includes('serena'), 'the tool stays too');
  fs.rmSync(home, { recursive: true, force: true });
});

test('#840 --remove-tools prints one `edited <file>` line per reverted shared file', () => {
  const home = setup();
  const r = run(home, ['--remove-tools', 'serena', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const edited = r.stdout.split('\n').filter((l) => /edited\s+~[\\/].+\.jsonc?$/.test(l));
  assert.equal(edited.length, shared(home).length, `one edited line per shared file:\n${r.stdout}`);
  for (const f of shared(home)) assert.ok(edited.some((l) => l.endsWith(f.file.slice(home.length))), `${path.basename(f.file)} is reported as edited`);
  fs.rmSync(home, { recursive: true, force: true });
});

// Round 3: the user replaces one entry lean wrote, in either state shape, then restores lean's value and retries.
const USER_SERENA = { type: 'local', command: ['my-own-serena'] };

for (const state of ['tagged', 'untagged']) {
  test(`#840 a user-replaced entry stays and the other files lose serena, then a retry removes it (${state} state)`, () => {
    const home = setup();
    if (state === 'untagged') untag(home);
    const own = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    const leanValue = read(own).mcp.servers.serena;
    const doc = read(own);
    doc.mcp.servers.serena = USER_SERENA;
    fs.writeFileSync(own, JSON.stringify(doc, null, 2));

    const r = run(home, ['--remove-tools', 'serena', '--yes']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(read(own).mcp.servers.serena, USER_SERENA, 'the user entry stays');
    for (const f of shared(home)) if (!f.own) assert.equal(get(read(f.file), f.keys).serena, undefined, `serena is gone from ${f.file}`);
    assert.match(r.stdout, /^Kept: serena in .+opencode\.jsonc \(changed after lean wrote it\)$/m, 'the plan says where serena stays');
    let s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
    assert.ok(s.options.tools.includes('serena'), 'serena stays installed while its kept entry does');
    assert.ok(!s.files.some((f) => f.tool === 'serena'), 'serena has no file record left');
    // The other files' edits are out of state.json; the user's entry stays, so its edit stays recorded for a retry.
    assert.ok(!s.files.some((f) => shared(home).some((x) => !x.own && x.file === f.path) && f.applied?.some((e) => e.path.at(-1) === 'serena')), 'the reverted edits are out of state.json');
    assert.ok(s.files.some((f) => f.path === own && f.applied?.some((e) => e.path.at(-1) === 'serena')), 'the kept edit stays recorded');

    // The user puts lean's value back: the next run takes it out and lets the tool go.
    const back = read(own);
    back.mcp.servers.serena = leanValue;
    fs.writeFileSync(own, JSON.stringify(back, null, 2));
    const r2 = run(home, ['--remove-tools', 'serena', '--yes']);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.doesNotMatch(r2.stdout, /no per-tool record/);
    assert.match(r2.stdout, /Removed: serena\./);
    assert.equal(read(own).mcp.servers.serena, undefined, 'serena is gone after the retry');
    s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
    assert.ok(!s.options.tools.includes('serena'), 'serena is no longer saved');
    fs.rmSync(home, { recursive: true, force: true });
  });
}

test('#840 --uninstall still removes every MCP entry lean wrote', () => {
  const home = setup();
  const r = run(home, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(stateFile(home)), 'uninstall archived the state');
  for (const f of shared(home)) {
    if (!fs.existsSync(f.file)) continue; // a file lean created for its servers alone is deleted
    const now = get(read(f.file), f.keys);
    if (now) for (const t of ['serena', 'playwright', 'playwright-extension', 'context-mode']) assert.equal(now[t], undefined, `${t} is gone from ${path.basename(f.file)}`);
    if (f.own) assert.equal(now?.mine?.command?.[0], 'mine', 'the user server stays');
  }
  fs.rmSync(home, { recursive: true, force: true });
});
