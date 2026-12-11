// #839: rtk and context-mode are lean-owned (pinned install, recorded undo, removed only when lean installed the file);
// gh, git, uv, bun and the tool Node are installed if missing and never removed. The install scripts run for real against a
// fake curl, so no network and no real HOME are touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { sha256 } from '../scripts/lib/verify-sha256.mjs';
import { ownedToolStep, ownsBin, UNOWNED_NOTE } from '../scripts/lib/owned-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const WIN = process.platform === 'win32';
const OS_KEY = `${WIN ? 'windows' : 'darwin'}-${process.arch}`;

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const binDir = (home) => path.join(home, '.local', 'bin');
const rtkFile = (home) => path.join(binDir(home), WIN ? 'rtk.exe' : 'rtk');

// A fake `curl` that copies $FAKE_RTK_SRC (a stand-in archive) to the -o file, so the real install script runs offline.
function fakeCurl() {
  const bin = tmp('lean-curl-');
  if (WIN) {
    fs.writeFileSync(path.join(bin, 'curl.cmd'), '@echo off\r\ncopy /y "%FAKE_RTK_SRC%" "%FAKE_RTK_OUT%" >nul\r\n', { mode: 0o755 });
  } else {
    fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = -o ]; then shift; cp "$FAKE_RTK_SRC" "$1"; exit 0; fi; shift; done\nexit 1\n', { mode: 0o755 });
  }
  return bin;
}

// A tar.gz holding `rtk` as a shell script (macOS) or a zip holding rtk.exe (Windows).
function fakeArchive() {
  const dir = tmp('lean-src-');
  const root = path.join(dir, 'pkg');
  fs.mkdirSync(root);
  if (WIN) {
    fs.writeFileSync(path.join(root, 'rtk.exe'), 'fake rtk\n');
    const zip = path.join(dir, 'rtk.zip');
    const r = spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory('${root}','${zip}')`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return zip;
  }
  fs.writeFileSync(path.join(root, 'rtk'), '#!/bin/sh\necho fake\n', { mode: 0o755 });
  const tgz = path.join(dir, 'rtk.tar.gz');
  const r = spawnSync('tar', ['-czf', tgz, '-C', root, 'rtk'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return tgz;
}

// A test-only pin carrying the fake archive's own hash: the real SHA256 check runs without downloading the pinned release.
function fakePin(home) {
  const src = fakeArchive();
  const curl = fakeCurl();
  return {
    pin: { ...PINS.rtk, sha256: { ...PINS.rtk.sha256, [OS_KEY]: sha256(src) } },
    env: { PATH: `${curl}${path.delimiter}${process.env.PATH}`, FAKE_RTK_SRC: src, FAKE_RTK_OUT: path.join(home, '.fake-rtk-out') },
  };
}

const runStep = (argv, env) => {
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 120000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

const plan = (home, pin) => ownedToolStep('rtk', { home, platform: process.platform, arch: process.arch, pin, installed: null });

test('the pinned checksums cover every platform with an rtk archive (Windows ARM64 has none: manual, VERIFY)', () => {
  assert.deepEqual(Object.keys(PINS.rtk.sha256).sort(), ['darwin-arm64', 'darwin-x64', 'windows-x64']);
  for (const h of Object.values(PINS.rtk.sha256)) assert.match(h, /^[0-9a-f]{64}$/);
});

test('rtk missing: the pinned archive lands in ~/.local/bin, and its undo removes that copy', () => {
  const home = tmp('lean-owned-');
  const { pin, env } = fakePin(home);
  const step = plan(home, pin);
  assert.equal(step.owner, 'lean');
  assert.match(step.desc, new RegExp(`install rtk ${PINS.rtk.version}`));
  assert.equal(step.undo.length, 1);
  assert.equal(fs.existsSync(rtkFile(home)), false);
  const r = runStep(step.run[0], env);
  assert.equal(r.ok, true, r.out);
  assert.equal(fs.existsSync(rtkFile(home)), true, `the binary is in ${path.join(home, '.local', 'bin')}`);
  const undo = runStep(step.undo[0], env);
  assert.equal(undo.ok, true, undo.out);
  assert.equal(fs.existsSync(rtkFile(home)), false, 'the undo removes the copy lean-agents installed');
});

test('a SHA256 mismatch stops the install before anything is extracted', () => {
  const home = tmp('lean-owned-bad-');
  const { env } = fakePin(home);
  const step = plan(home, { ...PINS.rtk, sha256: { ...PINS.rtk.sha256, [OS_KEY]: '0'.repeat(64) } });
  const r = runStep(step.run[0], env);
  assert.equal(r.ok, false);
  assert.match(r.out, /SHA256 mismatch/);
  assert.equal(fs.existsSync(rtkFile(home)), false);
});

test('the undo leaves a binary replaced after the install', () => {
  const home = tmp('lean-owned-yours-');
  const { pin, env } = fakePin(home);
  const step = plan(home, pin);
  assert.equal(runStep(step.run[0], env).ok, true);
  fs.writeFileSync(rtkFile(home), '#!/bin/sh\necho mine\n', { mode: 0o755 });
  assert.equal(runStep(step.undo[0], env).ok, true);
  assert.equal(fs.existsSync(rtkFile(home)), true, 'a changed binary stays');
});

test('an rtk already on PATH is not lean-owned: no install, no undo, "left in place"', () => {
  const home = tmp('lean-owned-have-');
  const bin = rtkFile(home);
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, 'x');
  const step = ownedToolStep('rtk', { home, platform: process.platform, arch: process.arch, pin: PINS.rtk, installed: bin });
  assert.equal(step.owner, 'user');
  assert.equal(step.run, undefined);
  assert.equal(step.undo, undefined);
  assert.match(step.desc, /left in place/);
});

test('ownsBin: only a state written by this lean-agents that records the copy claims it', () => {
  const home = tmp('lean-owned-claim-');
  const file = rtkFile(home);
  const state = (version) => ({ version, commands: [{ tool: 'rtk', owner: 'lean', ok: true, bin: file }] });
  assert.equal(ownsBin(state('3.0.0'), file), true);
  assert.equal(ownsBin(state('2.6.0'), file), false, 'a 2.6.0 record cannot say who installed it');
  assert.equal(ownsBin({ version: '3.0.0', commands: [] }, file), false);
  assert.equal(ownsBin({ version: '3.0.0', commands: [{ tool: 'rtk', ok: true, bin: file }] }, file), false, 'no owner key, no claim');
});

test('the unowned-tools note names gh, git, uv, bun and the tool Node, never rtk or context-mode', () => {
  assert.match(UNOWNED_NOTE, /gh, git, uv, bun and the tool Node/);
  assert.match(UNOWNED_NOTE, /never removed/);
  assert.doesNotMatch(UNOWNED_NOTE, /rtk|context-mode/);
});

// A state.json as 2.6.0 wrote it, for the engine-level tests.
function oldState(home, extra = {}) {
  const dir = path.join(home, '.config', 'lean-agents');
  fs.mkdirSync(dir, { recursive: true });
  const state = { version: '2.6.0', files: [], options: { agents: ['claude'], tools: ['rtk', 'context-mode'], privacy: 'standard', lang: 'en', terminals: [], network: { telemetry: 'on', autoUpdate: 'on', outbound: 'on' } }, commands: [], ...extra };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state));
  return state;
}

test('a 2.6.0-shaped state (rtk record with undo: []) never owns the binary: --uninstall leaves it', () => {
  const home = tmp('lean-owned-old-');
  oldState(home, { commands: [{ tool: 'rtk', desc: 'install rtk', run: [['brew', 'install', 'rtk']], undo: [], ok: true }] });
  const r = spawnSync(process.execPath, [LEAN, '--home', home, '--uninstall', '--dry-run'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /This restores 0 files and undoes 0 commands/);
  assert.doesNotMatch(r.stdout, /install rtk/);
});

// A fake rtk that prints an old version, so the doctor's version probe reads it back.
function fakeRtk(versionText) {
  const bin = tmp('lean-doctor-bin-');
  if (WIN) {
    fs.writeFileSync(path.join(bin, 'rtk.exe'), 'x');
    fs.writeFileSync(path.join(bin, 'rtk.cmd'), `@echo ${versionText}\n`);
  } else {
    fs.writeFileSync(path.join(bin, 'rtk'), `#!/bin/sh\necho ${versionText}\n`, { mode: 0o755 });
  }
  return bin;
}

const DOCTOR_ENV = (bin) => ({
  ...process.env,
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  ...(WIN ? { PATHEXT: process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD', SystemRoot: process.env.SystemRoot } : {}),
});

test('--doctor warns when an rtk on PATH is older than the pin, and says lean does not own it (2.6.0 only checked min)', () => {
  const home = tmp('lean-doctor-');
  // The 2.6.0 min (v1.2.0) is met, the pin (v1.3.0) is not: the case 2.6.0 called clean.
  oldState(home);
  const behind = PINS.rtk.min.replace(/^v(\d+\.\d+)\.\d+$/, '$1.9');
  const bin = fakeRtk(behind);
  const r = spawnSync(process.execPath, [LEAN, '--home', home, '--doctor', '--json', '--no-mcp'], { encoding: 'utf8', env: DOCTOR_ENV(bin) });
  const report = JSON.parse(r.stdout);
  const row = report.rows.find((x) => x.item === 'rtk on PATH');
  assert.equal(row.status, 'warn', JSON.stringify(report.rows));
  assert.match(row.detail, new RegExp(`below the ${PINS.rtk.version} pin`));
  assert.match(row.detail, /does not own/);
});

test('--doctor warns when a lean-installed rtk is behind the pin, with the --update fix', () => {
  const home = tmp('lean-doctor-mine-');
  oldState(home, { version: '3.0.0' });
  const bin = fakeRtk(PINS.rtk.min.replace(/^v(\d+\.\d+)\.\d+$/, '$1.9'));
  const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  state.commands = [{ tool: 'rtk', owner: 'lean', ok: true, bin: path.join(bin, WIN ? 'rtk.exe' : 'rtk') }];
  fs.writeFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), JSON.stringify(state));
  const r = spawnSync(process.execPath, [LEAN, '--home', home, '--doctor', '--json', '--no-mcp'], { encoding: 'utf8', env: DOCTOR_ENV(bin) });
  const report = JSON.parse(r.stdout);
  const row = report.rows.find((x) => x.item === 'rtk on PATH');
  assert.equal(row.status, 'warn', JSON.stringify(report.rows));
  assert.match(row.detail, /--update/);
});

test('--doctor prints the unowned-tools note once', () => {
  const home = tmp('lean-doctor-note-');
  oldState(home, { options: { agents: ['cursor'], tools: ['rtk'], privacy: 'standard', lang: 'en', terminals: [], network: { telemetry: 'on', autoUpdate: 'on', outbound: 'on' } } });
  const r = spawnSync(process.execPath, [LEAN, '--home', home, '--doctor', '--no-mcp'], { encoding: 'utf8', env: DOCTOR_ENV(tmp('lean-doctor-none-')) });
  assert.equal((r.stdout.match(/never removed/g) ?? []).length, 1, r.stdout);
});

test('a run that installs rtk says once what lean-agents installs but never removes', () => {
  const home = tmp('lean-owned-note-');
  const bin = tmp('lean-empty-bin-');
  fs.symlinkSync(process.execPath, path.join(bin, WIN ? 'node.exe' : 'node'));
  const opts = { agents: ['claude'], tools: ['rtk'], privacy: 'standard', lang: 'en', terminals: [], network: { telemetry: 'on', autoUpdate: 'on', outbound: 'on' } };
  const args = ['--yes', '--dry-run', '--agents', 'claude', '--tools', 'rtk', '--no-gh', '--no-bun', '--lang', 'en', '--profile', 'none'];
  const run = () => spawnSync(process.execPath, [LEAN, '--home', home, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  oldState(home, { options: opts });
  const dry = run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal((dry.stdout.match(new RegExp(UNOWNED_NOTE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))) ?? []).length, 1, dry.stdout);
  // A real run names its commands and says it once too (a dry run names no install).
  const real = spawnSync(process.execPath, [LEAN, '--home', home, ...args.filter((a) => a !== '--dry-run')], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(real.status, 0, real.stderr);
  assert.equal((real.stdout.match(/never removed/g) ?? []).length, 1, real.stdout);
});

test('--update replaces the rtk lean-installed only when the pin moved, and never a copy it did not install', () => {
  // rtk on PATH, recorded with a bin but no owner (written by 2.6.0, which checked the min only): left alone.
  const home = tmp('lean-owned-upd-');
  const binDirPath = binDir(home);
  fs.mkdirSync(binDirPath, { recursive: true });
  const target = rtkFile(home);
  // One minor below the pin (v1.3.0 -> v1.2.9), still above the min: an rtk installed before the pin moved.
  const [maj, min, pat] = PINS.rtk.version.replace(/^v/, '').split('.');
  const older = `v${maj}.${Number(min) - 1}.9`;
  fs.writeFileSync(target, `#!/bin/sh\necho rtk ${older}\n`, { mode: 0o755 });
  const opts = { agents: ['claude'], tools: ['rtk'], privacy: 'standard', lang: 'en', terminals: [], network: { telemetry: 'on', autoUpdate: 'on', outbound: 'on' } };
  // state.json records the same older pin: behind the current one, installed by an earlier run.
  const prevPin = older;

  const state = (extra) => oldState(home, { version: '3.0.0', pins: { rtk: prevPin }, commands: extra, options: opts });
  const upd = () => spawnSync(process.execPath, [LEAN, '--home', home, '--update', '--dry-run', '--json', '--yes'], { encoding: 'utf8', env: { ...process.env, PATH: `${binDirPath}${path.delimiter}${process.env.PATH}` } });
  state([{ tool: 'rtk', desc: 'install rtk', ok: true, undo: [], bin: target }]);
  let r = upd();
  assert.equal(r.status, 0, r.stderr);
  let cmds = JSON.parse(r.stdout).commands.filter((c) => c.tool === 'rtk');
  assert.ok(!cmds.some((c) => /remove rtk/.test(c.desc)), JSON.stringify(cmds));
  // Recorded by this lean-agents (owner + bin) and behind the pin: --update removes that copy first, then installs the pin.
  state([{ tool: 'rtk', owner: 'lean', desc: 'install rtk', ok: true, bin: target, undo: [['bash', '-c', 'true']] }]);
  r = upd();
  assert.equal(r.status, 0, r.stderr);
  cmds = JSON.parse(r.stdout).commands.filter((c) => c.tool === 'rtk');
  const remove = cmds.findIndex((c) => /remove install rtk/.test(c.desc));
  const install = cmds.findIndex((c) => c.desc === `install rtk ${PINS.rtk.version}`);
  assert.ok(remove !== -1 && install === remove + 1, JSON.stringify(cmds.map((c) => c.desc)));
  assert.match(JSON.parse(r.stdout).behind.map((b) => b.tool).join(','), /rtk/);
});

test('--uninstall runs the recorded undo of an rtk lean-agents installed, and leaves a copy it did not', () => {
  const home = tmp('lean-owned-un-');
  fs.mkdirSync(binDir(home), { recursive: true });
  const target = rtkFile(home);
  fs.writeFileSync(target, 'x', { mode: 0o755 });
  const remove = WIN ? ['cmd', '/c', `del "${target}"`] : ['sh', '-c', `rm -f "${target}"`];
  const rec = (extra) => ({ tool: 'rtk', desc: 'install rtk v1.3.0', run: [[process.execPath, '-e', '0']], undo: [remove], ok: true, ...extra });
  // No owner: not lean-agents', so --uninstall plans no undo for it.
  oldState(home, { version: '3.0.0', commands: [rec({ bin: target })] });
  const dry = spawnSync(process.execPath, [LEAN, '--home', home, '--uninstall', '--dry-run'], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /This restores 0 files and undoes 0 commands/);
  assert.equal(fs.existsSync(target), true, 'the binary it did not install stays');
  // Recorded by this lean-agents: the undo runs and takes that copy only, from --uninstall and from --remove-tools rtk.
  oldState(home, { version: '3.0.0', commands: [rec({ bin: target, owner: 'lean' })] });
  const r = spawnSync(process.execPath, [LEAN, '--home', home, '--uninstall', '--yes'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(target), false, 'the undo removed the copy lean-agents installed');
});
