// --remove-tools (#573): undo one tool's records only; temp HOME, no real tool runs.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });

const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: env(home) });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const writeState = (home, state) => fs.writeFileSync(stateFile(home), JSON.stringify(state, null, 2));
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

const meterFile = (home) => path.join(home, '.config', 'opencode', 'plugins', 'lean-copilot-usage', 'tui.js');

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rm-'));
  const r = run(home, ['--no-exec', '--yes', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode,copilot-usage,caveman', '--network', 'on']);
  assert.equal(r.status, 0, r.stderr);
  const s = readState(home);
  s.commands.push({ tool: 'copilot-usage', desc: 'copilot-usage helper', run: [], undo: [[process.execPath, '-e', '0', '--', '--global', '--uninstall']], ok: true });
  s.commands.push({ tool: 'caveman', desc: 'caveman', run: [], undo: [[process.execPath, '-e', '0', '--', 'keep-me']], ok: true });
  writeState(home, s);
  return home;
}

test('--remove-tools copilot-usage: plan shows its undo, apply reverts it, other records stay', () => {
  const home = setup();
  const before = readState(home);
  assert.ok(fs.existsSync(meterFile(home)));
  const dry = run(home, ['--remove-tools', 'copilot-usage', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /--global --uninstall/);
  assert.doesNotMatch(dry.stdout, /keep-me/);
  assert.deepEqual(readState(home), before, 'dry run changes nothing');
  assert.ok(fs.existsSync(meterFile(home)));

  const r = run(home, ['--remove-tools', 'copilot-usage', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!fs.existsSync(meterFile(home)), 'plugin file reverted');
  const after = readState(home);
  assert.ok(!after.options.tools.includes('copilot-usage'));
  assert.deepEqual(after.options.tools, before.options.tools.filter((t) => t !== 'copilot-usage'));
  assert.deepEqual(after.files, before.files.filter((f) => f.tool !== 'copilot-usage'));
  assert.deepEqual(after.commands, before.commands.filter((c) => c.tool !== 'copilot-usage'));

  const upd = run(home, ['--update', '--no-exec', '--yes', '--dry-run']);
  assert.equal(upd.status, 0, upd.stderr);
  assert.doesNotMatch(upd.stdout, /copilot-usage/i);

  // round trip: add back, then uninstall undoes the rest
  assert.equal(run(home, ['--add-tools', 'copilot-usage', '--no-exec', '--yes']).status, 0);
  assert.ok(fs.existsSync(meterFile(home)));
  assert.ok(readState(home).options.tools.includes('copilot-usage'));
  const u = run(home, ['--uninstall', '--yes']);
  assert.equal(u.status, 0, u.stderr + u.stdout);
  assert.ok(!fs.existsSync(meterFile(home)));
  assert.ok(!fs.existsSync(stateFile(home)), 'uninstall archived the state');
});

test('--remove-tools rtk: a copy the user installed stays, dropped from the saved tools (#839)', () => {
  const home = setup();
  const before = readState(home);
  const r = run(home, ['--remove-tools', 'rtk', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stderr, /core tool/);
  const after = readState(home);
  assert.ok(!after.options.tools.includes('rtk'), 'dropped from the saved tools');
  // This machine has an rtk that lean-agents did not install: its record stays exactly as saved.
  assert.deepEqual(before.commands.filter((c) => c.tool === 'rtk'), after.commands.filter((c) => c.tool === 'rtk'));
  assert.deepEqual(before.files.filter((f) => f.tool === 'rtk'), after.files.filter((f) => f.tool === 'rtk'));
});

test('--remove-tools nope: unknown tool lists valid names, exit 2', () => {
  const home = setup();
  const r = run(home, ['--remove-tools', 'nope', '--yes']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown tools: nope \(available: .*serena/);
});

test('--remove-tools: a saved tool with no record warns and stays saved', () => {
  const home = setup();
  const s = readState(home);
  s.files = s.files.filter((f) => f.tool !== 'caveman');
  s.commands = s.commands.filter((c) => c.tool !== 'caveman');
  writeState(home, s);

  const r = run(home, ['--remove-tools', 'caveman', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /caveman: no per-tool record; any files stay until --uninstall/);
  assert.doesNotMatch(r.stdout, /Removed: caveman/);
  assert.ok(readState(home).options.tools.includes('caveman'), 'caveman stays saved');
});

test('--remove-tools copilot-usage: a file left because the user edited it keeps its record', () => {
  const home = setup();
  const edited = '// user custom edit\n';
  fs.writeFileSync(meterFile(home), edited);

  const r = run(home, ['--remove-tools', 'copilot-usage', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(fs.readFileSync(meterFile(home), 'utf8'), edited, 'the edit survives byte for byte');
  assert.ok(readState(home).files.some((f) => f.path === meterFile(home)), 'the record stays for --uninstall');
});

test('--remove-tools: a failed undo command stays recorded and fails the run', () => {
  const home = setup();
  const s = readState(home);
  s.commands.push({ tool: 'caveman', desc: 'failing caveman undo', run: [], undo: [[process.execPath, '-e', 'process.exit(1)']], ok: true });
  writeState(home, s);

  const dry = run(home, ['--remove-tools', 'caveman', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /undo: failing caveman undo/);
  assert.doesNotMatch(dry.stdout, /Apply these changes\?/);

  const r = run(home, ['--remove-tools', 'caveman', '--yes']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /Not finished: 1 undo command\(s\) failed/);
  const after = readState(home);
  assert.ok(after.commands.some((c) => c.desc === 'failing caveman undo'), 'failed undo stays recorded');
  assert.ok(after.options.tools.includes('caveman'), 'tool stays saved');
});
