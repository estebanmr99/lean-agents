// #870: a plain re-run with --yes (no --update) keeps the saved network, ponytailMode, adhdAlways and profile;
// a flag on the command line still wins, and a first install still defaults to network on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lean = (home, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], {
  encoding: 'utf8',
  env: { PATH: process.env.PATH, NVM_DIR: process.env.NVM_DIR, HOME: home, USERPROFILE: home },
});
const tempHome = (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rerun-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const options = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).options;
const ok = (r) => assert.equal(r.status, 0, r.stderr + r.stdout);

const OFF = { telemetry: 'off', autoUpdate: 'off', outbound: 'off' };
const ON = { telemetry: 'on', autoUpdate: 'on', outbound: 'on' };
const AGENT = ['--agents', 'opencode-v2'];
const TOOLS = ['--tools', 'ponytail,i-have-adhd'];

test('a plain re-run keeps network off, privacy strict, ponytailMode, adhdAlways and profile; --network on still wins', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS, '--network', 'off', '--ponytail-mode', 'ultra', '--no-adhd-always', '--profile', 'github-copilot'));
  const first = options(home);
  assert.deepEqual(first.network, OFF);
  assert.equal(first.privacy, 'strict');
  assert.equal(first.keepUpdater, false);

  const rerun = lean(home, '--no-exec', '--yes', ...AGENT);
  ok(rerun);
  const kept = options(home);
  assert.deepEqual(kept.network, OFF, 'saved network off became on');
  assert.equal(kept.privacy, 'strict');
  assert.equal(kept.keepUpdater, false);
  assert.equal(kept.ponytailMode, 'ultra');
  assert.equal(kept.adhdAlways, false);
  assert.equal(kept.profile, 'github-copilot');
  // One line, not one per kept key, and the plan's own network line agrees with the saved choice.
  const lines = rerun.stdout.split('\n').filter((l) => l.includes('kept your saved choices'));
  assert.equal(lines.length, 1, rerun.stdout);
  assert.match(lines[0], /profile github-copilot/);
  assert.match(lines[0], /ponytailMode ultra/);
  assert.match(lines[0], /profile github-copilot/);
  assert.match(rerun.stdout, /^\s+network: telemetry off, autoUpdate off, outbound off$/m, 'plan kept the saved network');

  // A flag given on the command line still wins; the other saved choices stay.
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--network', 'on'));
  const flipped = options(home);
  assert.deepEqual(flipped.network, ON);
  assert.equal(flipped.privacy, 'standard');
  assert.equal(flipped.ponytailMode, 'ultra');
  assert.equal(flipped.adhdAlways, false);
  assert.equal(flipped.profile, 'github-copilot');
});

test('--network, --privacy and --ponytail-mode on the re-run change the saved choice', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS, '--network', 'off', '--ponytail-mode', 'ultra'));
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--ponytail-mode', 'lite'));
  assert.deepEqual(options(home).network, OFF, 'no --network flag: the saved network stays off');
  assert.equal(options(home).ponytailMode, 'lite');
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--privacy', 'standard'));
  assert.deepEqual(options(home).network, ON, '--privacy standard changes the saved network');
});

test('a first install with no state.json and --yes still defaults to network on', (t) => {
  const home = tempHome(t);
  const r = lean(home, '--no-exec', '--yes', ...AGENT);
  ok(r);
  const o = options(home);
  assert.deepEqual(o.network, ON);
  assert.equal(o.privacy, 'standard');
  assert.equal(o.keepUpdater, true);
  assert.doesNotMatch(r.stdout, /kept your saved choices/);
});

test('--update still re-applies the saved choices', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--network', 'off'));
  ok(lean(home, '--no-exec', '--yes', '--update'));
  assert.deepEqual(options(home).network, OFF);
  assert.equal(options(home).privacy, 'strict');
});

// The review-checklist lifecycle for one agent: install -> plain re-run -> --update -> --uninstall leaves no state.
test('install -> plain re-run -> --update -> --uninstall leaves no state file', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--network', 'off'));
  ok(lean(home, '--no-exec', '--yes', ...AGENT));
  assert.deepEqual(options(home).network, OFF);
  ok(lean(home, '--no-exec', '--yes', '--update'));
  assert.deepEqual(options(home).network, OFF);
  ok(lean(home, '--no-exec', '--yes', '--uninstall'));
  assert.ok(!fs.existsSync(stateFile(home)), 'state.json left behind');
});
