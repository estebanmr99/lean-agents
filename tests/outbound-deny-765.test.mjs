// #765: with other outbound calls off, each harness must deny its web tools at the harness level, and --uninstall
// must take back only lean-agents' own entries (temp HOME only). Sources: docs/compatibility.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function home() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lean-deny-'));
}

function lean(home, agents, flags) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec', '--lang', 'en', '--no-tools', '--agents', agents.join(','), ...flags], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr || r.stdout);
}

// The sample files carry a `// mine` comment on its own line; jsonc-parser keeps it, JSON.parse does not take it.
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'));
const OC = path.join('.config', 'opencode', 'opencode.jsonc');
const ocRules = (h) => json(path.join(h, OC)).permissions ?? [];
const claudeDeny = (h) => json(path.join(h, '.claude', 'settings.json')).permissions?.deny ?? [];
const denies = (rules, action) => rules.some((r) => r.action === action && r.effect === 'deny');

test('Claude Code: outbound off denies WebFetch and WebSearch for the main session; outbound on writes no deny', () => {
  const off = home();
  lean(off, ['claude'], ['--outbound', 'off']);
  assert.ok(claudeDeny(off).includes('WebFetch'), 'WebFetch is not denied');
  assert.ok(claudeDeny(off).includes('WebSearch'), 'WebSearch is not denied');

  const on = home();
  lean(on, ['claude'], ['--outbound', 'on']);
  assert.ok(!claudeDeny(on).includes('WebFetch'), 'outbound on must not deny WebFetch');
});

test('Claude Code: the read-write debug agent has a tool list without the web, and it stays without outbound off', () => {
  const file = (h) => path.join(h, '.claude', 'agents', 'debug.md');
  const off = home();
  lean(off, ['claude'], ['--outbound', 'off']);
  assert.match(fs.readFileSync(file(off), 'utf8'), /^tools: Read, Grep, Glob, Bash, Edit, Write$/m);

  const on = home();
  lean(on, ['claude'], ['--outbound', 'on']);
  assert.match(fs.readFileSync(file(on), 'utf8'), /^tools: Read, Grep, Glob, Bash, Edit, Write$/m);
});

test('VS Code Copilot: the read-write debug agent lists only documented tool aliases without the web', () => {
  const file = (h) => path.join(h, '.copilot', 'agents', 'debug.agent.md');
  const off = home();
  lean(off, ['vscode-copilot'], ['--outbound', 'off']);
  assert.match(fs.readFileSync(file(off), 'utf8'), /^tools: \["execute","read","edit","search","todo"\]$/m);

  const on = home();
  lean(on, ['vscode-copilot'], ['--outbound', 'on']);
  assert.match(fs.readFileSync(file(on), 'utf8'), /^tools: \["execute","read","edit","search","todo"\]$/m);
});

test('OpenCode 2: outbound off denies webfetch and websearch for the main session; outbound on writes no rule', () => {
  const off = home();
  lean(off, ['opencode-v2'], ['--outbound', 'off']);
  assert.ok(denies(ocRules(off), 'webfetch'), 'webfetch is not denied');
  assert.ok(denies(ocRules(off), 'websearch'), 'websearch is not denied');

  const on = home();
  lean(on, ['opencode-v2'], ['--outbound', 'on']);
  assert.ok(!denies(ocRules(on), 'webfetch'), 'outbound on must not deny webfetch');
});

test('Antigravity: outbound off denies read_url and execute_url for the main session; outbound on writes no deny', async () => {
  const file = (h) => path.join(h, '.gemini', 'antigravity-cli', 'settings.json');
  const off = home();
  lean(off, ['antigravity'], ['--outbound', 'off']);
  const deny = (fs.existsSync(file(off)) ? json(file(off)).permissions?.deny : undefined) ?? [];
  assert.ok(deny.includes('read_url(*)'), 'read_url is not denied');
  assert.ok(deny.includes('execute_url(*)'), 'execute_url is not denied');

  const on = home();
  lean(on, ['antigravity'], ['--outbound', 'on']);
  assert.ok(!fs.existsSync(file(on)), 'outbound on must not write the settings file');

  // The debug agent's explicit tool list already leaves out both web tools.
  const agent = { name: 'debug', access: 'read-write', tier: 'balanced', description: 'debug', body: 'body' };
  assert.doesNotMatch((await import('../scripts/lib/adapters/antigravity.mjs')).renderAntigravityAgent(agent, null, false), /search_web|read_url_content/);
});

test('Cursor: no documented tool list, so lean-agents writes none (VERIFY in docs/compatibility.md)', async () => {
  const { renderCursorAgent } = await import('../scripts/lib/adapters/cursor.mjs');
  const agent = { name: 'debug', access: 'read-write', tier: 'balanced', description: 'debug', body: 'body' };
  assert.doesNotMatch(renderCursorAgent(agent), /\b(tools|web|search_web|read_url_content)\b/);
});

// A user deny rule that sits in the same list as ours: it stays, and only ours go on --uninstall.
test('--uninstall keeps the user\'s own deny rule in the same list and removes only lean-agents\' (Claude and OpenCode)', () => {
  const userRule = 'Bash(rm -rf *)';
  const claude = home();
  fs.mkdirSync(path.join(claude, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(claude, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: [userRule], allow: ['Read'] } }, null, 2) + '\n');
  lean(claude, ['claude'], ['--outbound', 'off']);
  assert.deepEqual(claudeDeny(claude), [userRule, 'WebFetch', 'WebSearch'], 'the user rule must come first and stay');
  lean(claude, ['claude'], ['--uninstall']);
  const c = json(path.join(claude, '.claude', 'settings.json'));
  assert.deepEqual(c.permissions.deny, [userRule], `--uninstall left ${JSON.stringify(c.permissions)}`);
  assert.deepEqual(c.permissions.allow, ['Read'], 'the user allow rule must stay');

  const oc = home();
  const ocFile = path.join(oc, OC);
  fs.mkdirSync(path.dirname(ocFile), { recursive: true });
  const shell = { action: 'shell', resource: '*', effect: 'ask' };
  fs.writeFileSync(ocFile, JSON.stringify({ permissions: [shell] }, null, 2) + '\n');
  lean(oc, ['opencode-v2'], ['--outbound', 'off']);
  const rules = ocRules(oc);
  assert.deepEqual(rules[0], shell, 'the user rule must stay in front');
  assert.ok(denies(rules, 'webfetch') && denies(rules, 'websearch'));
  lean(oc, ['opencode-v2'], ['--uninstall']);
  const left = fs.existsSync(ocFile) ? ocRules(oc) : [];
  assert.deepEqual(left, [shell], `--uninstall left ${JSON.stringify(left)}`);
});

test('--uninstall takes back Antigravity\'s two web denies and keeps the user\'s own deny rule', () => {
  const h = home();
  const file = path.join(h, '.gemini', 'antigravity-cli', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ permissions: { deny: ['command(rm -rf)'], allow: ['command(git)'], ask: ['command(*)'] }, trustedWorkspaces: ['/x'] }, null, 2) + '\n');
  lean(h, ['antigravity'], ['--outbound', 'off']);
  const deny = json(file).permissions.deny;
  assert.deepEqual(deny, ['command(rm -rf)', 'read_url(*)', 'execute_url(*)'], 'the user rule must come first and stay');

  lean(h, ['antigravity'], ['--uninstall']);
  const after = json(file);
  assert.deepEqual(after.permissions, { deny: ['command(rm -rf)'], allow: ['command(git)'], ask: ['command(*)'] }, `--uninstall left ${JSON.stringify(after.permissions)}`);
  assert.deepEqual(after.trustedWorkspaces, ['/x'], 'the user setting must stay');
});
