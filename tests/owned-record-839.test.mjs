// #839 fix 2: state.json owns rtk through the record the engine itself writes (tool, owner, undo, no binary path), and
// --uninstall/--update act only on that record. Every case here goes through the engine: install -> state.json -> doctor /
// update / uninstall. rtk is a fake brew-backed stub on PATH; nothing real is installed.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { ownsTool } from '../scripts/lib/owned-tools.mjs';
import { rtkInstaller } from './helpers/fake-tools.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const SYSTEM = WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
// A fake npm (and npx) in the sandbox: nothing a test runs may reach the user's real one.
const fakeNpm = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of WIN ? ['npm.cmd', 'npx.cmd'] : ['npm', 'npx']) fs.writeFileSync(path.join(dir, n), WIN ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
};

// The sandbox PATH: the fake package manager, the manager's target folder (empty at first), this Node, the system tools
// and `$HOME/.npm-global/bin`. A fake npm and npx sit in the sandbox, so a step that skipped its plan never runs the user's
// real one. Nothing else inherited: a real rtk, and on this machine a Node folder that answers for context-mode.
// An engine child resolves a bare `rtk` with the PATH it started with, not the plan's, so the target folder is there from the
// start: anything the manager writes is what `rtk init` runs.
const sandboxPath = (pm, rtkBin) => [pm, rtkBin].join(path.delimiter);

// A sandbox PATH: a fake Homebrew whose rtk lands in the sandbox's own folder (written on `brew install rtk`). No rtk is
// visible until brew "installs" one, and that copy (the first on PATH) answers every later step.
function sandbox({ rtkVersion = PINS.rtk.version } = {}) {
  const home = tmp('lean-fix2-');
  const brew = tmp('lean-fix2-brew-');
  // Empty until the plan's package manager runs: `rtk init` then runs the copy it wrote, and is undone by the manager.
  const rtkBin = tmp('lean-fix2-rtk-');
  rtkInstaller(brew, rtkBin, rtkVersion);
  fakeNpm(brew);
  // A stand-in `claude` CLI: `rtk init -g --auto-patch` and `claude --version` then succeed, so the one pending step is rtk.
  fs.writeFileSync(path.join(brew, 'claude'), '#!/bin/sh\necho "2.1.332 (Claude Code)"\nexit 0\n', { mode: 0o755 });
  if (WIN) fs.writeFileSync(path.join(brew, 'claude.cmd'), '@echo 2.1.332 (Claude Code)\r\n');
  // No nvm: a CI runner has one under %NVM_HOME%, and `--update` would then pick its Node for context-mode.
  // HOME, nvm and npm all inside the sandbox: a real global install must never come from, or land in, the user's prefix.
  const env = hermeticEnv(home, { npm_config_prefix: path.join(home, '.npm-global'), npm_config_cache: path.join(home, '.npm'), PATH: [sandboxPath(brew, rtkBin), path.join(home, '.npm-global', 'bin')].join(path.delimiter), NVM_HOME: '', NVM_DIR: '' });
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const engine = (args) => spawnSync(process.execPath, [LEAN, '--home', home, '--yes', ...args], { encoding: 'utf8', timeout: 180000, env });
  // This test runner may itself be an OpenCode process: --update would defer the step, not replace its record. A fake `ps`
  // that lists no OpenCode process keeps the run hermetic and the plan the same on every machine.
  env.OPENCODE = '';
  const ps = [
    `#!/bin/sh\necho "/sbin/init"\necho "/usr/libexec/launchd"\necho "${process.execPath}"\nexit 0`,
    `@echo off\r\necho "C:\\Windows\\System32\\init.exe"\r\necho "${process.execPath}"\r\nexit /b 0`,
  ];
  for (const [name, body] of [['ps', ps[0]], ['ps.cmd', ps[1]]]) fs.writeFileSync(path.join(brew, name), body, { mode: 0o755 });
  const args = ['--agents', 'claude', '--tools', 'rtk', '--no-gh', '--no-bun', '--profile', 'none'];
  return { home, brew, rtkBin, env, engine, args, state, stateFile };
}

test('install records rtk the way the engine writes it: tool, owner and undo, no bin path', () => {
  const s = sandbox();
  const r = s.engine(s.args);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const recs = s.state().commands.filter((c) => c.tool === 'rtk' && /^install rtk/.test(c.desc));
  assert.equal(recs.length, 1, JSON.stringify(s.state().commands.map((c) => c.desc)));
  const [rec] = recs;
  assert.equal(rec.ok, true);
  assert.equal(rec.owner, 'lean');
  assert.equal(rec.bin, undefined, 'state.json saves no binary path');
  assert.ok(rec.undo?.length, 'the undo is recorded');
  // The version the record names is the pin's package-manager argv, not an archive download.
  const all = JSON.stringify(rec.undo);
  assert.ok(/(brew|winget)/.test(all), all);
  assert.ok(!/tar\.gz|zip|bash/.test(all), all);
  assert.equal(ownsTool(s.state(), 'rtk'), true);
});

test('--uninstall runs the recorded undo of the rtk lean-agents installed, and the record it wrote is gone after', () => {
  const s = sandbox();
  assert.equal(s.engine(s.args).status, 0);
  const dry = s.engine(['--uninstall', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /undo: install rtk/, dry.stdout);
  const r = s.engine(['--uninstall']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(s.stateFile) || !(s.state().commands ?? []).some((c) => c.tool === 'rtk'));
});

test('--remove-tools rtk is allowed and runs only the owned undo', () => {
  const s = sandbox();
  assert.equal(s.engine(s.args).status, 0);
  const r = s.engine(['--remove-tools', 'rtk', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /core tool/, r.stderr);
  assert.match(r.stdout, /Removing tools: rtk/);
  assert.match(r.stdout, /undo: install rtk/);
  // A record 2.6.0 wrote (undo: [], no owner) is not owned: the plan names no undo for it.
  const st = s.state();
  st.commands = st.commands.map((c) => (c.tool === 'rtk' && /^install rtk/.test(c.desc) ? { ...c, owner: undefined, undo: [] } : c));
  fs.writeFileSync(s.stateFile, JSON.stringify(st));
  const again = s.engine(['--remove-tools', 'rtk', '--dry-run']);
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /undo: install rtk/);
});

test('--update keeps undo and opencode on the rtk record and replaces the old install rtk record', async () => {
  // A rtk lean-agents installed at an older pin: the saved pin is behind, so --update installs the pin again over it.
  const s = sandbox();
  const first = s.engine(s.args);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const st = s.state();
  st.pins = { ...st.pins, rtk: PINS.rtk.min };
  st.options.tools = ['rtk'];
  st.commands = st.commands.map((c) => (c.harness || /^install rtk/.test(c.desc) ? { ...c, opencode: true } : c));
  // An older release wrote the step as `install rtk`: this package reads that as a moved pin, not a different tool.
  st.commands = st.commands.map((c) => (c.tool === 'rtk' && /^install rtk/.test(c.desc) ? { ...c, desc: 'install rtk' } : c));
  fs.writeFileSync(s.stateFile, JSON.stringify(st));
  const r = s.engine(['--update', '--dry-run', '--json', '--no-mcp']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.ok(plan.commands.some((c) => c.tool === 'rtk' && c.desc === `install rtk ${PINS.rtk.version}`), 'the moved pin reinstalls rtk');
  const again = s.engine(['--update', '--no-mcp']);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  const recs = s.state().commands.filter((c) => c.tool === 'rtk' && /^install rtk/.test(c.desc));
  assert.equal(recs.length, 1, `one install rtk record, not two: ${JSON.stringify(recs.map((c) => c.desc))}`);
  assert.equal(recs[0].desc, `install rtk ${PINS.rtk.version}`);
  // The reinstall is not followed by its own undo: the package manager's uninstall never ran, so the copy is still there.
  assert.ok(fs.existsSync(path.join(s.rtkBin, WIN ? 'rtk.cmd' : 'rtk')), 'the reinstalled rtk was uninstalled right after');
  assert.equal(recs[0].opencode, true, 'the opencode flag survives the reinstall');
  assert.ok(recs[0].undo?.length, 'the undo survives the reinstall');
  assert.equal(ownsTool(s.state(), 'rtk'), true);
});
