// #893: 2.8.0 review follow-ups that need their own proof (the test-env and ownership-fixture items live in their files).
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

test('#893: --update --json keeps the "Kept your existing Serena MCP entry" line out of the JSON on stdout', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'review-893-'));
  try {
    // A Serena entry lean did not write, so the Claude adapter keeps it and says so.
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { serena: { type: 'stdio', command: 'uvx', args: ['my-serena'] } } }));
    const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const options = { agents: ['claude'], tools: ['serena'], profile: 'none', privacy: 'standard', lang: 'en' };
    fs.writeFileSync(stateFile, JSON.stringify({ version: '2.7.0', files: [], pins: {}, harnesses: {}, options, commands: [] }));
    const env = hermeticEnv(home, { XDG_CONFIG_HOME: path.join(home, '.config') });
    for (const extra of [[], ['--dry-run']]) {
      const r = spawnSync(process.execPath, [LEAN, '--home', home, '--update', '--no-exec', '--json', '--yes', ...extra], { encoding: 'utf8', env });
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotThrow(() => JSON.parse(r.stdout), `stdout is one JSON object (${extra.join(' ') || 'apply'})`);
      assert.doesNotMatch(r.stdout, /Kept your existing Serena/);
      assert.match(r.stderr, /Kept your existing Serena MCP entry/);
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#893: the Windows hermetic CI step falls back to a Windows-form COMSPEC', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const fallbacks = [...ci.matchAll(/COMSPEC="\$\{COMSPEC:-(.*?)\}"/g)].map((m) => m[1]);
  assert.ok(fallbacks.length > 0, 'the hermetic step sets COMSPEC');
  for (const f of fallbacks) {
    // cmd.exe only starts from a drive-letter path; a cygpath -u value (/c/Windows/...) would not.
    assert.doesNotMatch(f, /\$SYS_U|^\//, f);
    assert.match(f, /\\\\System32\\\\cmd\.exe$/, f);
  }
});
