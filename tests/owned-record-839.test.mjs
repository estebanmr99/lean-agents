// #839 fix 2: state.json owns rtk through the record the engine itself writes (tool, owner, undo, no binary path), and
// --uninstall/--update act only on that record. Every case here goes through the engine: install -> state.json -> doctor /
// update / uninstall. rtk is a fake brew-backed stub on PATH; nothing real is installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { ownsTool } from '../scripts/lib/owned-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// A sandbox PATH: a fake Homebrew whose rtk lands in the sandbox's own folder (written on `brew install rtk`), this Node,
// and the system tools. Nothing is installed: `brew` also stands at `tool`, because the engine also asks it for `tool --version`
// to see whether a tool is already there. `rtkBin` controls where `rtk` reports from; nothing else is visible (#839).
function brewSandbox(prefix, { tool, pm = 'brew', rtkBin }) {
  const home = tmp(prefix);
  const brew = tmp(`${prefix}bin-`);
  fs.mkdirSync(rtkBin, { recursive: true });
  // Without a checkout, git's probe fails with only a stderr line: a note, not an error.
  const settled = 'if [ "$1" = install ] || [ "$1" = add ]; then ${install}; fi; exit 0';
  const install = `mkdir -p '${rtkBin}' && printf '#!/bin/sh\\necho "rtk %s"\\n' '${PINS.rtk.version}' > '${rtkBin}/rtk' && chmod +x '${rtkBin}/rtk'`;
  const sh = (body) => { const f = path.join(brew, tool); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); };
  if (WIN) {
    // .cmd fakes, never symlinks. `tool` answers --version with an empty line so nothing is "already there"; keep it off PATH
    // by calling it through an explicit path, so `brew install rtk` is planned.
    fs.writeFileSync(path.join(brew, 'brew.cmd'), `@if "%1"=="install" (echo rtk ${PINS.rtk.version}> "${path.join(rtkBin, 'rtk.cmd')}")\r\n@exit /b 0\r\n`);
    fs.writeFileSync(path.join(brew, 'winget.cmd'), `@if "%1"=="install" (echo rtk ${PINS.rtk.version}> "${path.join(rtkBin, 'rtk.cmd')}")\r\n@exit /b 0\r\n`);
    fs.writeFileSync(path.join(brew, `_${tool}.cmd`), '@exit /b 0\r\n');
    return { home, brew, rtkBin, pathDir: brew, stateFile: path.join(home, '.config', 'lean-agents', 'state.json') };
  }
  sh(settled);
  fs.writeFileSync(path.join(brew, `_${tool}`), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // context-mode is not visible at all on a fake: an explicit empty answer for `which` and everything else.
  return { home, brew, rtkBin, pathDir: brew, stateFile: path.join(home, '.config', 'lean-agents', 'state.json') };
}

// A sandbox PATH: a fake Homebrew whose rtk lands in the sandbox's own folder (written on `brew install rtk`), this Node,
// and the system tools. No rtk is visible until brew "installs" one; `rtkBin` controls what it reports.
function sandbox({ rtkVersion = PINS.rtk.version } = {}) {
  const home = tmp('lean-fix2-');
  const brew = tmp('lean-fix2-brew-');
  // The installed copy lands here, off PATH: the engine adds it after `brew install`, and an rtk already on PATH would
  // read as the user's.
  const rtkBin = tmp('lean-fix2-rtk-');
  const install = `mkdir -p '${rtkBin}' && printf '#!/bin/sh\\necho "rtk ${rtkVersion}"\\n' > '${rtkBin}/rtk' && chmod +x '${rtkBin}/rtk'`;
  if (WIN) {
    fs.writeFileSync(path.join(brew, 'brew.cmd'), '@echo off\r\nexit /b 0\r\n');
    // The pinned rtk's `winget install` copies the stub into rtkBin: an rtk already on PATH (`brew`) would read as yours.
    const src = path.join(brew, 'rtk-stub.cmd');
    fs.writeFileSync(src, `@echo rtk ${rtkVersion}\r\n`);
    fs.writeFileSync(path.join(brew, 'winget.cmd'), `@echo off\r\ncopy /y "${src}" "${path.join(rtkBin, 'rtk.cmd')}" >nul\r\nexit /b 0\r\n`);
  } else {
    fs.writeFileSync(path.join(brew, 'brew'), `#!/bin/sh\nif [ "$1" = "install" ]; then ${install}; fi\nexit 0\n`, { mode: 0o755 });
  }
  // A stand-in `claude` CLI: `rtk init -g --auto-patch` and `claude --version` then succeed, so the one pending step is rtk.
  fs.writeFileSync(path.join(brew, 'claude'), '#!/bin/sh\necho "2.1.332 (Claude Code)"\nexit 0\n', { mode: 0o755 });
  if (WIN) fs.writeFileSync(path.join(brew, 'claude.cmd'), '@echo 2.1.332 (Claude Code)\r\n');
  const sys = WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  // No nvm: a CI runner has one under %NVM_HOME%, and `--update` would then pick its Node for context-mode.
  const env = { ...process.env, PATH: [brew, rtkBin, path.dirname(process.execPath), ...sys].join(path.delimiter), NVM_HOME: '', NVM_DIR: '' };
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
  if (process.env.DBG) console.log('OUT', again.stdout.slice(-800));
  assert.equal(again.status, 0, again.stdout + again.stderr);
  const recs = s.state().commands.filter((c) => c.tool === 'rtk' && /^install rtk/.test(c.desc));
  assert.equal(recs.length, 1, `one install rtk record, not two: ${JSON.stringify(recs.map((c) => c.desc))}`);
  assert.equal(recs[0].desc, `install rtk ${PINS.rtk.version}`);
  assert.equal(recs[0].opencode, true, 'the opencode flag survives the reinstall');
  assert.ok(recs[0].undo?.length, 'the undo survives the reinstall');
  assert.equal(ownsTool(s.state(), 'rtk'), true);
});
