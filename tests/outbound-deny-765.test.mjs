// #765: with other outbound calls off, each harness must deny its web tools at the harness level, and --uninstall
// must take back only lean-agents' own entries (temp HOME only). Sources: docs/compatibility.md.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Every temp HOME this file makes is removed after the suite, none of them leaks into the runner's temp folder.
const MADE = [];
test.after(() => { for (const d of MADE) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); });
function home() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-deny-'));
  MADE.push(d);
  return d;
}

function lean(home, agents, flags) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec', '--lang', 'en', '--no-tools', '--agents', agents.join(','), ...flags], { encoding: 'utf8', env: hermeticEnv(home) });
  assert.equal(r.status, 0, r.stderr || r.stdout);
}

// The engine keeps the sample files' `// mine` comment; JSON.parse does not take it, so it is dropped before parsing.
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const OC = path.join('.config', 'opencode', 'opencode.jsonc');
const ocRules = (h) => json(path.join(h, OC)).permissions ?? [];
const claudeDeny = (h) => json(path.join(h, '.claude', 'settings.json')).permissions?.deny ?? [];
const denies = (rules, action) => rules.some((r) => r.action === action && r.resource === '*' && r.effect === 'deny');

test('Claude Code: outbound off denies WebFetch and WebSearch for the main session; outbound on writes neither', () => {
  const off = home();
  lean(off, ['claude'], ['--outbound', 'off']);
  assert.ok(claudeDeny(off).includes('WebFetch'), 'WebFetch is not denied');
  assert.ok(claudeDeny(off).includes('WebSearch'), 'WebSearch is not denied');

  const on = home();
  lean(on, ['claude'], ['--outbound', 'on']);
  assert.ok(!claudeDeny(on).includes('WebFetch'), 'outbound on must not deny WebFetch');
  assert.ok(!claudeDeny(on).includes('WebSearch'), 'outbound on must not deny WebSearch');
});

test('Claude Code: outbound off drops only the web tools from the read-write debug agent; outbound on keeps it inheriting all', () => {
  const file = (h) => path.join(h, '.claude', 'agents', 'debug.md');
  const off = home();
  lean(off, ['claude'], ['--outbound', 'off']);
  const restricted = fs.readFileSync(file(off), 'utf8');
  assert.match(restricted, /^disallowedTools: WebFetch, WebSearch$/m);
  assert.doesNotMatch(restricted, /^tools:/m, 'a read-write agent must keep every other tool, MCP included');

  const on = home();
  lean(on, ['claude'], ['--outbound', 'on']);
  const inherited = fs.readFileSync(file(on), 'utf8');
  assert.doesNotMatch(inherited, /^tools:/m, 'outbound on must not narrow the agent');
  assert.doesNotMatch(inherited, /^disallowedTools:/m, 'outbound on must not deny a tool');
});

test('VS Code Copilot: outbound off lists documented tool aliases without the web; outbound on keeps the agent inheriting all', () => {
  const file = (h) => path.join(h, '.copilot', 'agents', 'debug.agent.md');
  const off = home();
  lean(off, ['vscode-copilot'], ['--outbound', 'off']);
  assert.match(fs.readFileSync(file(off), 'utf8'), /^tools: \["execute","read","edit","search","todo"\]$/m);

  const on = home();
  lean(on, ['vscode-copilot'], ['--outbound', 'on']);
  assert.doesNotMatch(fs.readFileSync(file(on), 'utf8'), /^tools:/m, 'outbound on must not narrow the agent');
});

test('OpenCode 2: outbound off denies webfetch and websearch for the main session; outbound on writes neither', () => {
  const off = home();
  lean(off, ['opencode-v2'], ['--outbound', 'off']);
  assert.ok(denies(ocRules(off), 'webfetch'), 'webfetch is not denied');
  assert.ok(denies(ocRules(off), 'websearch'), 'websearch is not denied');

  const on = home();
  lean(on, ['opencode-v2'], ['--outbound', 'on']);
  assert.ok(!denies(ocRules(on), 'webfetch'), 'outbound on must not deny webfetch');
  assert.ok(!denies(ocRules(on), 'websearch'), 'outbound on must not deny websearch');
});

test('Antigravity: outbound off denies read_url and execute_url for the main session; outbound on writes no deny', () => {
  const file = (h) => path.join(h, '.gemini', 'antigravity-cli', 'settings.json');
  const off = home();
  lean(off, ['antigravity'], ['--outbound', 'off']);
  const deny = (fs.existsSync(file(off)) ? json(file(off)).permissions?.deny : undefined) ?? [];
  assert.ok(deny.includes('read_url(*)'), 'read_url is not denied');
  assert.ok(deny.includes('execute_url(*)'), 'execute_url is not denied');

  const on = home();
  lean(on, ['antigravity'], ['--outbound', 'on']);
  assert.ok(!fs.existsSync(file(on)), 'outbound on must not write the settings file');
});

// (a) A real JSONC user file: its comment and its own deny rule survive the install.
test('Claude Code: a JSONC settings file keeps its comment and its user deny rule', () => {
  const h = home();
  write(path.join(h, '.claude', 'settings.json'), '{\n  // mine\n  "permissions": { "deny": ["Bash(rm -rf *)"], "allow": ["Read"] }\n}\n');
  lean(h, ['claude'], ['--outbound', 'off']);
  const text = fs.readFileSync(path.join(h, '.claude', 'settings.json'), 'utf8');
  assert.match(text, /\/\/ mine/, 'the user comment is gone');
  assert.deepEqual(claudeDeny(h), ['Bash(rm -rf *)', 'WebFetch', 'WebSearch'], 'the user rule must come first and stay');
});

test('OpenCode 2: a JSONC config keeps its comment and its user rule object', () => {
  const h = home();
  const shell = { action: 'shell', resource: '*', effect: 'ask' };
  write(path.join(h, OC), `{\n  // keep me\n  "permissions": [\n    ${JSON.stringify(shell)}\n  ]\n}\n`);
  lean(h, ['opencode-v2'], ['--outbound', 'off']);
  const text = fs.readFileSync(path.join(h, OC), 'utf8');
  assert.match(text, /\/\/ keep me/, 'the user comment is gone');
  assert.deepEqual(ocRules(h)[0], shell, 'the user rule must stay in front');
  assert.ok(denies(ocRules(h), 'webfetch') && denies(ocRules(h), 'websearch'), 'both web actions must be denied');
});

test('Antigravity: the user\'s settings file keeps its deny rule and the user\'s own rules', () => {
  const h = home();
  const file = path.join(h, '.gemini', 'antigravity-cli', 'settings.json');
  write(file, '{\n  // mine\n  "permissions": { "deny": ["command(rm -rf)"], "allow": ["command(git)"], "ask": ["command(*)"] },\n  "trustedWorkspaces": ["/x"]\n}\n');
  lean(h, ['antigravity'], ['--outbound', 'off']);
  const after = json(file);
  assert.match(fs.readFileSync(file, 'utf8'), /\/\/ mine/, 'the user comment is gone');
  assert.deepEqual(after.permissions, { deny: ['command(rm -rf)', 'read_url(*)', 'execute_url(*)'], allow: ['command(git)'], ask: ['command(*)'] }, `the user rules must stay: ${JSON.stringify(after.permissions)}`);
  assert.deepEqual(after.trustedWorkspaces, ['/x']);
});

// Both renderers are exported: an older two-argument call must still mean "web on", never the outbound-off agent.
test('a two-argument render of debug keeps the agent inheriting every tool', async () => {
  const { renderClaudeAgent } = await import('../scripts/lib/adapters/claude.mjs');
  const { renderCopilotAgent } = await import('../scripts/lib/adapters/vscode-copilot.mjs');
  const agent = { name: 'debug', access: 'read-write', tier: 'balanced', description: 'debug', body: 'body' };
  const claude = renderClaudeAgent(agent, null);
  assert.doesNotMatch(claude, /^disallowedTools:/m, 'a two-argument call must not deny a tool');
  assert.doesNotMatch(claude, /^tools:/m, 'a two-argument call must not narrow the agent');
  assert.doesNotMatch(renderCopilotAgent(agent, null), /^tools:/m, 'copilot: a two-argument call must not narrow the agent');
});

// Each JSON adapter: a real JSONC user file (comment + own rule) survives install and --uninstall, and ours go.
test('--uninstall leaves the user\'s JSONC comment and rule and takes back only lean-agents\' rules', () => {
  const cases = [
    {
      agent: 'claude',
      file: path.join('.claude', 'settings.json'),
      setup: '{\n  // mine\n  "permissions": { "deny": ["Bash(rm -rf *)"], "allow": ["Read"] }\n}\n',
      still: (h) => { const f = path.join(h, '.claude', 'settings.json'); return { comment: /\/\/ mine/.test(fs.readFileSync(f, 'utf8')), permissions: json(f).permissions }; },
      afterInstall: (h) => assert.deepEqual(claudeDeny(h), ['Bash(rm -rf *)', 'WebFetch', 'WebSearch'], 'the user rule must come first and stay'),
      afterUndo: { comment: true, permissions: { deny: ['Bash(rm -rf *)'], allow: ['Read'] } },
    },
    {
      agent: 'opencode-v2',
      file: OC,
      setup: '{\n  // mine\n  "permissions": [ { "action": "shell", "resource": "*", "effect": "ask" } ]\n}\n',
      still: (h) => ({ comment: /\/\/ mine/.test(fs.readFileSync(path.join(h, OC), 'utf8')), permissions: ocRules(h) }),
      afterInstall: (h) => assert.ok(denies(ocRules(h), 'webfetch') && denies(ocRules(h), 'websearch'), 'both web actions must be denied'),
      afterUndo: { comment: true, permissions: [{ action: 'shell', resource: '*', effect: 'ask' }] },
    },
    {
      agent: 'antigravity',
      file: path.join('.gemini', 'antigravity-cli', 'settings.json'),
      setup: '{\n  // mine\n  "permissions": { "deny": ["command(rm -rf)"], "allow": ["command(git)"] }\n}\n',
      still: (h) => { const f = path.join(h, '.gemini', 'antigravity-cli', 'settings.json'); return { comment: /\/\/ mine/.test(fs.readFileSync(f, 'utf8')), permissions: json(f).permissions }; },
      afterInstall: (h) => assert.deepEqual(json(path.join(h, '.gemini', 'antigravity-cli', 'settings.json')).permissions, { deny: ['command(rm -rf)', 'read_url(*)', 'execute_url(*)'], allow: ['command(git)'] }, 'the user rules must stay'),
      afterUndo: { comment: true, permissions: { deny: ['command(rm -rf)'], allow: ['command(git)'] } },
    },
  ];
  for (const c of cases) {
    const h = home();
    write(path.join(h, c.file), c.setup);
    lean(h, [c.agent], ['--outbound', 'off']);
    c.afterInstall(h);
    lean(h, [c.agent], ['--uninstall']);
    assert.deepEqual(c.still(h), c.afterUndo, `${c.agent}: --uninstall left ${JSON.stringify(c.still(h))}`);
  }
});

// (b) A rule the user adds after the install must survive --uninstall: only lean-agents' own two go.
test('--uninstall removes only lean-agents\' two rules, after the user adds their own', () => {
  const claude = home();
  lean(claude, ['claude'], ['--outbound', 'off']);
  const cFile = path.join(claude, '.claude', 'settings.json');
  const c = json(cFile);
  c.permissions.deny.push('Bash(rm -rf *)');
  write(cFile, JSON.stringify(c, null, 2) + '\n');
  lean(claude, ['claude'], ['--uninstall']);
  const cLeft = json(cFile).permissions.deny;
  assert.deepEqual(cLeft, ['Bash(rm -rf *)'], `--uninstall left ${JSON.stringify(cLeft)}`);

  const oc = home();
  lean(oc, ['opencode-v2'], ['--outbound', 'off']);
  const ocFile = path.join(oc, OC);
  const shell = { action: 'shell', resource: '*', effect: 'ask' };
  const o = json(ocFile);
  o.permissions.push(shell);
  write(ocFile, JSON.stringify(o, null, 2) + '\n');
  lean(oc, ['opencode-v2'], ['--uninstall']);
  assert.deepEqual(ocRules(oc), [shell], `--uninstall left ${JSON.stringify(ocRules(oc))}`);

  const agy = home();
  lean(agy, ['antigravity'], ['--outbound', 'off']);
  const aFile = path.join(agy, '.gemini', 'antigravity-cli', 'settings.json');
  const a = json(aFile);
  a.permissions.deny.push('command(sudo)');
  write(aFile, JSON.stringify(a, null, 2) + '\n');
  lean(agy, ['antigravity'], ['--uninstall']);
  const aLeft = json(aFile).permissions;
  assert.deepEqual(aLeft, { deny: ['command(sudo)'] }, `--uninstall left ${JSON.stringify(aLeft)}`);
});

// (c) A second run adds nothing twice and leaves the user's order alone.
test('a second run leaves every deny list as it was', () => {
  const files = {
    claude: path.join('.claude', 'settings.json'),
    'opencode-v2': OC,
    antigravity: path.join('.gemini', 'antigravity-cli', 'settings.json'),
  };
  for (const [agent, rel] of Object.entries(files)) {
    const h = home();
    lean(h, [agent], ['--outbound', 'off']);
    const file = path.join(h, rel);
    const once = fs.readFileSync(file, 'utf8');
    lean(h, [agent], ['--outbound', 'off']);
    assert.equal(fs.readFileSync(file, 'utf8'), once, `${agent}: a second run changed the file`);
  }
});
