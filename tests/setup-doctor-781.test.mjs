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
import { fakeRtkBin } from './helpers/fake-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const SKILL = path.join(ROOT, 'skills', 'setup-doctor', 'SKILL.md');
const AGENTS = ['claude', 'opencode-v2', 'vscode-copilot', 'cursor', 'antigravity'];

// A fake npx first on PATH answers every step and records its argv, one line per call. The log path is written into
// the script: the engine hands children only an allowlisted env, so an exported variable would not reach it.
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-doctor-781-'));
  const bin = path.join(home, 'bin');
  const log = path.join(home, 'npx.log').split(path.sep).join('/');
  fs.mkdirSync(bin);
  // Drop only the -y npx takes; the recorded line then reads like `skills@<pin> add <source> --skill <name> ...`.
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\n[ "\${1:-}" = "-y" ] && shift\nprintf '%s\\n' "$*" >> '${log}'\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx.cmd'), `@echo off\r\necho %*>>"${path.win32.join(home, 'npx.log')}"\r\nexit /b 0\r\n`);
  // rtk is a default tool, so its prereq step always runs; a fake rtk keeps the real run off whatever rtk the host has (#811).
  fs.writeFileSync(path.join(bin, 'rtk'), '#!/bin/sh\n[ "$1" = "--version" ] && echo "rtk 1.3.0"\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'rtk.cmd'), '@if "%~1"=="--version" echo rtk 1.3.0\r\nexit /b 0\r\n');
  // agy and gh are stubbed too: a hermetic runner has neither, and a missing antigravity CLI is a failing (not optional) step (#811).
  fs.writeFileSync(path.join(bin, 'agy'), '#!/bin/sh\necho "agy 1.5.9"\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'agy.cmd'), '@echo agy 1.5.9\r\nexit /b 0\r\n');
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\n[ "$1" = "--version" ] && echo "gh version 2.63.0"\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh.cmd'), '@if "%~1"=="--version" echo gh version 2.63.0\r\nexit /b 0\r\n');
  return { home, bin, log: path.join(home, 'npx.log') };
}
// LEAN_AGENTS_SKILL_SOURCE is deleted, not blanked, so the pin (not the checkout) is planned.
function childEnv(s) {
  // #839: a fake rtk (and brew) first, so a run never installs or uses the host's rtk; the host PATH stays for npx, gh, ...
  const env = { ...process.env, PATH: [fakeRtkBin(), s.bin, process.env.PATH].join(path.delimiter), LEAN_AGENTS_NODE: process.execPath };
  delete env.LEAN_AGENTS_SKILL_SOURCE;
  return env;
}
// --no-exec plans no external command.
const lean = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--no-exec', ...args], {
  encoding: 'utf8', timeout: 180000, env: childEnv(s),
});
// Exec runs only the fake npx: the steps are --tools caveman, so no real installer runs.
const exec = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--tools', 'caveman', ...args], {
  encoding: 'utf8', timeout: 180000, env: childEnv(s),
});
// --uninstall takes no --tools: it reads the saved setup.
const uninstall = (s) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--uninstall'], {
  encoding: 'utf8', timeout: 180000, env: childEnv(s),
});
const npxCalls = (s) => (fs.existsSync(s.log) ? fs.readFileSync(s.log, 'utf8').split('\n').filter(Boolean) : []);
const SKILLS_AGENT = { claude: 'claude-code', 'opencode-v2': 'opencode', 'vscode-copilot': 'github-copilot', cursor: 'cursor', antigravity: 'antigravity-cli' };

test('the setup-doctor pin rides along with every install, like lean-update', () => {
  assert.equal(PINS['setup-doctor']?.kind, 'skill');
  assert.equal(PINS['setup-doctor'].source, 'estebanmr99/lean-agents');
  assert.match(PINS['setup-doctor'].version, /^v\d+\.\d+\.\d+$/);
  assert.equal(pinInUse('setup-doctor', { agents: AGENTS, tools: [] }), true);
});

test('the doctor reports pin drift for setup-doctor and records it on install', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  try {
    const r = exec(s, ['--agents', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const stateFile = path.join(s.home, '.config', 'lean-agents', 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.pins['setup-doctor'], PINS['setup-doctor'].version);
    state.pins['setup-doctor'] = 'v0.0.1';
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const doctor = JSON.parse(spawnSync(process.execPath, [LEAN, '--home', s.home, '--doctor', '--no-exec', '--json'], { encoding: 'utf8', env: childEnv(s) }).stdout);
    assert.deepEqual(doctor.behind, [{ tool: 'setup-doctor', installed: 'v0.0.1', pinned: PINS['setup-doctor'].version }]);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('--no-exec plans one setup-doctor skill step per agent at the release tag', () => {
  const s = sandbox();
  try {
    const r = lean(s, ['--agents', AGENTS.join(',')]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = r.stdout.split('\n');
    const steps = lines.filter((l) => /^  - setup-doctor skill for \S+$/.test(l));
    assert.equal(steps.length, AGENTS.length, `expected one step per agent, got ${steps.length}:\n${r.stdout}`);
    assert.deepEqual(steps.map((l) => l.match(/setup-doctor skill for (\S+)/)[1]), AGENTS.map((a) => SKILLS_AGENT[a]));
    for (const l of steps) {
      const cmd = lines[lines.indexOf(l) + 1];
      assert.ok(cmd.includes(`${PINS['setup-doctor'].source}#${PINS['setup-doctor'].version} --skill setup-doctor`), cmd);
    }
    assert.deepEqual(npxCalls(s), [], '--no-exec ran nothing');
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('the real run installs one setup-doctor entry per agent and --uninstall removes them in one go', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  try {
    const r = exec(s, ['--agents', AGENTS.join(',')]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const stateFile = path.join(s.home, '.config', 'lean-agents', 'state.json');
    const rec = JSON.parse(fs.readFileSync(stateFile, 'utf8')).commands.filter((x) => x.tool === 'setup-doctor');
    assert.equal(rec.length, AGENTS.length, `one record per agent, got ${rec.length}`);
    const added = npxCalls(s).filter((a) => /skills@\S+ add \S+ --skill setup-doctor /i.test(a));
    assert.equal(added.length, AGENTS.length, npxCalls(s).join('\n'));
    // Every add names the pinned release tag, never the checkout or a branch.
    const source = `${PINS['setup-doctor'].source}#${PINS['setup-doctor'].version}`;
    for (const c of added) assert.ok(c.includes(`add ${source} `), c);
    for (const a of AGENTS.map((x) => SKILLS_AGENT[x])) assert.ok(added.some((c) => c.includes(`--skill setup-doctor -a ${a} -g -y`)), a);

    const u = uninstall(s);
    assert.equal(u.status, 0, u.stdout + u.stderr);
    // #832: every agent goes, so one agent-less remove runs once for all of them (it also drops the shared folder).
    const removed = npxCalls(s).filter((a) => /skills@\S+ remove setup-doctor -g -y/i.test(a));
    assert.equal(removed.length, 1, `one agent-less remove: ${npxCalls(s).join('\n')}`);
    assert.ok(!npxCalls(s).some((a) => /skills@\S+ remove setup-doctor -a \S+/i.test(a)), 'a per-agent remove leaves the shared skills folder behind');
    // --uninstall drops the whole record once nothing is left to undo.
    assert.ok(!fs.existsSync(stateFile) || !fs.readFileSync(stateFile, 'utf8').includes('setup-doctor'), 'state.json still lists setup-doctor');
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('SKILL.md runs the doctor through the script and no longer points at v1 commands', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  assert.ok(text.includes('npx -y lean-agents@<version> --doctor --json'), 'the doctor command pins the tag and asks for JSON');
  assert.ok(!text.includes('releases/latest/download'), 'no v1 latest-release bootstrap');
  assert.ok(!text.includes('copilot mcp list'), 'no removed agent list command');
});

test('--doctor lists a setup-doctor row: ok when the skill is installed, a note with the fix when it is not', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  const doctor = (home) => JSON.parse(spawnSync(process.execPath, [LEAN, '--home', home, '--doctor', '--no-exec', '--json'], { encoding: 'utf8', env: childEnv(s) }).stdout);
  try {
    const r = exec(s, ['--agents', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const row = doctor(s.home).rows.find((x) => x.item === 'setup-doctor');
    assert.equal(row?.status, 'ok', JSON.stringify(row) ?? 'no setup-doctor row');
    const missing = JSON.parse(fs.readFileSync(path.join(s.home, '.config', 'lean-agents', 'state.json'), 'utf8'));
    missing.commands = missing.commands.filter((c) => c.tool !== 'setup-doctor');
    fs.writeFileSync(path.join(s.home, '.config', 'lean-agents', 'state.json'), JSON.stringify(missing));
    const note = doctor(s.home).rows.find((x) => x.item === 'setup-doctor');
    assert.equal(note?.status, 'note');
    assert.match(note?.detail ?? '', /skill missing; run lean-agents --update/);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});
