// A failed lean-update skill install is optional: the run still succeeds, and state.json keeps the old pin so
// --doctor lists it as behind and the next --update retries it. A stub npx is the only command on PATH; no network.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const LEAN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'lean.mjs');

function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-update-pin-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  // Fails only the lean-update skill install while bin/fail exists.
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\ncase "$*" in *lean-update*) [ -e "${0%/*}/fail" ] && exit 3 ;; esac\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx.cmd'), '@echo off\r\nset "a=%*"\r\nif not "%a:lean-update=%"=="%a%" if exist "%~dp0fail" exit /b 3\r\nexit /b 0\r\n');
  return { home, bin };
}
// No core tools, Bun or gh, and a PATH with only the stub and Node: nothing real is installed.
// The timeout only catches a hang: a run takes ~2 s alone but passed 60 s under the parallel suite on Windows.
const lean = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--agents', 'claude', '--tools', 'caveman', '--no-core', '--no-bun', '--no-gh', ...args], {
  encoding: 'utf8', timeout: 180000,
  env: hermeticEnv(tempRoot(), { PATH: s.bin, LEAN_AGENTS_NODE: process.execPath }),
});
const pins = (s) => JSON.parse(fs.readFileSync(path.join(s.home, '.config', 'lean-agents', 'state.json'), 'utf8')).pins;

test('a failed lean-update install keeps the old pin, and the next --update records the new one', () => {
  const s = sandbox();
  try {
    fs.writeFileSync(path.join(s.bin, 'fail'), '');
    const r = lean(s, []);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /lean-update skill failed to install; it is retried on the next --update/);
    assert.equal(pins(s)['lean-update'], 'unknown');
    assert.equal(pins(s).caveman, PINS.caveman.version, 'other pins are recorded');

    fs.rmSync(path.join(s.bin, 'fail'));
    const u = lean(s, ['--update']);
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.equal(pins(s)['lean-update'], PINS['lean-update'].version);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});
