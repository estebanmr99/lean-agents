// setup-doctor ships by default for every agent, pinned to the release tag like lean-update (#781), and the skill
// text tells v2 agents to run the doctor through the script.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PINS, pinInUse } from '../scripts/lib/pins.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const SKILL = path.join(ROOT, 'skills', 'setup-doctor', 'SKILL.md');
const AGENTS = ['claude', 'opencode-v2', 'vscode-copilot', 'cursor', 'antigravity'];

// No external command runs: a fake npx on PATH answers every step.
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-doctor-781-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx.cmd'), '@echo off\r\nexit /b 0\r\n');
  return { home, bin };
}
const run = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', ...args], {
  encoding: 'utf8', timeout: 180000,
  env: { ...process.env, PATH: [s.bin, process.env.PATH].join(path.delimiter), LEAN_AGENTS_NODE: process.execPath },
});
const lean = (s, args) => run(s, ['--no-exec', ...args]);

test('the setup-doctor pin rides along with every install, like lean-update', () => {
  assert.equal(PINS['setup-doctor']?.kind, 'skill');
  assert.equal(PINS['setup-doctor'].source, 'estebanmr99/lean-agents');
  assert.match(PINS['setup-doctor'].version, /^v\d+\.\d+\.\d+$/);
  assert.equal(pinInUse('setup-doctor', { agents: AGENTS, tools: [] }), true);
});

test('the doctor reports pin drift for setup-doctor and records it on install', () => {
  const s = sandbox();
  try {
    const r = lean(s, ['--agents', 'claude', '--tools', 'caveman']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const stateFile = path.join(s.home, '.config', 'lean-agents', 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.pins['setup-doctor'], PINS['setup-doctor'].version);
    state.pins['setup-doctor'] = 'v0.0.1';
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const doctor = JSON.parse(spawnSync(process.execPath, [LEAN, '--home', s.home, '--doctor', '--no-exec', '--json'], { encoding: 'utf8' }).stdout);
    assert.deepEqual(doctor.behind, [{ tool: 'setup-doctor', installed: 'v0.0.1', pinned: PINS['setup-doctor'].version }]);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('--no-exec plans one setup-doctor skill step per agent at the release tag, and --uninstall undoes it', () => {
  const s = sandbox();
  try {
    const r = run(s, ['--agents', AGENTS.join(',')]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const plain = lean(s, ['--agents', 'claude', '--tools', 'caveman']);
    assert.equal(plain.status, 0, plain.stdout + plain.stderr);
    const steps = r.stdout.split('\n').filter((l) => /setup-doctor skill for /.test(l));
    assert.deepEqual([...new Set(steps.map((l) => l.match(/setup-doctor skill for (\S+)/)[1]))], ['claude-code', 'opencode', 'github-copilot', 'cursor', 'antigravity-cli'], r.stdout);
    // Each step is followed by its command line, pinned at the release tag.
    const lines = r.stdout.split('\n');
    for (const l of steps.filter((x) => x.startsWith('  - '))) {
      const cmd = lines[lines.indexOf(l) + 1];
      assert.ok(cmd.includes(`${PINS['setup-doctor'].source}#${PINS['setup-doctor'].version} --skill setup-doctor`), cmd);
    }
    // Every record shares the one global undo, which --uninstall runs once for all of them.
    const state = JSON.parse(fs.readFileSync(path.join(s.home, '.config', 'lean-agents', 'state.json'), 'utf8'));
    const rec = state.commands.filter((x) => x.tool === 'setup-doctor');
    assert.ok(rec.length > 0);
    for (const c of rec) assert.deepEqual(c.undo[0].slice(3), ['remove', 'setup-doctor', '-g', '-y']);
    const u = lean(s, ['--uninstall', '--dry-run']);
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.match(u.stdout, /undo: setup-doctor skill for claude-code/);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('SKILL.md runs the doctor through the script and no longer points at v1 commands', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  assert.match(text, /npx -y lean-agents@<version> --doctor --json/);
  for (const stale of [/releases\/latest\/download/, / (install\.sh \| bash|install\.sh\") -s -- --doctor\b/, /copilot mcp list/]) assert.doesNotMatch(text, stale);
});
