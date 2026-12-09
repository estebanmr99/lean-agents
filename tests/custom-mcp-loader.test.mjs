// Custom MCP loader: default path, --mcp-file, validation and secret redaction (#730). Temp HOME, no real binaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const SECRET = 'super-secret-token-value-1234567890';

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'custom-mcp-'));
const defaultFile = (h) => path.join(h, '.config', 'lean-agents', 'custom-mcp.json');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function writeRaw(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function lean(h, args, extra = {}) {
  // Full env minus the real HOME, like tests/adhd.test.mjs: the engine still needs PATH and NVM_DIR.
  const env = { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config'), ...extra };
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
}

const loader = () => import('../scripts/lib/custom-mcp.mjs');

test('normalizes { name, command, args, env } and fills defaults', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  writeJson(defaultFile(h), { servers: [
    { name: 'm365', command: 'm365', args: ['mcp'] },
    { name: 'confluence', command: 'relay', env: { CONFLUENCE_TOKEN: '${CONFLUENCE_TOKEN}' } },
  ] });
  assert.deepEqual(loadCustomMcp({ home: h }), [
    { name: 'm365', command: 'm365', args: ['mcp'], env: {} },
    { name: 'confluence', command: 'relay', args: [], env: { CONFLUENCE_TOKEN: '${CONFLUENCE_TOKEN}' } },
  ]);
});

test('a missing default file is a no-op', async () => {
  const { loadCustomMcp } = await loader();
  assert.deepEqual(loadCustomMcp({ home: home() }), []);
});

test('--mcp-file reads another file', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  const file = path.join(h, 'team', 'mcp.json');
  writeJson(file, { servers: [{ name: 'zephyr', command: 'zephyr-mcp' }] });
  assert.deepEqual(loadCustomMcp({ home: h, file }).map((s) => s.name), ['zephyr']);
});

test('a missing explicit --mcp-file is an error that names the path', async () => {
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
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { API_TOKEN: '${API_TOKEN}' } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude'], { API_TOKEN: SECRET });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  assert.match(r.stdout + r.stderr, /team/);
});

test('--dry-run --json reports the loaded custom servers with env values redacted', async () => {
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { API_TOKEN: '${API_TOKEN}' } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude'], { API_TOKEN: SECRET });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  assert.match(r.stdout, /"customMcp"/);
  assert.match(r.stdout, /team/);
});

test('the CLI errors on a missing explicit --mcp-file and writes nothing', async () => {
  const h = home();
  const file = path.join(h, 'nope.json');
  const r = lean(h, ['--yes', '--no-exec', '--agents', 'claude', '--mcp-file', file]);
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
    writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'c', env: { [key]: '${x}' } }] });
    assert.throws(() => loadCustomMcp({ home: h }), /env key/, JSON.stringify(key));
  }
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'c', env: { _A1: '${_A1}', TOKEN_2: '*=TOKEN_2' } }] });
  assert.deepEqual(Object.keys(loadCustomMcp({ home: h })[0].env), ['_A1', 'TOKEN_2']);
});

// MEDIUM: --mcp-file and the plan's redaction, end to end through the CLI.
test('--mcp-file --dry-run --json loads that file and redacts env values to "<set>"', async () => {
  const h = home();
  const file = path.join(h, 'team', 'mcp.json');
  writeJson(file, { servers: [{ name: 'zephyr', command: 'zephyr-mcp', args: ['--stdio'], env: { ZEPHYR_TOKEN: '${ZEPHYR_TOKEN}' } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude', '--mcp-file', file], { ZEPHYR_TOKEN: SECRET });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.customMcp, [{ name: 'zephyr', command: 'zephyr-mcp', args: ['--stdio'], env: { ZEPHYR_TOKEN: '<set>' } }]);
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
  writeJson(defaultFile(h3), { $schema: 'https://example.invalid/custom-mcp.json', servers: [{ name: 'a', command: 'c' }] });
  assert.equal(loadCustomMcp({ home: h3 }).length, 1, '$schema is allowed');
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

// LOW: an empty --mcp-file is a mistake, not a request for the default file.
test('rejects an empty --mcp-file value', async () => {
  const { loadCustomMcp } = await loader();
  assert.throws(() => loadCustomMcp({ home: home(), file: '' }), /empty/);
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'a', command: 'c' }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--mcp-file', '']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /empty/);
  // The engine must not resolve '' to the working directory and then read it.
  assert.doesNotMatch(r.stderr, /EISDIR/);
});

// MEDIUM: a flag with no value must reach the friendly error, not a TypeError from .trim() on undefined.
test('--mcp-file as the last argument reports the missing path', async () => {
  const h = home();
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', '--mcp-file']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--mcp-file needs a path/);
  assert.doesNotMatch(r.stderr, /TypeError|cannot read/i);
});

// LOW: BUILTIN_MCP_NAMES must match the servers in core/mcp.json, the list doctor checks against.
test('BUILTIN_MCP_NAMES matches the built-in servers in core/mcp.json', async () => {
  const { BUILTIN_MCP_NAMES } = await loader();
  const core = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8')).servers;
  assert.deepEqual([...BUILTIN_MCP_NAMES].sort(), Object.keys(core).sort());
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
