// #896: OpenCode's default MCP protocol negotiation breaks every reconnect to Serena v2.1.0, so lean writes
// "protocol": "legacy" on the Serena entry, --update moves an unchanged 2.8 entry to it, and --doctor reads the reconnect error.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { protocolRows } from '../scripts/lib/doctor.mjs';
import { opencodeV2Adapter, localServer } from '../scripts/lib/adapters/opencode-v2.mjs';
import { loadCore } from '../scripts/lib/render.mjs';
import { plan, apply } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = loadCore(ROOT);
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const newHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'serena-896-'));
const cfgFile = (h) => path.join(h, '.config', 'opencode', 'opencode.jsonc');
const stateFile = (h) => path.join(h, '.config', 'lean-agents', 'state.json');
const read = (f) => parse(fs.readFileSync(f, 'utf8'), [], { allowTrailingComma: true });
const run = (h, args) => spawnSync(process.execPath, [LEAN, '--home', h, '--yes', '--no-exec', '--lang', 'en', '--profile', 'none', '--terminal', 'none', '--agents', 'opencode-v2', ...args],
  { encoding: 'utf8', env: hermeticEnv(h, { XDG_CONFIG_HOME: path.join(h, '.config'), OPENCODE: '0' }) });

// The 2.8.0 entry: the same launch with no `protocol`, in the file and in the state's recorded edit.
function as28(h) {
  const doc = read(cfgFile(h));
  delete doc.mcp.servers.serena.protocol;
  fs.writeFileSync(cfgFile(h), `${JSON.stringify(doc, null, 2)}\n`);
  const s = JSON.parse(fs.readFileSync(stateFile(h), 'utf8'));
  for (const f of s.files) for (const e of f.applied ?? []) if (e.path?.join('.') === 'mcp.servers.serena') delete e.value.protocol;
  fs.writeFileSync(stateFile(h), JSON.stringify(s, null, 2));
  return doc.mcp.servers.serena;
}

test('#896 a fresh OpenCode install writes the Serena entry with protocol legacy', () => {
  const h = newHome();
  try {
    const r = run(h, ['--tools', 'serena']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const serena = read(cfgFile(h)).mcp.servers.serena;
    assert.equal(serena.type, 'local');
    assert.equal(serena.protocol, 'legacy');
    assert.ok(serena.command.includes('start-mcp-server'));
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});

test('#896 --update moves an unchanged 2.8 Serena entry to protocol legacy and keeps one the user changed', () => {
  for (const changed of [false, true]) {
    const h = newHome();
    try {
      assert.equal(run(h, ['--tools', 'serena']).status, 0);
      const old = as28(h);
      if (changed) {
        const doc = read(cfgFile(h));
        doc.mcp.servers.serena.command = [...old.command, '--my-flag'];
        fs.writeFileSync(cfgFile(h), `${JSON.stringify(doc, null, 2)}\n`);
      }
      const r = run(h, ['--update']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const serena = read(cfgFile(h)).mcp.servers.serena;
      if (changed) {
        assert.equal(serena.protocol, undefined, 'the user\'s entry stays as they left it');
        assert.ok(serena.command.includes('--my-flag'));
      } else assert.equal(serena.protocol, 'legacy', `lean's 2.8 entry gets the protocol\n${r.stdout}`);
    } finally { fs.rmSync(h, { recursive: true, force: true }); }
  }
});

test('#896 --doctor reports a reconnect that failed on protocol negotiation, only while the entry has no protocol', () => {
  const h = newHome();
  try {
    const log = path.join(h, '.local', 'share', 'opencode', 'log', 'opencode.log');
    assert.deepEqual(protocolRows(h, fs, { serena: { type: 'local' } }), [], 'no log, no row');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    // The line as OpenCode 2.4.6 wrote it (issue #896, redacted).
    fs.writeFileSync(log, [
      'level=INFO message="mcp connected" server=serena',
      'level=WARN message="mcp reconnect failed" server=serena error="connection is serving the 2026-07-28 protocol; the initialize handshake is not accepted; the server supports 2026-07-28. Set "protocol" for this server to one of those or to "legacy"."',
      '',
    ].join('\n'));
    const rows = protocolRows(h, fs, { serena: { type: 'local' }, other: { type: 'local' } });
    assert.deepEqual(rows.map((r) => [r.item, r.status]), [['opencode mcp serena reconnect', 'error']]);
    assert.match(rows[0].detail, /add "protocol": "legacy" to mcp\.servers\.serena yourself/, 'no record of lean\'s entry: --update would keep it');
    const entry = { type: 'local', command: ['uvx', 'serena', 'start-mcp-server'] };
    const ours = protocolRows(h, fs, { serena: entry }, [{ path: ['mcp', 'servers', 'serena'], value: { ...entry } }]);
    assert.match(ours[0].detail, /run lean-agents --update/, 'the entry lean wrote: --update fixes it');
    const changed = protocolRows(h, fs, { serena: { ...entry, command: [...entry.command, '--my-flag'] } }, [{ path: ['mcp', 'servers', 'serena'], value: entry }]);
    assert.match(changed[0].detail, /add "protocol": "legacy" to mcp\.servers\.serena yourself/);
    assert.doesNotMatch(changed[0].detail, /run lean-agents --update/);
    assert.deepEqual(protocolRows(h, fs, { serena: { type: 'local', protocol: 'legacy' } }), [], 'fixed entry: an old log line is not reported');
    assert.deepEqual(protocolRows(h, fs, {}), [], 'a server lean does not see in the config is not reported');
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});

// #919 will list the old uvx launches in core's serena `legacy`: an unchanged old entry, written before #896 (no `protocol`)
// or after it, must still count as lean's and move to the new launch with protocol legacy.
test('#896 a core legacy Serena launch matches an old entry with or without protocol', () => {
  const core = structuredClone(CORE);
  const old = localServer(CORE, 'serena', 'opencode').command;
  // #919: core keeps legacy launches without --context; the adapter adds OpenCode's before matching.
  core.mcp.serena.legacy = [CORE.mcp.serena.command];
  core.mcp.serena.command = ['serena-new', 'start-mcp-server'];
  const now = localServer(core, 'serena', 'opencode').command;
  for (const before of [{ type: 'local', command: old }, { type: 'local', command: old, protocol: 'legacy' }]) {
    const h = newHome();
    try {
      fs.mkdirSync(path.dirname(cfgFile(h)), { recursive: true });
      fs.writeFileSync(cfgFile(h), `${JSON.stringify({ mcp: { servers: { serena: before } } }, null, 2)}\n`);
      const { actions } = opencodeV2Adapter({ home: h, core, profile: null, opts: { tools: ['serena'], network: {}, terminals: [], platform: 'darwin', env: {}, shell: 'default' }, rulesPath: path.join(h, 'rules.md') });
      apply(plan(actions, [h], []), path.join(h, 'backup'), h, [h], []);
      assert.deepEqual(read(cfgFile(h)).mcp.servers.serena, { type: 'local', command: now, protocol: 'legacy' }, JSON.stringify(before));
    } finally { fs.rmSync(h, { recursive: true, force: true }); }
  }
});
