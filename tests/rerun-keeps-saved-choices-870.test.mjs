// #870: a plain re-run with --yes (no --update) chooses agents and tools again exactly like a first run, keeps the
// saved network, ponytailMode, adhdAlways and profile; a flag on the command line still wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Spread the real environment (Windows needs SystemRoot and COMSPEC), then point every home at the temp dir.
const lean = (home, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], {
  encoding: 'utf8',
  env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') },
});
// --json --dry-run prints the choices the run would use, so a test sees agents and tools without writing them.
const planned = (home, ...args) => {
  const r = lean(home, '--no-exec', '--yes', '--json', '--dry-run', ...args);
  ok(r);
  return JSON.parse(r.stdout);
};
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

test('a plain re-run without --agents detects agents like a run with no state', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS, '--network', 'off'));
  assert.deepEqual(options(home).agents, ['opencode-v2']);
  const rerun = planned(home);
  // A fresh temp HOME has no state: whatever it detects is what the plain re-run must detect too.
  const fresh = planned(tempHome(t));
  assert.deepEqual(rerun.agents, fresh.agents, 'a plain re-run must not reuse the saved agents');
  assert.deepEqual(rerun.tools, fresh.tools, 'a plain re-run must not reuse the saved tools');
});

test('a plain re-run keeps network off, privacy strict, ponytailMode, adhdAlways and profile; --network on still wins', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS, '--network', 'off', '--ponytail-mode', 'ultra', '--no-adhd-always', '--profile', 'github-copilot'));
  const first = options(home);
  assert.deepEqual(first.network, OFF);
  assert.equal(first.privacy, 'strict');
  assert.equal(first.keepUpdater, false);

  // The tools line is here on purpose: a dry run has no saved tools, so a plain re-run plans only the core ones.
  const rerun = lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS);
  ok(rerun);
  const kept = options(home);
  assert.deepEqual(kept.network, OFF, 'saved network off became on');
  assert.equal(kept.privacy, 'strict');
  assert.equal(kept.keepUpdater, false);
  assert.equal(kept.ponytailMode, 'ultra');
  assert.equal(kept.adhdAlways, false);
  assert.equal(kept.profile, 'github-copilot');
  // One line, not one per kept key, and it names the kept profile.
  const lines = rerun.stdout.split('\n').filter((l) => l.includes('kept your saved choices'));
  assert.equal(lines.length, 1, rerun.stdout);
  assert.match(lines[0], /profile github-copilot/);

  // A flag given on the command line still wins; the other saved choices stay.
  ok(lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS, '--network', 'on'));
  const flipped = options(home);
  assert.deepEqual(flipped.network, ON);
  assert.equal(flipped.privacy, 'standard');
  assert.equal(flipped.ponytailMode, 'ultra');
  assert.equal(flipped.adhdAlways, false);
  assert.equal(flipped.profile, 'github-copilot');
});

test('a plain re-run with no --agents keeps network off and prints it', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--network', 'off', '--ponytail-mode', 'ultra'));
  // No --agents: agents are detected again, the tools line keeps ponytail so ponytailMode is kept.
  const r = lean(home, '--no-exec', '--yes', ...TOOLS);
  ok(r);
  const o = options(home);
  assert.deepEqual(o.network, OFF, 'saved network off became on');
  assert.equal(o.privacy, 'strict');
  assert.equal(o.keepUpdater, false);
  assert.equal(o.ponytailMode, 'ultra');
  const lines = r.stdout.split('\n').filter((l) => l.includes('kept your saved choices'));
  assert.equal(lines.length, 1, r.stdout);
  assert.match(lines[0], /network off/);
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

test('--update keeps the saved adhdAlways false and ponytailMode ultra', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, ...TOOLS, '--no-adhd-always', '--ponytail-mode', 'ultra'));
  ok(lean(home, '--no-exec', '--yes', '--update'));
  assert.equal(options(home).adhdAlways, false);
  assert.equal(options(home).ponytailMode, 'ultra');
});

test('a plain re-run over a 2.6 state with only privacy strict keeps network off', (t) => {
  const home = tempHome(t);
  ok(lean(home, '--no-exec', '--yes', ...AGENT, '--network', 'off'));
  // 2.6 saved only `privacy`, no `network`.
  const state = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  delete state.options.network;
  fs.writeFileSync(stateFile(home), JSON.stringify(state));
  const r = lean(home, '--no-exec', '--yes', ...AGENT);
  ok(r);
  assert.deepEqual(options(home).network, OFF);
  assert.match(r.stdout, /kept your saved choices: [^;]*network off/);
  // Every category from a flag: nothing was kept, so no network in the kept line.
  const flags = lean(home, '--no-exec', '--yes', ...AGENT, '--telemetry', 'on', '--auto-update', 'on', '--outbound', 'on');
  ok(flags);
  assert.deepEqual(options(home).network, ON);
  assert.doesNotMatch(flags.stdout, /kept your saved choices: [^;]*network/);
});
