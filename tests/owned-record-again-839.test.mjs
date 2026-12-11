// #839: an owned tool's reinstall over its own older copy carries `replaces` (the record it replaces); a stale `replaces`
// must never delete the record of a copy still on disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rtkInstaller } from './helpers/fake-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// A sandbox PATH: a fake package manager (brew, winget on Windows) that creates an rtk stub, a fake `ps` that lists no OpenCode process, this Node.
function sandbox() {
  const home = tmp('lean-839-again-');
  const bin = tmp('lean-839-again-bin-');
  // The installed copy lands here, off PATH: the engine adds it after `brew install`, and an rtk already on PATH would
  // read as the user's.
  const rtkBin = tmp('lean-839-again-rtk-');
  rtkInstaller(bin, rtkBin);
  for (const n of WIN ? ['ps.cmd', 'claude.cmd'] : ['ps', 'claude']) {
    fs.writeFileSync(path.join(bin, n), n.startsWith('ps') ? (WIN ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n')
      : (WIN ? '@echo 2.1.332 (Claude Code)\r\n' : '#!/bin/sh\necho "2.1.332 (Claude Code)"\n'), { mode: 0o755 });
  }
  const sys = WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  // HOME, nvm and npm all inside the sandbox: a real global install must never come from, or land in, the user's prefix.
  const env = { ...process.env, HOME: home, USERPROFILE: home, npm_config_prefix: path.join(home, '.npm-global'), npm_config_cache: path.join(home, '.npm'), PATH: [bin, rtkBin, path.dirname(process.execPath), ...sys].join(path.delimiter), NVM_HOME: '', NVM_DIR: '', OPENCODE: '' };
  const engine = (args) => spawnSync(process.execPath, [LEAN, '--home', home, '--yes', ...args], { encoding: 'utf8', timeout: 180000, env });
  const state = () => JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  const args = ['--agents', 'claude', '--tools', 'rtk', '--no-gh', '--no-bun', '--profile', 'none'];
  return { home, engine, state, args };
}

test('a second run keeps the install rtk record it already has, instead of replacing it with nothing', () => {
  const s = sandbox();
  assert.equal(s.engine(s.args).status, 0);
  const before = s.state().commands.filter((c) => c.tool === 'rtk' && c.desc.startsWith('install rtk'));
  assert.equal(before.length, 1);
  const r = s.engine(s.args);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const after = s.state().commands.filter((c) => c.tool === 'rtk' && c.desc.startsWith('install rtk'));
  assert.deepEqual(after.map((c) => c.desc), [before[0].desc], 'the record of the copy on disk stays');
  assert.equal(after[0].owner, 'lean');
  assert.ok(after[0].undo?.length);
});
