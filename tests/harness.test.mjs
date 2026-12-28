// Harness tracking and opt-in installation planning; engine checks use an isolated HOME and never execute commands.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectHarnesses, harnessDoctorRows, locate, planHarnesses } from '../scripts/lib/harness.mjs';
import { PINS } from '../scripts/lib/pins.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stubProbe({ paths, versions, existing = [] }) {
  const files = new Set(existing);
  const q = (argv) => {
    if (argv[0] === 'brew' && argv[1] === '--prefix') return { ok: true, out: '/opt/homebrew\n' };
    if (argv[0] === 'which' || /\\where\.exe$/i.test(argv[0])) return paths[argv.at(-1)] ? { ok: true, out: paths[argv.at(-1)] + '\n' } : { ok: false, out: '' };
    if (argv.at(-1) === '--version') return versions[argv[0]] ? { ok: true, out: versions[argv[0]] } : { ok: false, out: '' };
    return { ok: false, out: '' };
  };
  return { q, exists: (file) => files.has(file) };
}

test('detection classifies managed, npm, brew, zip, and unknown sources and defaults to yours', () => {
  const managedFile = '/Library/Application Support/ClaudeCode/managed-settings.json';
  const probes = stubProbe({
    paths: { claude: '/usr/local/bin/claude', opencode: '/home/dev/.npm-global/bin/opencode', agy: 'C:/Profiles/dev/AppData/Local/agy/bin/agy.exe', code: '/opt/homebrew/bin/code' },
    versions: { '/usr/local/bin/claude': 'Claude Code 2.1.335', '/home/dev/.npm-global/bin/opencode': 'OpenCode 2.2.7', 'C:/Profiles/dev/AppData/Local/agy/bin/agy.exe': 'agy 1.5.3', '/opt/homebrew/bin/code': '1.99.0\ncommit' },
    existing: [managedFile],
  });
  const got = detectHarnesses({ home: '/home/dev', platform: 'darwin', env: {}, ...probes, system: true });
  assert.equal(got.claude.source, 'managed');
  assert.equal(got.claude.owner, 'yours');
  assert.equal(got['opencode-v2'].source, 'npm');
  assert.equal(got.antigravity.source, 'zip');
  assert.equal(got.vscode.source, 'brew');
  const native = stubProbe({ paths: { claude: '/Applications/Claude.app/Contents/MacOS/claude' }, versions: { '/Applications/Claude.app/Contents/MacOS/claude': '2.1.335' } });
  assert.equal(detectHarnesses({ home: '/h', platform: 'darwin', env: {}, ...native, system: true }).claude.source, 'native');
  const changedSource = detectHarnesses({ home: '/h', platform: 'darwin', env: {}, ...native, state: { claude: { owner: 'lean', source: 'npm' } }, system: true });
  assert.equal(changedSource.claude.owner, 'yours');
  assert.equal(planHarnesses({ update: true, saved: { claude: { owner: 'lean', source: 'npm' } }, installed: changedSource, platform: 'darwin' }).commands.length, 0);
  const winget = stubProbe({ paths: { opencode: 'C:/Profiles/dev/AppData/Local/Microsoft/WindowsApps/opencode.exe' }, versions: { 'C:/Profiles/dev/AppData/Local/Microsoft/WindowsApps/opencode.exe': '2.2.7' } });
  assert.equal(detectHarnesses({ home: 'C:/h', platform: 'win32', env: {}, ...winget, system: true })['opencode-v2'].source, 'winget');
  const unknown = stubProbe({ paths: { claude: '/custom/claude' }, versions: { '/custom/claude': '2.1.335' } });
  assert.equal(detectHarnesses({ home: '/h', platform: 'darwin', env: {}, ...unknown, system: true }).claude.source, 'unknown');
});

test('nvm-windows npm shim is npm, and a 2.2.0 "unknown" lean record migrates to native (#711)', () => {
  const shim = 'C:\\nvm4w\\nodejs\\claude.cmd';
  const probes = stubProbe({ paths: { claude: shim }, versions: { [shim]: '2.1.322 (Claude Code)' }, existing: [shim, 'C:\\nvm4w\\nodejs\\node_modules\\@anthropic-ai\\claude-code', 'C:\\nvm4w\\nodejs\\npm.cmd'] });
  const saved = { claude: { owner: 'lean', source: 'unknown', path: shim, version: '2.1.322' } };
  const got = detectHarnesses({ home: 'C:\\h', platform: 'win32', env: {}, ...probes, state: saved, system: true });
  assert.equal(got.claude.source, 'npm');
  assert.equal(got.claude.owner, 'lean');
  const plan = planHarnesses({ update: true, saved, installed: got, platform: 'win32', exists: probes.exists });
  assert.equal(plan.commands[0].harnessSource, 'native');
  // npmMigration resolves the npm folder with the host path module, so the remove step is only planned on Windows.
  if (process.platform === 'win32') assert.equal(plan.commands[1].migratedFromNpm, 'claude');
  else assert.match(plan.notes.join('\n'), /old npm claude/);
  // Same unknown record at another path stays yours; a plain unknown path is still unknown.
  const moved = detectHarnesses({ home: 'C:\\h', platform: 'win32', env: {}, ...probes, state: { claude: { ...saved.claude, path: 'D:\\other\\claude.cmd' } }, system: true });
  assert.equal(moved.claude.owner, 'yours');
  const bare = stubProbe({ paths: { claude: shim }, versions: { [shim]: '2.1.322' }, existing: [shim] });
  assert.equal(detectHarnesses({ home: 'C:\\h', platform: 'win32', env: {}, ...bare, system: true }).claude.source, 'unknown');
});

test('--install-harness skips an existing user-owned harness', () => {
  const result = planHarnesses({ requested: ['claude'], installed: { claude: { version: '2.1.335', owner: 'yours' } } });
  assert.equal(result.commands.length, 0);
  assert.match(result.notes[0], /it is yours/);
});

test('--install-harness plans pinned native install and undo commands for claude', () => {
  const result = planHarnesses({ requested: ['claude'], installed: {}, platform: 'win32' });
  const [cmd] = result.commands;
  assert.deepEqual(cmd.run[0].slice(0, 4), ['powershell', '-NoProfile', '-NonInteractive', '-Command']);
  assert.match(cmd.run[0][4], new RegExp(`https://claude\\.ai/install\\.ps1.*${PINS['claude-code'].version}`));
  assert.match(cmd.undo[0][4], /\.local/);
  // A pwsh 7 parent's module folders are dropped inside the command only (Get-FileHash), not for every child.
  for (const id of ['claude', 'opencode-v2', 'antigravity']) {
    const c = planHarnesses({ requested: [id], installed: {}, platform: 'win32', arch: 'x64' }).commands[0];
    for (const s of [c.run[0].at(-1), c.undo[0].at(-1)]) assert.match(s, /^\$ErrorActionPreference='Stop'; \$env:PSModulePath=.*-notmatch '\(\^\|\\\\\)PowerShell/, id);
  }
  assert.equal(cmd.harness, 'claude');
  assert.equal(cmd.harnessSource, 'native');
});

test('--update plans only lean-owned harnesses', () => {
  const result = planHarnesses({
    update: true,
    saved: { claude: { owner: 'yours' }, 'opencode-v2': { owner: 'lean' } },
    installed: { claude: { version: '2.0.0', owner: 'yours' }, 'opencode-v2': { version: '2.0.0', owner: 'lean' } },
    platform: 'win32',
  });
  assert.deepEqual(result.commands.map((c) => c.harness), ['opencode-v2']);
});

test('Windows Antigravity install verifies owner hash and preserves expandable User Path', () => {
  const command = planHarnesses({ requested: ['antigravity'], platform: 'win32', arch: 'x64' }).commands[0];
  const script = command.run[0].at(-1);
  assert.match(script, new RegExp(PINS['antigravity-cli-win'].sha256.x64));
  assert.match(script, /Get-FileHash/);
  assert.match(script, /DoNotExpandEnvironmentNames/);
  assert.match(script, /RegistryValueKind\]::ExpandString/);
  assert.match(script, /--retry-connrefused/);
  const update = planHarnesses({ update: true, saved: { antigravity: { owner: 'lean' } }, installed: { antigravity: { owner: 'lean', version: '1.0.0' } }, platform: 'win32', arch: 'x64' }).commands[0].run[0].at(-1);
  assert.match(update, /owner marker or binary is missing/);
  assert.match(update, /changed outside lean-agents/);
  assert.match(script, /\[string\]\(Get-Content -Raw/);
  assert.match(script, /ZipFile.*ExtractToDirectory/);
  assert.match(command.undo[0].at(-1), /Get-FileHash/);
});

test('generated Windows Antigravity scripts contain no control characters', () => {
  const command = planHarnesses({ requested: ['antigravity'], platform: 'win32', arch: 'x64' }).commands[0];
  const update = planHarnesses({ update: true, saved: { antigravity: { owner: 'lean' } }, installed: { antigravity: { owner: 'lean', version: '1.0.0' } }, platform: 'win32', arch: 'x64' }).commands[0];
  const scripts = [command.run[0].at(-1), command.undo[0].at(-1), update.run[0].at(-1)];
  assert.doesNotMatch(scripts.join('\n'), /[\x00-\x08\x0b\x0c\x0e-\x1f]/);
});

test('Windows PowerShell 5.1 runs Antigravity path logic with temporary LOCALAPPDATA', { skip: process.platform !== 'win32' }, (t) => {
  const command = planHarnesses({ requested: ['antigravity'], platform: 'win32', arch: 'x64' }).commands[0];
  const install = command.run[0].at(-1);
  const stop = install.indexOf('New-Item -ItemType Directory -Force $root');
  assert.notEqual(stop, -1);
  const installPathLogic = install.slice(0, stop);
  const undo = command.undo[0].at(-1);
  const script = [
    "$ErrorActionPreference='Stop'",
    "if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) { throw 'Expected Windows PowerShell 5.1' }",
    "$env:LOCALAPPDATA = Join-Path $env:TEMP ('lean-agy-path-' + [guid]::NewGuid().ToString('N'))",
    "$expected = Join-Path $env:LOCALAPPDATA 'agy\\bin'",
    `$install = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(installPathLogic).toString('base64')}'))`,
    'Invoke-Expression $install',
    "if ($d -ne $expected) { throw 'Install path mismatch' }",
    `$undo = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(undo).toString('base64')}'))`,
    'Invoke-Expression $undo',
    "if ($d -ne $expected) { throw 'Undo path mismatch' }",
  ].join('; ');
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '-'], { encoding: 'utf8', input: script });
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
});

test('Windows locator ignores CWD hits and selects an executable extension', () => {
  const q = (argv) => {
    assert.match(argv[0], /\\System32\\where\.exe$/i);
    return { ok: true, out: 'C:\\work\\agy\r\nC:\\work\\agy.exe\r\nC:\\tools\\agy.cmd\r\n' };
  };
  assert.equal(locate('agy', { platform: 'win32', env: { PATH: 'C:\\tools' }, cwd: 'C:\\work', q }), 'C:\\tools\\agy.cmd');
  assert.equal(locate('agy', { platform: 'win32', env: { PATH: 'C:\\tools' }, cwd: 'C:\\work', q: () => ({ ok: true, out: 'C:\\work\\agy.exe\r\n' }) }), null);
  assert.equal(locate('agy', { platform: 'win32', env: { PATH: 'C:\\work' }, cwd: 'C:\\work', q: () => ({ ok: true, out: 'C:\\work\\agy.exe\r\nC:\\tools\\agy.exe\r\n' }) }), 'C:\\tools\\agy.exe');
});

test('doctor harness rows compare versions without treating user drift as an error', () => {
  const rows = harnessDoctorRows({
    claude: { version: '2.1.335', path: 'claude', source: 'native', owner: 'yours' },
    'opencode-v2': { version: '2.2.0', path: 'opencode', source: 'npm', owner: 'lean' },
  });
  assert.match(rows[0].detail, new RegExp(`native, yours, CI tested ${PINS['claude-code'].version.replace(/\./g, '\\.')} \\(older\\)`));
  assert.equal(rows[0].status, 'note');
  assert.match(rows[1].detail, new RegExp(`CI tested ${PINS['opencode-v2'].version.replace(/\./g, '\\.')} \\(older\\)`));
  assert.equal(harnessDoctorRows({ vscode: { version: null } }, PINS, new Set(['vscode']))[0].status, 'error');
});

test('terminal detection falls back to the installed app version when its CLI is absent', () => {
  const home = path.join(os.tmpdir(), 'lean-terminal-version-fallback');
  const app = path.join(home, 'Applications', 'Warp.app');
  const found = detectHarnesses({
    home, platform: 'darwin', system: false,
    env: { LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '1.2.3' }) },
    exists: (file) => file === path.join(home, 'Applications') || file === app,
    q: () => ({ ok: false, out: '' }),
  });
  assert.equal(found.warp.version, '1.2.3');
  assert.equal(found.warp.path, app);
});

test('--doctor --json includes tracked harness records', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-harness-doctor-'));
  const state = {
    version: '2.1.0', installedAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', pins: {},
    options: { agents: ['claude'], tools: [], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
    files: [], commands: [], harnesses: { claude: { version: '2.1.335', path: 'claude', source: 'managed', owner: 'yours' } },
  };
  let output = '';
  let probes = 0;
  const write = process.stdout.write;
  try {
    process.stdout.write = (chunk) => { output += chunk; return true; };
    assert.equal(doctor({ home, state, exec: false, json: true, nodeVersion: process.versions.node, run: () => { probes++; return { ok: false }; } }), true);
    assert.equal(probes, 0, 'no live probes run with --no-exec');
  } finally {
    process.stdout.write = write;
    fs.rmSync(home, { recursive: true, force: true });
  }
  const out = JSON.parse(output);
  assert.equal(out.harnesses.claude.source, 'managed');
  assert.ok(out.rows.some((row) => row.item === 'claude' && row.detail.includes(`CI tested ${PINS['claude-code'].version}`)));
});

test('planHarnesses deduplicates ids, classifies npm before brew, and does not upgrade a newer cask', () => {
  const duplicate = planHarnesses({ requested: ['claude', 'claude'], platform: 'win32' });
  assert.equal(duplicate.commands.length, 1);
  const brewLike = detectHarnesses({ home: 'C:\\h', platform: 'darwin', env: {}, ...stubProbe({
    paths: { claude: '/usr/local/lib/node_modules/claude/bin/claude' }, versions: { '/usr/local/lib/node_modules/claude/bin/claude': '2.1.322' },
  }), system: true });
  assert.equal(brewLike.claude.source, 'npm');
  const cask = planHarnesses({ update: true, saved: { antigravity: { owner: 'lean' } }, installed: { antigravity: { owner: 'lean', version: '1.9.0' } }, platform: 'darwin' });
  assert.equal(cask.commands.length, 0);
});

test('--install-harness is skipped with a temporary home', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-harness-skip-'));
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--no-exec', '--yes', '--dry-run', '--json', '--agents', 'claude', '--install-harness', 'claude'], { cwd: ROOT, encoding: 'utf8', env: hermeticEnv(tempRoot()) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stderr, /Harness installs need the real home; skipped/);
    assert.equal((r.stderr.match(/Harness installs need the real home/g) ?? []).length, 1);
    assert.ok(!JSON.parse(r.stdout).commands.some((command) => /install claude/.test(command.desc)));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('engine dry run includes the pinned harness install command only for the real home planner', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-harness-home-'));
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--no-exec', '--yes', '--dry-run', '--json', '--agents', 'claude', '--install-harness', 'claude'], { cwd: ROOT, encoding: 'utf8', env: hermeticEnv(tempRoot()) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const out = JSON.parse(r.stdout);
    assert.ok(!out.commands.some((c) => c.run.some((argv) => argv.join(' ') === 'npm i -g @anthropic-ai/claude-code@' + PINS['claude-code'].version)));
    assert.match(r.stderr, /Harness installs need the real home/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a second copy on PATH is reported as shadowed; one copy changes nothing (#722)', () => {
  const home = path.join(os.tmpdir(), 'lean-harness-shadow');
  const winner = path.join(home, 'managed', 'claude');
  const other = path.join(home, '.local', 'bin', 'claude');
  const detect = (hits) => detectHarnesses({
    home, platform: 'darwin', system: true, env: {}, exists: () => false, realpath: (file) => file,
    q: (argv) => {
      if (argv[0] === 'which') return argv.at(-1) === 'claude' ? { ok: true, out: `${(argv.includes('-a') ? hits : hits.slice(0, 1)).join('\n')}\n` } : { ok: false, out: '' };
      return argv[0] === winner && argv[1] === '--version' ? { ok: true, out: '2.1.339' } : { ok: false, out: '' };
    },
  }).claude;
  const two = detect([winner, other, winner]);
  assert.equal(two.path, winner);
  assert.deepEqual(two.shadowed, [other]);
  const rows = harnessDoctorRows({ claude: two }, PINS, new Set(), 'darwin', home).filter((r) => r.item === 'claude copies');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'note');
  assert.ok(rows[0].detail.includes(`~${path.sep}${path.join('managed', 'claude')}`), rows[0].detail);
  assert.ok(rows[0].detail.includes(`~${path.sep}${path.join('.local', 'bin', 'claude')}`), rows[0].detail);
  const one = detect([winner]);
  assert.equal('shadowed' in one, false);
  assert.equal(harnessDoctorRows({ claude: one }, PINS, new Set(), 'darwin', home).length, 1);
});

test('locate all: every where hit in order, duplicates and non-executables dropped (#722)', () => {
  const q = () => ({ ok: true, out: 'C:\\a\\claude\r\nC:\\a\\claude.exe\r\nC:\\b\\claude.cmd\r\nc:\\A\\claude.exe\r\n' });
  assert.deepEqual(locate('claude', { platform: 'win32', cwd: 'C:\\work', q, all: true }), ['C:\\a\\claude.exe', 'C:\\b\\claude.cmd']);
});
