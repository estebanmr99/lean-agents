// #748: every agent file a client reads must lose its web tools when outbound calls are off (temp HOME only).
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderAntigravityAgent } from '../scripts/lib/adapters/antigravity.mjs';
import { renderOpenCodeAgent } from '../scripts/lib/adapters/opencode-v2.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = ['debug', 'explore', 'planner', 'research', 'review'];

// Front matter only: the agent body describes web research whatever the tool list says.
// (The description line also names web research in every client, so it is not a grant.)
// Tolerates CRLF: a Windows checkout must check the same text, not skip every file as body-only.
const frontMatter = (text) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  return m ? m[1].split(/\r?\n/).filter((l) => !l.startsWith('description:')).join('\n') : '';
};

// A tool name, a permission or a boolean key that grants the web. Matched whole; a `deny` line grants nothing, and
// neither does a name on a `disallowedTools:` line (#765): that field takes the tool away.
const WEB = /\b(search_web|read_url_content|WebFetch|WebSearch|webfetch|websearch|web)\b/g;
const grantsWeb = (text) => frontMatter(text).split('\n')
  .filter((l) => !/^\s*[A-Za-z_]+:\s*deny\s*$/.test(l) && !/^\s*disallowedTools:/.test(l))
  .flatMap((l) => [...l.matchAll(WEB)].map((m) => m[0]));

// The engine plans run against a throwaway HOME here; remove it when the test ends.
const tempHome = (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-web-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};

// Every adapter that renders agent files, and its folder inside the home (the path each adapter writes).
// Cursor's agents carry no tool list: lean-agents cannot drop a web tool there, so they keep Cursor's defaults (#765).
const ADAPTERS = {
  claude: path.join('.claude', 'agents'),
  'opencode-v2': path.join('.config', 'opencode', 'agents'),
  antigravity: path.join('.gemini', 'config', 'agents'),
  'vscode-copilot': path.join('.copilot', 'agents'),
  cursor: path.join('.cursor', 'agents'),
};
const AGENT_FILE = /^(debug|explore|planner|research|review)\.(agent\.)?md$/;

function readAgents(home) {
  const files = {};
  for (const [name, rel] of Object.entries(ADAPTERS)) {
    const dir = path.join(home, rel);
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      if (f.isFile() && AGENT_FILE.test(f.name)) files[`${name}/${f.name}`] = fs.readFileSync(path.join(dir, f.name), 'utf8');
    }
    for (const n of NAMES) assert.ok(files[`${name}/${n}.md`] ?? files[`${name}/${n}.agent.md`], `${name} rendered no ${n} agent in ${dir}`);
  }
  return files;
}

function plan(t, flags) {
  const home = tempHome(t);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec', '--lang', 'en', '--no-tools', '--agents', Object.keys(ADAPTERS).join(','), ...flags], { encoding: 'utf8', env: hermeticEnv(home) });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return readAgents(home);
}

const research = (files, name) => files[`${name}/research.md`] ?? files[`${name}/research.agent.md`];

// Out of scope here (#765): the harness defaults of Claude, Copilot, Cursor and the main sessions.
test('outbound off: no subagent file lean-agents writes grants a web tool', (t) => {
  for (const flags of [['--network', 'off'], ['--privacy', 'strict'], ['--outbound', 'off']]) {
    const files = plan(t, flags);
    for (const [file, text] of Object.entries(files)) {
      // A file without front matter would make grantsWeb return [] for the wrong reason.
      assert.match(text, /^---\r?\n[\s\S]*?\r?\n---\r?\n/, `${file} has no front-matter block`);
      assert.deepEqual(grantsWeb(text), [], `${file} keeps a web tool with ${flags.join(' ')}`);
    }
  }
});

// OpenCode allows any tool without a permission entry, so outbound off must deny the web tools on EVERY subagent, not just research.
test('outbound off: every OpenCode subagent denies webfetch and websearch', (t) => {
  const files = plan(t, ['--network', 'off']);
  for (const n of NAMES) {
    const text = files[`opencode-v2/${n}.md`];
    assert.match(text, /^\s+webfetch:\s*deny$/m, `opencode-v2 ${n} does not deny webfetch`);
    assert.match(text, /^\s+websearch:\s*deny$/m, `opencode-v2 ${n} does not deny websearch`);
  }
  assert.doesNotMatch(files['opencode-v2/research.md'], /webfetch:\s*allow/);
});

// Not `--network off --outbound on`: the engine rejects a category flag combined with a preset.
test('outbound on: the research subagent keeps the web tools it had', (t) => {
  for (const flags of [[], ['--network', 'on'], ['--telemetry', 'off']]) {
    const files = plan(t, flags);
    assert.match(research(files, 'claude'), /\bWebFetch\b/, `claude research with ${flags.join(' ')}`);
    assert.match(research(files, 'vscode-copilot'), /"web"/, `copilot research with ${flags.join(' ')}`);
    assert.match(research(files, 'opencode-v2'), /^\s*webfetch:\s*allow$/m, `opencode-v2 research with ${flags.join(' ')}`);
    assert.match(research(files, 'antigravity'), /^- search_web$/m, `antigravity research with ${flags.join(' ')}`);
  }
});

test('--project: outbound off drops the web tools from the repository subagents too', (t) => {
  const agents = (flags) => {
    const home = tempHome(t);
    const repo = path.join(home, 'repo');
    fs.mkdirSync(repo);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec', '--lang', 'en', '--no-tools', '--project', repo, ...flags], { encoding: 'utf8', env: hermeticEnv(home) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return [path.join(repo, '.github', 'agents'), path.join(repo, '.cursor', 'agents')].flatMap((d) => fs.readdirSync(d).filter((f) => AGENT_FILE.test(f)).map((f) => fs.readFileSync(path.join(d, f), 'utf8')));
  };
  for (const text of agents(['--network', 'off'])) assert.deepEqual(grantsWeb(text), [], 'a project agent keeps a web tool');
  assert.match(agents([]).find((t) => /name: research/.test(t)), /"web"/);
});

// Both renderers are exported: an older two-argument call must still mean "web on", never the outbound-off output.
test('the agent renderers keep web tools when called without the web argument', () => {
  const agent = { name: 'research', access: 'read-only', tier: 'balanced', description: 'research', body: 'body' };
  assert.match(renderAntigravityAgent(agent, null), /^- search_web$/m);
  assert.match(renderAntigravityAgent(agent, null, true), /^- read_url_content$/m);
  assert.match(renderOpenCodeAgent(agent, null), /^\s*webfetch:\s*allow$/m);
  assert.doesNotMatch(renderOpenCodeAgent(agent, null), /webfetch:\s*deny/);
});
