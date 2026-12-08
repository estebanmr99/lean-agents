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
