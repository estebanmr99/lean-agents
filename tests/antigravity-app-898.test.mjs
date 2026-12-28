// #898: --antigravity-app installs the Antigravity App (opt-in); a managed or installed App is never installed over;
// --antigravity-ide installs nothing; a lean-recorded IDE is offered for removal on --update. Temp HOME only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { antigravityPrereqs, antigravityAdminFile, leanIdeInstall } from '../scripts/lib/system.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agy-app-')));
const WINGET_ABSENT = () => ({ ok: false, failed: false, status: 0x8A150014 });
const WINGET_PRESENT = () => ({ ok: true, out: 'Antigravity Google.Antigravity 2.43.1' });
const ENV = (home) => ({ LOCALAPPDATA: path.join(home, 'AppData', 'Local'), ProgramData: path.join(home, 'ProgramData') });
// Nothing exists: no app, no admin file, no agy, whatever the host has.
const NONE = () => false;
const only = (want) => (p) => [].concat(p).some((x) => x === want);
const steps = (list) => list.filter((c) => c.run?.length);
const notes = (list) => list.filter((c) => c.note).map((c) => c.desc).join('\n');

test('App on macOS: brew installs the antigravity cask, with an uninstall undo', () => {
  const home = tmp();
  const out = antigravityPrereqs('brew', 'darwin', home, true, WINGET_ABSENT, NONE, ENV(home));
  const app = steps(out).find((c) => c.desc === 'install the Antigravity App');
  assert.deepEqual(app.run, [['brew', 'install', '--cask', 'antigravity']]);
  assert.deepEqual(app.undo, [['brew', 'uninstall', '--cask', 'antigravity']]);
  assert.doesNotMatch(JSON.stringify(out), /antigravity-ide|AntigravityIDE/);
});

test('App on Windows: winget installs Google.Antigravity at user scope, with an uninstall undo', () => {
  const home = tmp();
  const app = steps(antigravityPrereqs('winget', 'win32', home, true, WINGET_ABSENT, NONE, ENV(home))).find((c) => c.desc === 'install the Antigravity App');
  assert.deepEqual(app.run, [['winget', 'install', '--id', 'Google.Antigravity', '-e', '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements']]);
  assert.deepEqual(app.undo, [['winget', 'uninstall', '--id', 'Google.Antigravity', '-e']]);
});

test('App on Linux: a download note, never a command', () => {
  const home = tmp();
  const out = antigravityPrereqs(null, 'linux', home, true, WINGET_ABSENT, NONE, ENV(home));
  assert.equal(out.some((c) => c.desc === 'install the Antigravity App'), false);
  assert.match(notes(out), /download it from https:\/\/antigravity\.google\/download/);
});

test('default: no App step on any platform', () => {
  for (const [pm, platform] of [['brew', 'darwin'], ['winget', 'win32'], [null, 'linux']]) {
    const home = tmp();
    assert.doesNotMatch(JSON.stringify(antigravityPrereqs(pm, platform, home, false, WINGET_ABSENT, NONE, ENV(home))), /Antigravity App|Google\.Antigravity"|"antigravity"\]/, platform);
  }
});

test('managed machine: admin_settings.json present means no install and no winget probe, on every platform', () => {
  for (const [pm, platform] of [['brew', 'darwin'], ['winget', 'win32'], [null, 'linux']]) {
    const home = tmp();
    const admin = antigravityAdminFile(platform, ENV(home));
    const probes = [];
    const out = antigravityPrereqs(pm, platform, home, true, (argv) => { probes.push(argv); return WINGET_ABSENT(); }, only(admin), ENV(home));
    assert.deepEqual(steps(out).filter((c) => /Antigravity App/.test(c.desc)), [], platform);
    assert.match(notes(out), /managed by your organization/, platform);
    assert.deepEqual(probes, [], platform);
  }
  assert.equal(antigravityAdminFile('darwin'), '/Library/Application Support/Antigravity/admin_settings.json');
  assert.equal(antigravityAdminFile('linux'), '/etc/antigravity/admin_settings.json');
  assert.equal(antigravityAdminFile('win32', { ProgramData: 'C:\\ProgramData' }), 'C:\\ProgramData\\Antigravity\\admin_settings.json');
});

test('already installed: macOS bundle, brew record, Windows install folder or winget list; never installed over', () => {
  const home = tmp();
  const env = ENV(home);
  const cases = [
    antigravityPrereqs('brew', 'darwin', home, true, WINGET_ABSENT, only('/Applications/Antigravity.app'), env),
    antigravityPrereqs('brew', 'darwin', home, true, (argv) => ({ ok: argv.join(' ') === 'brew list --cask antigravity' }), NONE, env),
    antigravityPrereqs('winget', 'win32', home, true, WINGET_ABSENT, only(path.win32.join(env.LOCALAPPDATA, 'Programs', 'antigravity')), env),
    antigravityPrereqs('winget', 'win32', home, true, WINGET_PRESENT, NONE, env),
  ];
  for (const out of cases) {
    assert.equal(out.some((c) => c.desc === 'install the Antigravity App'), false);
    assert.match(notes(out), /already installed/);
  }
  // No clear winget answer: a note, no install, so no undo can remove the user's own App.
  const unknown = antigravityPrereqs('winget', 'win32', home, true, () => ({ ok: false, failed: true }), NONE, env);
  assert.equal(steps(unknown).some((c) => /Antigravity App/.test(c.desc)), false);
  assert.match(notes(unknown), /could not check/);
});

// The exact record 2.8 wrote to state.json for its IDE step (scripts/lean.mjs `rec`: desc, ok, undo, tool; no `run`).
const IDE_RECORD = (pm) => ({
  desc: 'install the Antigravity IDE app', ok: true,
  undo: pm === 'brew' ? [['brew', 'uninstall', '--cask', 'antigravity-ide']] : [['winget', 'uninstall', '--id', 'Google.AntigravityIDE', '-e']],
  tool: 'antigravity',
});
const lean = (home, args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: hermeticEnv(home) });

test('dry run: --antigravity-app names the App step; --antigravity-ide installs nothing and says so', () => {
  const home = tmp();
  const base = ['--no-exec', '--yes', '--dry-run', '--agents', 'antigravity'];
  const plain = lean(home, base);
  assert.equal(plain.status, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout + plain.stderr, /Antigravity App|Antigravity IDE|antigravity-ide|AntigravityIDE/);
  // A stub package manager on the hermetic PATH: --no-exec never runs it, it only lets the plan name the command.
  const bin = path.join(home, '.hermetic', 'bin');
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'winget.cmd'), '@exit /b 1\r\n');
  if (process.platform === 'darwin') fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const app = lean(home, [...base, '--antigravity-app']);
  assert.equal(app.status, 0, app.stderr);
  assert.doesNotMatch(app.stdout, /antigravity-ide|AntigravityIDE/);
  if (process.platform === 'win32') assert.match(app.stdout, /Antigravity App \(runs without --no-exec.*\n\s+\$ winget install --id Google\.Antigravity -e --scope user/);
  if (process.platform === 'darwin') assert.match(app.stdout, /Antigravity App \(runs without --no-exec.*\n\s+\$ brew install --cask antigravity\n/);
  const ide = lean(home, [...base, '--antigravity-ide']);
  assert.equal(ide.status, 0, ide.stderr);
  assert.match(ide.stdout, /Antigravity IDE is no longer offered/);
  assert.doesNotMatch(ide.stdout, /antigravity-ide|AntigravityIDE/);
});

test('migration: --update offers the IDE uninstall only for an IDE lean recorded; --yes only says it', () => {
  const home = tmp();
  const first = lean(home, ['--no-exec', '--yes', '--agents', 'antigravity', '--no-tools']);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const update = () => lean(home, ['--update', '--no-exec', '--yes', '--dry-run']);
  const none = update();
  assert.equal(none.status, 0, none.stderr);
  assert.doesNotMatch(none.stdout, /Antigravity IDE/);
  // A user-installed IDE (no record) is never touched, even with its folders there.
  fs.mkdirSync(path.join(home, '.gemini', 'antigravity-ide'), { recursive: true });
  assert.doesNotMatch(update().stdout, /Antigravity IDE/);
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.commands.push(IDE_RECORD('winget'));
  fs.writeFileSync(file, JSON.stringify(state));
  const offered = update();
  assert.equal(offered.status, 0, offered.stderr);
  assert.match(offered.stdout, /Antigravity IDE: lean-agents installed it earlier.*winget uninstall --id Google\.AntigravityIDE -e/);
  // Nothing ran and nothing was dropped: the record is still there.
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).commands.some((c) => c.desc === 'install the Antigravity IDE app'));
  assert.deepEqual(leanIdeInstall({ commands: [IDE_RECORD('brew')] }).uninstall, ['brew', 'uninstall', '--cask', 'antigravity-ide']);
  assert.equal(leanIdeInstall({ commands: [{ ...IDE_RECORD('brew'), ok: false }] }), null);
  // The App's own record is not the IDE's.
  assert.equal(leanIdeInstall({ commands: [{ desc: 'install the Antigravity App', ok: true, tool: 'antigravity', undo: [['winget', 'uninstall', '--id', 'Google.Antigravity', '-e']] }] }), null);
});

function doctorRows(home, opts = {}) {
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try { doctor({ home, state: null, exec: false, json: true, env: ENV(home), run: WINGET_ABSENT, ...opts }); } finally { process.stdout.write = write; }
  return JSON.parse(out).rows.filter((r) => r.item.startsWith('antigravity '));
}
// Existence stubs: only paths under the temp HOME count, so a host App, IDE or admin file cannot change the result.
// On macOS/Linux a win32-joined path under the temp HOME uses backslashes; map them back so the folder is found.
const hostPath = (p) => (process.platform === 'win32' ? String(p) : String(p).replaceAll('\\', '/'));
const inHome = (home, extra = []) => ({ ...fs, existsSync: (p) => extra.includes(p) || (hostPath(p).startsWith(home) && fs.existsSync(hostPath(p))) });

test('doctor: managed App is ok; installed App is ok; IDE is only a note when present', () => {
  const home = tmp();
  assert.deepEqual(doctorRows(home, { platform: 'win32', fsx: inHome(home) }), []);
  for (const platform of ['darwin', 'win32', 'linux']) {
    const rows = doctorRows(home, { platform, fsx: inHome(home, [antigravityAdminFile(platform, ENV(home))]) });
    assert.deepEqual(rows.map((r) => [r.item, r.status]), [['antigravity app', 'ok']], platform);
    assert.match(rows[0].detail, /managed by your organization/);
  }
  fs.mkdirSync(path.join(home, 'AppData', 'Local', 'Programs', 'antigravity'), { recursive: true });
  assert.deepEqual(doctorRows(home, { platform: 'win32', fsx: inHome(home) }).map((r) => [r.item, r.status, r.detail]), [['antigravity app', 'ok', 'installed']]);
  // winget sees an App installed elsewhere (exec only).
  const home2 = tmp();
  assert.equal(doctorRows(home2, { platform: 'win32', exec: true, fsx: inHome(home2), run: WINGET_PRESENT })[0].status, 'ok');
  // The IDE: a note, never an error; it says --update offers removal only when lean recorded the install.
  fs.mkdirSync(path.join(home2, 'AppData', 'Local', 'Programs', 'Antigravity IDE'), { recursive: true });
  const ide = doctorRows(home2, { platform: 'win32', fsx: inHome(home2) }).find((r) => r.item === 'antigravity ide');
  assert.equal(ide.status, 'note');
  assert.match(ide.detail, /no longer manages the IDE/);
  assert.doesNotMatch(ide.detail, /--update offers/);
  const state = { options: { agents: [], tools: [] }, files: [], commands: [IDE_RECORD('winget')] };
  assert.match(doctorRows(home2, { platform: 'win32', fsx: inHome(home2), state }).find((r) => r.item === 'antigravity ide').detail, /--update offers to remove it/);
});
