// Custom MCP loader: default path, --custom-file, validation and secret redaction (#730). Temp HOME, no real binaries.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const SECRET = 'super-secret-token-value-1234567890';

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'custom-mcp-'));
const defaultFile = (h) => path.join(h, '.config', 'lean-agents', 'custom.json');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function writeRaw(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function lean(h, args, extra = {}) {
  // Hermetic env, like tests/engine.test.mjs: the engine gets a temp HOME, PATH and NVM_DIR, never the host's.
  const env = hermeticEnv(h, { XDG_CONFIG_HOME: path.join(h, '.config'), ...extra });
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
}

const loader = () => import('../scripts/lib/custom-mcp.mjs');

test('normalizes { name, command, args, env } and fills defaults', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  writeJson(defaultFile(h), { servers: [
    { name: 'm365', command: 'm365', args: ['mcp'] },
    { name: 'confluence', command: 'relay', env: { TOKEN: '${CONFLUENCE_TOKEN}' } },
  ] });
  assert.deepEqual(loadCustomMcp({ home: h }).servers, [
    { name: 'm365', command: 'm365', args: ['mcp'], env: {} },
    { name: 'confluence', command: 'relay', args: [], env: { TOKEN: '${CONFLUENCE_TOKEN}' } },
  ]);
});

test('a missing default file is a no-op', async () => {
  const { loadCustomMcp } = await loader();
  assert.deepEqual(loadCustomMcp({ home: home() }), { servers: [], skills: [] });
});

// The default file follows XDG_CONFIG_HOME when it is set (#730): <config>/lean-agents/custom.json.
test('the default file lives under XDG_CONFIG_HOME when it is set', async () => {
  const { loadCustomMcp, customMcpFile } = await loader();
  const h = home();
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(h, 'xdg');
  try {
    assert.equal(customMcpFile(h), path.join(h, 'xdg', 'lean-agents', 'custom.json'));
    writeJson(path.join(h, 'xdg', 'lean-agents', 'custom.json'), { servers: [{ name: 'zephyr', command: 'zephyr-mcp' }] });
    assert.deepEqual(loadCustomMcp({ home: h }).servers.map((s) => s.name), ['zephyr']);
  } finally {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
  }
  // Unset: the file sits under ~/.config.
  assert.equal(customMcpFile(h), path.join(h, '.config', 'lean-agents', 'custom.json'));
});

// The help names the flag and the default file, never the unreleased names they replaced (MCP in them).
test('--help names --custom-file and the custom.json default', () => {
  const r = lean(home(), ['--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--custom-file <path>.*custom\.json/);
  assert.doesNotMatch(r.stdout, /--mcp-|custom-mcp\b/i, 'no pre-rename flag or file name');
});

test('--custom-file reads another file', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  const file = path.join(h, 'team', 'mcp.json');
  writeJson(file, { servers: [{ name: 'zephyr', command: 'zephyr-mcp' }] });
  assert.deepEqual(loadCustomMcp({ home: h, file }).servers.map((s) => s.name), ['zephyr']);
});

test('a missing explicit --custom-file is an error that names the path', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  const file = path.join(h, 'missing.json');
  assert.throws(() => loadCustomMcp({ home: h, file }), (e) => e.message.includes('missing.json'));
});

test('rejects bad schema: name, command, args, env and the file shape', async () => {
  const { loadCustomMcp } = await loader();
  const bad = [
    [[{ command: 'x' }], /name/],
    [[{ name: 'a b', command: 'x' }], /name/],
    [[{ name: 'x' }], /command/],
    [[{ name: 'x', command: '' }], /command/],
    [[{ name: 'x', command: 'c', args: 'not-an-array' }], /args/],
    [[{ name: 'x', command: 'c', args: [1] }], /args/],
    [[{ name: 'x', command: 'c', env: ['A=1'] }], /env/],
    [[{ name: 'x', command: 'c', env: { A: 1 } }], /env/],
    [[{ name: 'x', command: 'c' }, { name: 'x', command: 'd' }], /duplicate/],
    [{ notServers: [] }, /servers/],
    ['not-an-object', /servers/],
  ];
  for (const [servers, re] of bad) {
    const h = home();
    writeJson(defaultFile(h), Array.isArray(servers) ? { servers } : servers);
    assert.throws(() => loadCustomMcp({ home: h }), re, JSON.stringify(servers));
  }
});

test('rejects names the built-in MCP servers already use', async () => {
  const { loadCustomMcp } = await loader();
  for (const name of ['serena', 'playwright', 'playwright-extension', 'context-mode']) {
    const h = home();
    writeJson(defaultFile(h), { servers: [{ name, command: 'x' }] });
    assert.throws(() => loadCustomMcp({ home: h }), /built-in/, name);
  }
});

test('never prints env values from the CLI path', async () => {
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { TOKEN: '${TEAM_API_TOKEN}' } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude'], { TEAM_API_TOKEN: SECRET });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  assert.match(r.stdout + r.stderr, /team/);
});

test('--dry-run --json reports the loaded custom servers with env values redacted', async () => {
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { TOKEN: '${TEAM_API_TOKEN}' } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude'], { TEAM_API_TOKEN: SECRET });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  assert.match(r.stdout, /"customMcp"/);
  assert.match(r.stdout, /team/);
});

test('the CLI errors on a missing explicit --custom-file and writes nothing', async () => {
  const h = home();
  const file = path.join(h, 'nope.json');
  const r = lean(h, ['--yes', '--no-exec', '--agents', 'claude', '--custom-file', file]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nope\.json/);
  assert.equal(fs.existsSync(path.join(h, '.claude')), false);
});

test('an invalid custom file stops the CLI before it writes anything', async () => {
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'serena', command: 'x' }] });
  const r = lean(h, ['--yes', '--no-exec', '--agents', 'claude']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /built-in/);
  assert.equal(fs.existsSync(path.join(h, '.claude')), false);
});

// HIGH: jsonc-parser recovers from bad JSON; the loader must not accept what it recovered.
test('rejects malformed JSON instead of using the parser\'s recovery', async () => {
  const { loadCustomMcp } = await loader();
  const malformed = [
    '{ "servers": [ { "name": "a", "command": "c" } ', // truncated
    '{ "servers": [ { "name": "a" "command": "c" } ] }', // missing comma
    '{ "servers": [ { name: "a", command: "c" } ] }', // unquoted keys and values
    '{ "servers": [ { "name": "a", "command": "c", } ] ', // missing close
  ];
  for (const text of malformed) {
    const h = home();
    writeRaw(defaultFile(h), text);
    assert.throws(() => loadCustomMcp({ home: h }), /not valid JSON/i, text);
  }
});

// MEDIUM: a bad env key becomes a broken flag, TOML key or config key in 730b.
test('rejects env keys that are not shell-style identifiers', async () => {
  const { loadCustomMcp } = await loader();
  const badKeys = ['', 'A B', 'A=B', '1TOKEN', 'TOKEN-1', 'TOKEN.NAME', 'TOKEN NAME', '$TOKEN'];
  for (const key of badKeys) {
    const h = home();
    writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'c', env: { [key]: '${X}' } }] });
    assert.throws(() => loadCustomMcp({ home: h }), /env key/, JSON.stringify(key));
  }
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'c', env: { _A1: '${_A1}', TOKEN_2: '${OTHER_2}' } }] });
  assert.deepEqual(Object.keys(loadCustomMcp({ home: h }).servers[0].env), ['_A1', 'TOKEN_2']);
});

// MEDIUM: --custom-file and the plan's redaction, end to end through the CLI.
test('--custom-file --dry-run --json loads that file and redacts env values to "<set>"', async () => {
  const h = home();
  const file = path.join(h, 'team', 'mcp.json');
  writeJson(file, { servers: [{ name: 'zephyr', command: 'zephyr-mcp', args: ['--stdio'], env: { TOKEN: '${ZEPHYR_TOKEN}' } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude', '--custom-file', file], { ZEPHYR_TOKEN: SECRET });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.customMcp, [{ name: 'zephyr', command: 'zephyr-mcp', args: ['--stdio'], env: { TOKEN: '<set>' } }]);
});

// LOW: unknown server keys are already rejected; unknown top-level keys must be too.
test('rejects unknown keys on a server and at the top level', async () => {
  const { loadCustomMcp } = await loader();
  const h1 = home();
  writeJson(defaultFile(h1), { servers: [{ name: 'a', command: 'c', url: 'https://x.invalid' }] });
  assert.throws(() => loadCustomMcp({ home: h1 }), /unknown key url/, 'server key');
  const h2 = home();
  writeJson(defaultFile(h2), { servers: [], mcpServers: { a: { command: 'c' } } });
  assert.throws(() => loadCustomMcp({ home: h2 }), /unknown top-level key mcpServers/i, 'top-level key');
  const h3 = home();
  writeJson(defaultFile(h3), { $schema: 'https://example.invalid/custom.json', servers: [{ name: 'a', command: 'c' }] });
  assert.equal(loadCustomMcp({ home: h3 }).servers.length, 1, '$schema is allowed');
});

// HIGH: --doctor, --remove-tools and --remove-agents are recovery commands; a bad team file must not block them.
test('a malformed custom file does not block --doctor or --remove-tools', async () => {
  const h = home();
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'serena']);
  assert.equal(r0.status, 0, r0.stderr);
  writeRaw(defaultFile(h), '{ "servers": [ { "name": "a", "command": "c" } ');
  // Not `status === 0`: --doctor exits 1 on any error row (e.g. a missing claude CLI), which depends on PATH.
  const doctor = lean(h, ['--doctor', '--no-mcp']);
  assert.match(doctor.stdout, /lean-agents\s+v\d/, doctor.stderr);
  assert.doesNotMatch(doctor.stdout + doctor.stderr, /not valid JSON/);
  const remove = lean(h, ['--remove-tools', 'serena', '--yes', '--no-exec']);
  assert.equal(remove.status, 0, remove.stderr);
  assert.doesNotMatch(remove.stderr, /not valid JSON/);
});

test('a malformed custom file does not block --remove-agents', async () => {
  const h = home();
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude,cursor']);
  assert.equal(r0.status, 0, r0.stderr);
  writeRaw(defaultFile(h), '{ "servers": [ { "name": "a", "command": "c" } ');
  const r = lean(h, ['--remove-agents', 'cursor', '--yes', '--no-exec']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /not valid JSON/);
});

// LOW: jsonc-parser gives `__proto__` a real prototype; it must never pass as a field.
test('rejects __proto__ in env and in a server entry', async () => {
  const { loadCustomMcp } = await loader();
  const h1 = home();
  writeRaw(defaultFile(h1), '{ "servers": [ { "name": "a", "command": "c", "env": { "__proto__": "x" } } ] }');
  assert.throws(() => loadCustomMcp({ home: h1 }), /__proto__/, 'env');
  const h2 = home();
  writeRaw(defaultFile(h2), '{ "servers": [ { "name": "a", "command": "c", "__proto__": { "evil": true } } ] }');
  assert.throws(() => loadCustomMcp({ home: h2 }), /__proto__/, 'server');
});

// LOW: the parse error text comes from jsonc-parser's printParseErrorCode, not a guess from a numeric code.
test('names the jsonc parse error in the malformed JSON message', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  writeRaw(defaultFile(h), '{ "servers": [ { "name": "a" "command": "c" } ] }');
  assert.throws(() => loadCustomMcp({ home: h }), /commaexpected/i, 'missing comma');
});

// LOW: an empty --custom-file is a mistake, not a request for the default file.
test('rejects an empty --custom-file value', async () => {
  const { loadCustomMcp } = await loader();
  assert.throws(() => loadCustomMcp({ home: home(), file: '' }), /empty/);
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'a', command: 'c' }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--custom-file', '']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /empty/);
  // The engine must not resolve '' to the working directory and then read it.
  assert.doesNotMatch(r.stderr, /EISDIR/);
});

// MEDIUM: a flag with no value must reach the friendly error, not a TypeError from .trim() on undefined.
test('--custom-file as the last argument reports the missing path', async () => {
  const h = home();
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--custom-file']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--custom-file needs a path/);
  assert.doesNotMatch(r.stderr, /TypeError|cannot read/i);
});

// LOW: BUILTIN_MCP_NAMES must match the servers in core/mcp.json, the list doctor checks against.
// #923: plus the Playwright servers 2.9.0 retired, whose entries --update and --uninstall still take back.
test('BUILTIN_MCP_NAMES matches the built-in servers in core/mcp.json and the retired Playwright ones', async () => {
  const { BUILTIN_MCP_NAMES } = await loader();
  const core = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8')).servers;
  assert.deepEqual([...BUILTIN_MCP_NAMES].sort(), [...Object.keys(core), 'playwright', 'playwright-extension'].sort());
});

// LOW: --uninstall is a recovery command too; a malformed team file must not block it.
test('a malformed custom file does not block --uninstall', async () => {
  const h = home();
  const r0 = lean(h, ['--yes', '--no-exec', '--agents', 'claude']);
  assert.equal(r0.status, 0, r0.stderr);
  writeRaw(defaultFile(h), '{ "servers": [ { "name": "a", "command": "c" } ');
  const r = lean(h, ['--uninstall', '--yes', '--no-exec']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /not valid JSON/);
});
