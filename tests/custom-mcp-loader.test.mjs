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

function lean(h, args) {
  const env = { PATH: path.dirname(process.execPath), HOME: h };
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
  assert.deepEqual(loadCustomMcp({ home: h }), [
    { name: 'm365', command: 'm365', args: ['mcp'], env: {} },
    { name: 'confluence', command: 'relay', args: [], env: { TOKEN: '${CONFLUENCE_TOKEN}' } },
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
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { API_TOKEN: SECRET } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  assert.match(r.stdout + r.stderr, /team/);
});

test('--dry-run --json reports the loaded custom servers with env values redacted', async () => {
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp', env: { API_TOKEN: SECRET } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude']);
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
    writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'c', env: { [key]: 'x' } }] });
    assert.throws(() => loadCustomMcp({ home: h }), /env key/, JSON.stringify(key));
  }
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'c', env: { _A1: 'x', TOKEN_2: 'y' } }] });
  assert.deepEqual(Object.keys(loadCustomMcp({ home: h })[0].env), ['_A1', 'TOKEN_2']);
});

// MEDIUM: --mcp-file and the plan's redaction, end to end through the CLI.
test('--mcp-file --dry-run --json loads that file and redacts env values to "<set>"', async () => {
  const h = home();
  const file = path.join(h, 'team', 'mcp.json');
  writeJson(file, { servers: [{ name: 'zephyr', command: 'zephyr-mcp', args: ['--stdio'], env: { ZEPHYR_TOKEN: SECRET } }] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', '--agents', 'claude', '--mcp-file', file]);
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
