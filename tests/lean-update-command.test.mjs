// /lean-update: the skill installed for every agent, and an OpenCode user command (#572) installed with the mark, undone, never over a user file, shown by --doctor.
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
const lean = (home, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], {
  encoding: 'utf8',
  env: hermeticEnv(home),
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-update-cmd-'));
const file = (home) => path.join(home, '.config', 'opencode', 'commands', 'lean-update.md');
const doctorRow = (home, agent) => JSON.parse(lean(home, '--doctor', '--json').stdout).rows.find((x) => x.item === `lean-update command (${agent})`);

test('opencode-v2: install writes the marked command file, --uninstall removes it, doctor reports it', () => {
  const home = tmp();
  try {
    const r = lean(home, '--no-exec', '--yes', '--agents', 'opencode-v2');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const text = fs.readFileSync(file(home), 'utf8');
    assert.match(text, /^---\ndescription: Update lean-agents and the tools it manages\n---\n/);
    assert.match(text, /managed by lean-agents/);
    assert.match(text, /`lean-update` skill/);
    assert.match(text, /\$ARGUMENTS/);
    assert.equal(doctorRow(home, 'opencode-v2')?.detail, 'skill missing; run lean-agents --update', '--no-exec ran no skill install');

    const u = lean(home, '--uninstall', '--no-exec', '--yes');
    assert.equal(u.status, 0, u.stderr + u.stdout);
    assert.ok(!fs.existsSync(file(home)), 'command file left behind');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a user lean-update.md without the mark is kept and doctor says missing', () => {
  const home = tmp();
  try {
    fs.mkdirSync(path.dirname(file(home)), { recursive: true });
    fs.writeFileSync(file(home), 'my own command\n');
    const r = lean(home, '--no-exec', '--yes', '--agents', 'opencode-v2');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(fs.readFileSync(file(home), 'utf8'), 'my own command\n');
    assert.match(doctorRow(home, 'opencode-v2')?.detail ?? '', /missing/);
    lean(home, '--uninstall', '--no-exec', '--yes');
    assert.equal(fs.readFileSync(file(home), 'utf8'), 'my own command\n');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('the plan installs the pinned skill once per Skills CLI agent, optional, with a per-agent undo', async () => {
  const { leanUpdateCommands } = await import('../scripts/lib/lean-update.mjs');
  const cmds = leanUpdateCommands(['claude', 'opencode-v2', 'vscode-copilot', 'antigravity', 'claude']);
  assert.deepEqual(cmds.map((c) => c.run[0][c.run[0].indexOf('-a') + 1]), ['claude-code', 'opencode', 'github-copilot', 'antigravity-cli']);
  for (const c of cmds) {
    assert.equal(c.optional, true);
    assert.equal(c.filesOnly, true);
    assert.match(c.run[0][4], /^estebanmr99\/lean-agents#v\d+\.\d+\.\d+$/);
    assert.deepEqual(c.undo[0].slice(3), ['remove', 'lean-update', '-a', c.run[0][c.run[0].indexOf('-a') + 1], '-g', '-y']);
  }
});

test('doctor: /lean-update is ok once the skill install succeeded, and on OpenCode only with the marked command file', async () => {
  const { doctor } = await import('../scripts/lib/doctor.mjs');
  const { leanUpdateCommands } = await import('../scripts/lib/lean-update.mjs');
  const { LEAN_UPDATE_COMMAND } = await import('../scripts/lib/adapters/opencode-v2.mjs');
  const { preset } = await import('../scripts/lib/network.mjs');
  const rowFor = (agent, ok, commandFile) => {
    const home = tmp();
    if (commandFile) { fs.mkdirSync(path.dirname(file(home)), { recursive: true }); fs.writeFileSync(file(home), LEAN_UPDATE_COMMAND); }
    const cmd = leanUpdateCommands([agent])[0];
    const state = { version: '0', commands: [{ ...cmd, ok }], files: [], options: { agents: [agent], tools: [], privacy: 'standard', network: preset('on') } };
    let out = '';
    const write = process.stdout.write;
    process.stdout.write = (s) => { out += s; return true; };
    try { doctor({ home, state, exec: false, json: true, env: { HOME: home }, platform: 'linux' }); } finally { process.stdout.write = write; fs.rmSync(home, { recursive: true, force: true }); }
    return JSON.parse(out).rows.find((x) => x.item === `lean-update command (${agent})`).detail;
  };
  assert.equal(rowFor('claude', true), '/lean-update (skill)');
  assert.match(rowFor('claude', false), /^skill missing/);
  assert.equal(rowFor('opencode-v2', true, true), '/lean-update (command file)');
  assert.match(rowFor('opencode-v2', true, false), /^command file missing/);
  assert.match(rowFor('opencode-v2', false, true), /^skill missing/);
});

test('--uninstall runs a global undo shared by several agents only once', () => {
  const home = tmp();
  try {
    const dir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(dir, { recursive: true });
    const log = path.join(home, 'undo.log');
    const argv = [process.execPath, '-e', `require('fs').appendFileSync(${JSON.stringify(log)}, 'x')`];
    const commands = ['claude-code', 'opencode'].map((a) => ({ desc: `lean-update skill for ${a}`, ok: true, tool: 'lean-update', undo: [argv] }));
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ version: '0', files: [], commands, options: { agents: [], tools: [] } }));
    const u = lean(home, '--uninstall', '--yes');
    assert.equal(u.status, 0, u.stderr + u.stdout);
    assert.equal(fs.readFileSync(log, 'utf8'), 'x');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
