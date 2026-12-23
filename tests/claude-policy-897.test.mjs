// #897: Claude Code refuses `claude mcp add` with "not allowed by enterprise policy" under its organization's managed
// settings. The run records the step as blocked by policy, not failed, skips the later Claude MCP adds, and --doctor says to
// ask the admin instead of `--update`. Temp HOME, stub binaries only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { doctor, POLICY_NOTE } from '../scripts/lib/doctor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const posix = process.platform !== 'win32';

// `claude mcp add` / `add-json` print Claude Code 2.1.345's refusal (issue #897) and exit 1; `mcp get` finds nothing.
// Every other stub succeeds. Each call is logged to $HOME/<name>.log.
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-897-'));
  const bin = path.join(home, '.stub-bin');
  fs.mkdirSync(bin, { recursive: true });
  const sh = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$HOME/${name}.log"\n${body}\n`, { mode: 0o755 });
  sh('claude', [
    'if [ "$1" = mcp ] && [ "$2" = get ]; then exit 1; fi',
    'if [ "$1" = mcp ] && { [ "$2" = add ] || [ "$2" = add-json ]; }; then',
    '  name="$5"; echo "Cannot add MCP server \\"$name\\": not allowed by enterprise policy" >&2; exit 1',
    'fi',
    'if [ "$1" = --version ]; then echo "2.1.345 (Claude Code)"; fi',
    'exit 0',
  ].join('\n'));
  for (const name of ['npx', 'npm', 'uv', 'uvx', 'git', 'rtk']) sh(name, 'exit 0');
  // A team server, so a second `claude mcp` add (add-json) follows the Serena one.
  const custom = path.join(home, '.config', 'lean-agents', 'custom.json');
  fs.mkdirSync(path.dirname(custom), { recursive: true });
  fs.writeFileSync(custom, JSON.stringify({ servers: [{ name: 'confluence', command: 'node', args: ['relay.mjs'] }] }));
  return { home, bin };
}
const lean = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--lang', 'en', '--profile', 'none', '--terminal', 'none', '--no-gh', '--no-bun', ...args],
  { encoding: 'utf8', timeout: 120000, env: hermeticEnv(s.home, { PATH: s.bin, XDG_CONFIG_HOME: path.join(s.home, '.config'), OPENCODE: '0', LEAN_AGENTS_APP_VERSIONS: '{}' }) });
const state = (s) => JSON.parse(fs.readFileSync(path.join(s.home, '.config', 'lean-agents', 'state.json'), 'utf8'));
const calls = (s, name) => (fs.existsSync(path.join(s.home, `${name}.log`)) ? fs.readFileSync(path.join(s.home, `${name}.log`), 'utf8').split('\n').filter(Boolean) : []);

test('#897 a Claude Code MCP add refused by policy is blocked, not failed, and the later adds are skipped', { skip: !posix }, () => {
  // Quiet runs read the step log; --verbose runs inherit the terminal and capture these steps' output to read the refusal.
  for (const extra of [[], ['--verbose']]) {
    const s = sandbox();
    try {
      const r = lean(s, ['--agents', 'claude', '--no-core', '--tools', 'serena', ...extra]);
      const out = r.stdout + r.stderr;
      assert.equal(r.status, 0, `a policy refusal does not fail the run\n${out}`);
      assert.match(out, /blocked by your organization's Claude Code policy/);
      assert.doesNotMatch(out, /step\(s\) failed/, out);
      assert.match(out, /2 step\(s\) blocked by your organization's Claude Code policy/, out);
      // Claude Code is asked once; the team server's add-json is not tried after the refusal.
      const adds = calls(s, 'claude').filter((l) => /^mcp (add|add-json) /.test(l));
      assert.equal(adds.length, 1, `one refused add, then no more\n${adds.join('\n')}`);
      const recs = state(s).commands.filter((c) => /MCP/.test(c.desc));
      for (const desc of ['serena MCP server (user scope)', 'custom MCP confluence (user scope)']) {
        const rec = recs.find((c) => c.desc === desc);
        assert.ok(rec, `${desc} is recorded`);
        assert.equal(rec.ok, false);
        assert.equal(rec.blocked, 'policy', desc);
      }
      // Nothing is written around the policy: ~/.claude.json gets no mcpServers entry from lean.
      const cj = path.join(s.home, '.claude.json');
      const servers = fs.existsSync(cj) ? JSON.parse(fs.readFileSync(cj, 'utf8')).mcpServers ?? {} : {};
      assert.deepEqual(Object.keys(servers), []);
    } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
  }
});

test('#897 --doctor shows a policy note for the blocked steps, never "failed at install time" or --update', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-897-doctor-'));
  try {
    const st = {
      version: '2.9.0', files: [], pins: {}, harnesses: {},
      options: { agents: ['claude'], tools: ['serena'], privacy: 'standard', lang: 'en', profile: 'none', network: { telemetry: 'on', autoUpdate: 'on', outbound: 'on' } },
      commands: [
        { desc: 'serena MCP server (user scope)', ok: false, blocked: 'policy', tool: 'serena', undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'serena']] },
        { desc: 'custom MCP confluence (user scope)', ok: false, blocked: 'policy', customMcp: 'confluence', undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'confluence']] },
        { desc: 'RTK hook for Claude Code', ok: false, tool: 'rtk', undo: [] },
      ],
    };
    st.files.push({ path: path.join(home, '.claude', 'settings.json'), kind: 'json', applied: [], customMcp: [{ name: 'confluence' }] });
    const rows = [];
    doctor({ home, state: st, exec: true, collect: rows, noMcp: true, run: () => ({ ok: false, out: '' }) });
    const row = (item) => rows.find((r) => r.item === item);
    for (const item of ['serena MCP server (user scope)', 'claude mcp confluence']) {
      assert.equal(row(item)?.status, 'note', `${item}\n${JSON.stringify(rows.filter((r) => /mcp|MCP/.test(r.item)))}`);
      assert.equal(row(item).detail, POLICY_NOTE);
      assert.doesNotMatch(row(item).detail, /run lean-agents --update/);
    }
    // A plain failure is still an error.
    assert.equal(row('RTK hook for Claude Code')?.status, 'error');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
