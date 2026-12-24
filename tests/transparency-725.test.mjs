// #725: --doctor --no-mcp, file edits in --dry-run --json, the two OpenCode profiles and a truthful summary page. Temp HOME only.
import './helpers/temp-cleanup.mjs';
import './stub-orca.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { renderSummary } from '../scripts/lib/summary-html.mjs';
import { PINS } from '../scripts/lib/pins.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const tmp = (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-725-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};
const lean = (home, args, env = {}) => spawnSync(process.execPath, [LEAN, '--home', home, ...args], { encoding: 'utf8', input: '', env: hermeticEnv(home, env) });
const ok = (r) => { assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const summary = (home) => fs.readFileSync(path.join(home, '.config', 'lean-agents', 'summary.html'), 'utf8');
const BASE = ['--yes', '--no-exec', '--no-tools', '--lang', 'en', '--privacy', 'standard'];

test('doctor with noMcp runs no `mcp list` and no npx codeburn, and says so', (t) => {
  const home = tmp(t);
  const calls = [];
  const run = (argv) => { calls.push(argv); return { ok: false, out: '', status: 1 }; };
  const state = { version: '0', commands: [], files: [], options: { agents: ['claude', 'cursor', 'antigravity', 'opencode-v2'], tools: ['serena', 'codeburn'], privacy: 'standard', network: preset('on') } };
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try { doctor({ home, state, exec: true, json: true, run, noMcp: true }); } finally { process.stdout.write = write; }
  assert.ok(calls.length, 'the stub recorded the other checks');
  assert.deepEqual(calls.filter((a) => a.includes('mcp') || a[0] === 'npx'), []);
  // `opencode debug config` starts the configured MCP servers (real binary, 2.4.5).
  assert.deepEqual(calls.filter((a) => a[0] === 'opencode' && a[1] === 'debug'), []);
  const rows = JSON.parse(out).rows;
  for (const item of ['mcp servers', 'codeburn runs', 'opencode resolved config']) {
    const row = rows.find((r) => r.item === item);
    assert.equal(row?.status, 'skipped', item);
    assert.match(row.detail, /skipped \(--no-mcp\)/);
  }
  assert.equal(rows.some((r) => / mcp (serena|playwright)$/.test(r.item)), false);
});

// The stub is a shell script, so the end-to-end pass of the flag is checked on macOS; the unit test above covers Windows.
test('--doctor --no-mcp reaches doctor: a stub claude never gets `mcp list`', { skip: process.platform === 'win32' }, (t) => {
  const home = tmp(t);
  ok(lean(home, [...BASE, '--agents', 'claude']));
  const bin = path.join(home, 'stub-bin');
  fs.mkdirSync(bin);
  const log = path.join(home, 'argv.log');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$@" >> "${log}"\necho 2.0.0\n`, { mode: 0o755 });
  const r = lean(home, ['--doctor', '--no-mcp'], { PATH: bin });
  assert.doesNotMatch(r.stderr, /unknown option/);
  const argv = fs.readFileSync(log, 'utf8');
  assert.match(argv, /--version/);
  assert.doesNotMatch(argv, /mcp/);
});

test('--help lists --no-mcp', (t) => {
  assert.match(ok(lean(tmp(t), ['--help'])), /--no-mcp/);
});

test('--dry-run --json lists opencode.jsonc key edits, redacted and without the home path', (t) => {
  const home = tmp(t);
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), '{\n  // mine\n  "share": "ghp_abcdefghijklmnop1234"\n}\n');
  const out = ok(lean(home, ['--dry-run', '--json', '--no-exec', '--no-tools', '--lang', 'en', '--network', 'off', '--agents', 'opencode-v2', '--profile', 'github-copilot']));
  const file = JSON.parse(out).files.find((f) => f.path.endsWith('opencode.jsonc'));
  assert.deepEqual(file.edits.find((e) => e.key === 'model'), { key: 'model', mode: 'setIfAbsent', old: null, new: 'github-copilot/claude-sonnet-5.5' });
  assert.equal(file.edits.find((e) => e.key === 'share').old, '<token>');
  assert.ok(file.edits.some((e) => typeof e.new === 'string' && /^~[\\/]/.test(e.new)), 'a path under home is shown as ~');
  assert.equal(out.includes(home) || out.includes(JSON.stringify(home).slice(1, -1)), false);
  assert.doesNotMatch(out, /ghp_/);
});

test('--update with a saved `none` profile shows the manual model step', (t) => {
  const home = tmp(t);
  ok(lean(home, [...BASE, '--agents', 'opencode-v2', '--profile', 'none']));
  const out = ok(lean(home, ['--update', '--yes', '--no-exec']));
  assert.match(out, /set `?model`? on each subagent/i);
  assert.match(summary(home), /on each subagent/);
  assert.match(summary(home), /agents\.&lt;name&gt;\.model/);
  assert.doesNotMatch(summary(home), /cheap subagents/);
});

test('with the github-copilot profile there is no manual model step', (t) => {
  const home = tmp(t);
  const out = ok(lean(home, [...BASE, '--agents', 'opencode-v2', '--profile', 'github-copilot']));
  assert.doesNotMatch(out + summary(home), /on each subagent/);
  assert.match(summary(home), /cheap subagents/);
});

test('a removed profile name, passed or saved, stops with exit 1 and a clear message, changing nothing', (t) => {
  const home = tmp(t);
  for (const name of ['anthropic-api', 'openai-api', 'opencode-go', 'vertex-gemini']) {
    const r = lean(home, [...BASE, '--agents', 'opencode-v2', '--profile', name]);
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, new RegExp(`profile "${name}".*github-copilot.*none`));
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
  assert.equal(fs.existsSync(stateFile(home)), false);

  ok(lean(home, [...BASE, '--agents', 'opencode-v2', '--profile', 'github-copilot']));
  const state = readJson(stateFile(home));
  state.options.profile = 'vertex-gemini';
  fs.writeFileSync(stateFile(home), JSON.stringify(state));
  const before = fs.readFileSync(stateFile(home), 'utf8');
  const r = lean(home, ['--update', '--yes', '--no-exec']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /profile "vertex-gemini".*--profile none/);
  assert.equal(fs.readFileSync(stateFile(home), 'utf8'), before);
  ok(lean(home, ['--update', '--yes', '--no-exec', '--profile', 'none']));
});

test('summary page rows match what was installed and what doctor reports', (t) => {
  const home = tmp(t);
  // --network off keeps a requested copilot-usage (#871), so the page lists it; the --update rewrites files, so state.json lists them twice.
  const first = ok(lean(home, ['--yes', '--no-exec', '--lang', 'en', '--network', 'off', '--agents', 'claude,opencode-v2', '--tools', 'serena,copilot-usage', '--profile', 'github-copilot']));
  const again = ok(lean(home, ['--update', '--yes', '--no-exec', '--profile', 'none']));
  // context-mode is skipped (not installed) on a runner without a Node it accepts; the page must then not list it either.
  const ctxSkipped = /context-mode needs Node/.test(first + again);
  const page = summary(home);
  const rows = JSON.parse(lean(home, ['--doctor', '--no-exec', '--json']).stdout).rows;
  const codes = (label) => [...(new RegExp(`<li>${label}: (.*?)</li>`).exec(page)?.[1] ?? '').matchAll(/<code>(.*?)<\/code>/g)].map((m) => m[1]);
  assert.deepEqual(codes('Agents'), /agents: (.*), privacy/.exec(rows.find((r) => r.item === 'lean-agents').detail)[1].split(', '));
  assert.deepEqual(codes('Tools'), ctxSkipped ? ['rtk', 'serena', 'copilot-usage'] : ['rtk', 'context-mode', 'serena', 'copilot-usage']);
  const paths = new Set(readJson(stateFile(home)).files.map((f) => f.path));
  assert.ok(paths.size < readJson(stateFile(home)).files.length, 'the state holds repeated paths');
  assert.equal(Number(/Files written: (\d+)/.exec(page)[1]), paths.size);
  assert.equal(rows.filter((r) => /^~[\\/]/.test(r.item) && ['ok', 'changed', 'error'].includes(r.status)).length, paths.size);
});

test('summary page: no auto-update or cheap-subagent claim that is not true', () => {
  const page = (options) => renderSummary({ state: { options: { agents: ['claude'], tools: [], lang: 'en', ...options }, files: [], commands: [] }, version: '0', home: '' });
  assert.match(page({}), /auto-update off/);
  assert.doesNotMatch(page({ keepUpdater: true }), /auto-update off/);
  assert.match(page({ keepUpdater: true }), /You kept auto-updates on/);
  assert.doesNotMatch(page({ agents: ['cursor'] }), /cheap subagents/);
  assert.match(page({}), /a value you set yourself stays/);
});

test('--dry-run --json redacts a user secret in an old value: key name, command flag, header or env', (t) => {
  const home = tmp(t);
  const dir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  // `share` is overwritten with --network off, so whatever it held comes out as `old`.
  const mine = { DB_PASS: 'zzsecret1', cookie: 'zzsecret2', command: ['db', '--password', 'zzsecret3'], line: 'db --api-key zzsecret4', headers: { 'X-Custom': 'zzsecret5' }, env: { PLAIN: 'zzsecret6' } };
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), JSON.stringify({ share: mine }));
  const out = ok(lean(home, ['--dry-run', '--json', '--no-exec', '--no-tools', '--lang', 'en', '--network', 'off', '--agents', 'opencode-v2', '--profile', 'none']));
  const old = JSON.parse(out).files.find((f) => f.path.endsWith('opencode.jsonc')).edits.find((e) => e.key === 'share').old;
  assert.deepEqual(old.command.slice(0, 2), ['db', '--password']);
  assert.doesNotMatch(out, /zzsecret/);
});

// A dry run over seeded files: returns the raw output and the edits of one file.
function dryRun(home, seeds, args) {
  for (const [rel, data] of Object.entries(seeds)) {
    const file = path.join(home, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  }
  const out = ok(lean(home, ['--dry-run', '--json', '--no-exec', '--lang', 'en', '--network', 'off', ...args]));
  const edits = (name) => JSON.parse(out).files.filter((f) => f.path.endsWith(name)).flatMap((f) => f.edits ?? []);
  return { out, edits };
}
const OC = ['--agents', 'opencode-v2', '--profile', 'none', '--no-tools'];

test('--dry-run --json redacts --flag=value in strings and arrays, in old and new values', (t) => {
  const flags = ['cmd --api-key=zzsecret1', ['cmd', '--token=zzsecret2'], 'cmd --auth=zzsecret3', ['cmd', '--cookie=zzsecret4'], 'cmd --pwd = "zzsecret5 zzsecret6"'];
  const { out, edits } = dryRun(tmp(t), { '.config/opencode/opencode.jsonc': { share: flags, mcp: { servers: { x: { type: 'remote', url: 'https://example.invalid', oauth: { redirectUri: 'cmd --auth=zzsecret7' } } } } } }, OC);
  const list = edits('opencode.jsonc');
  assert.ok(list.find((e) => e.key === 'share').old, 'the old value is shown');
  assert.ok(list.find((e) => e.key === 'mcp.servers.x.oauth.redirect_uri').new, 'the new value is shown');
  assert.doesNotMatch(out, /zzsecret/);
});

test('--dry-run --json hides old and new of every key under env, environment or headers', (t) => {
  const { out, edits } = dryRun(tmp(t), {
    '.claude/settings.json': { env: { DISABLE_TELEMETRY: 'zzsecret1' } },
    '.config/opencode/opencode.jsonc': { mcp: { servers: { headers: { type: 'remote', url: 'https://example.invalid', oauth: { clientId: 'zzsecret2' } } } } },
  }, ['--agents', 'claude,opencode-v2', '--profile', 'none', '--no-tools']);
  assert.doesNotMatch(out, /zzsecret/);
  const env = edits('settings.json').filter((e) => e.key.startsWith('env.'));
  assert.ok(env.length);
  for (const e of env) for (const v of [e.old, e.new]) assert.ok(v === null || v === '[redacted]', `${e.key}: ${v}`);
  assert.equal(edits('opencode.jsonc').find((e) => e.key === 'mcp.servers.headers.oauth.client_id').new, '[redacted]');
});

test('--dry-run --json reports arrayAdd, arrayRemove and remove edits', (t) => {
  const pkg = PINS['opencode-dcp'].source;
  const { edits } = dryRun(tmp(t), {
    '.config/opencode/opencode.jsonc': { plugins: [pkg], mcp: { servers: { x: { type: 'remote', url: 'https://example.invalid', enabled: false } } } },
    '.config/opencode/cli.json': { plugins: [`${pkg}@1.0.0`] },
  }, ['--agents', 'opencode-v2', '--profile', 'none', '--tools', 'dcp']);
  const main = edits('opencode.jsonc');
  const rules = main.find((e) => e.key === 'instructions');
  assert.deepEqual([rules.mode, rules.old], ['arrayAdd', null]);
  assert.match(rules.new, /^~[\\/]/);
  assert.deepEqual(main.find((e) => e.key === 'mcp.servers.x.enabled'), { key: 'mcp.servers.x.enabled', mode: 'remove', old: false, new: null });
  assert.deepEqual(edits('cli.json').find((e) => e.mode === 'arrayRemove'), { key: 'plugins', mode: 'arrayRemove', old: `${pkg}@1.0.0`, new: null });
});

test('--add-tools and --remove-tools with a saved removed profile name say so and do not crash', (t) => {
  const home = tmp(t);
  ok(lean(home, ['--yes', '--no-exec', '--lang', 'en', '--privacy', 'standard', '--agents', 'opencode-v2', '--tools', 'codeburn', '--profile', 'github-copilot']));
  const state = readJson(stateFile(home));
  state.options.profile = 'openai-api';
  fs.writeFileSync(stateFile(home), JSON.stringify(state));
  const add = lean(home, ['--add-tools', 'serena', '--yes', '--no-exec']);
  assert.equal(add.status, 1);
  assert.match(add.stderr, /profile "openai-api".*--profile none/);
  assert.doesNotMatch(add.stderr, /\n\s+at /);
  assert.match(ok(lean(home, ['--remove-tools', 'codeburn', '--yes', '--no-exec'])), /profile "openai-api" is no longer offered.*--update --profile/);
  assert.equal(readJson(stateFile(home)).options.tools.includes('codeburn'), false);
});

test('--lang es shows the manual model step in Spanish', (t) => {
  const home = tmp(t);
  ok(lean(home, ['--yes', '--no-exec', '--no-tools', '--lang', 'es', '--privacy', 'standard', '--agents', 'opencode-v2', '--profile', 'none']));
  assert.match(summary(home), /en cada subagente/);
});
