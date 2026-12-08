// Regression tests for #707 items 1, 2, 5: native Claude Code & OpenCode 2 zip installers, npm->native migration, and doctor rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectHarnesses, harnessDoctorRows, planHarnesses } from '../scripts/lib/harness.mjs';
import { plan as planActions, apply as applyActions, undo as undoActions } from '../scripts/lib/fsops.mjs';
import { PINS } from '../scripts/lib/pins.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-707-harness-'));
  try {
    return fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('item 1: claude installCommand uses native installer on macOS and Windows, never removes user data', () => {
  const mac = planHarnesses({ requested: ['claude'], installed: {}, platform: 'darwin', arch: 'arm64' });
  assert.equal(mac.commands.length, 1);
  const [mc] = mac.commands;
  assert.equal(mc.harness, 'claude');
  assert.equal(mc.harnessSource, 'native');
  assert.equal(mc.run[0][0], 'bash');
  assert.match(mc.run[0][2], /^set -o pipefail; /);
  assert.match(mc.run[0][2], new RegExp(`https://claude\\.ai/install\\.sh.*bash -s ${PINS['claude-code'].version}`));
  assert.ok(mc.undo.length >= 1);
  const macUndoStr = mc.undo.flat().join(' ');
  assert.match(macUndoStr, /\.local/);
  assert.doesNotMatch(macUndoStr, /\.claude\.json/);

  const win = planHarnesses({ requested: ['claude'], installed: {}, platform: 'win32', arch: 'x64' });
  assert.equal(win.commands.length, 1);
  const [wc] = win.commands;
  assert.equal(wc.harness, 'claude');
  assert.equal(wc.harnessSource, 'native');
  assert.deepEqual(wc.run[0].slice(0, 4), ['powershell', '-NoProfile', '-NonInteractive', '-Command']);
  assert.match(wc.run[0][4], new RegExp(`https://claude\\.ai/install\\.ps1.*${PINS['claude-code'].version}`));
  assert.match(wc.run[0][4], /CurrentUser.*OpenSubKey\('Environment'/);
  assert.match(wc.undo[0][4], /\.local/);
});

test('item 1: opencode-v2 installCommand uses pinned zip with SHA256 and owner marker on macOS and Windows', () => {
  assert.ok(PINS['opencode-v2'].sha256?.['darwin-arm64'], 'core/pins.json has opencode-v2 darwin-arm64 sha256');
  assert.ok(PINS['opencode-v2'].sha256?.['windows-x64'], 'core/pins.json has opencode-v2 windows-x64 sha256');
  assert.equal(PINS['opencode-v2'].ciOnly, undefined, 'ciOnly dropped from opencode-v2');
  assert.equal(PINS['claude-code'].ciOnly, undefined, 'ciOnly dropped from claude-code');

  const mac = planHarnesses({ requested: ['opencode-v2'], installed: {}, platform: 'darwin', arch: 'arm64' });
  const [mc] = mac.commands;
  assert.equal(mc.harness, 'opencode-v2');
  assert.equal(mc.harnessSource, 'zip');
  assert.match(mc.run[0].join(' '), new RegExp(PINS['opencode-v2'].sha256['darwin-arm64']));
  assert.match(mc.run[0].join(' '), /\.opencode/);
  assert.match(mc.run[0].join(' '), /\.lean-owner/);
  assert.match(mc.undo[0].join(' '), /\.lean-owner/);

  const win = planHarnesses({ requested: ['opencode-v2'], installed: {}, platform: 'win32', arch: 'x64' });
  const [wc] = win.commands;
  assert.equal(wc.harness, 'opencode-v2');
  assert.equal(wc.harnessSource, 'zip');
  assert.deepEqual(wc.run[0].slice(0, 4), ['powershell', '-NoProfile', '-NonInteractive', '-Command']);
  assert.match(wc.run[0][4], new RegExp(PINS['opencode-v2'].sha256['windows-x64']));
  assert.match(wc.run[0][4], /Get-FileHash/);
  assert.match(wc.run[0][4], /\.lean-owner/);
  assert.match(wc.undo[0][4], /Get-FileHash/);
});

test('item 1: pathSource reports zip for ~/.opencode/bin/opencode and native for ~/.local/bin/claude', () => {
  const q = (argv) => {
    if (argv[0] === 'which') return { ok: false, out: '' };
    if (argv.at(-1) === '--version') return { ok: true, out: '2.2.7\n' };
    return { ok: false, out: '' };
  };
  const home = '/tmp/lean-home';
  const exists = (f) => f === path.join(home, '.opencode', 'bin', 'opencode') || f === path.join(home, '.local', 'bin', 'claude');
  const found = detectHarnesses({
    home,
    platform: 'darwin',
    env: {},
    q,
    exists,
    system: false,
    realpath: (f) => f,
    state: {
      'opencode-v2': { owner: 'lean', source: 'zip' },
      claude: { owner: 'lean', source: 'native' },
    },
  });
  assert.equal(found['opencode-v2'].source, 'zip');
  assert.equal(found['opencode-v2'].owner, 'lean');
  assert.equal(found.claude.source, 'native');
  assert.equal(found.claude.owner, 'lean');
});

test('item 2: migration from lean-owned npm harness installs native/zip then removes npm copy with same Node', () => {
  withTempHome((home) => {
    const oldNodeDir = path.join(home, '.nvm', 'versions', 'node', 'v22.20.0', 'bin');
    fs.mkdirSync(oldNodeDir, { recursive: true });
    const oldNode = path.join(oldNodeDir, 'node');
    const oldNpm = path.join(oldNodeDir, 'npm');
    const oldClaude = path.join(oldNodeDir, 'claude');
    fs.writeFileSync(oldNode, '');
    fs.writeFileSync(oldNpm, '');
    fs.writeFileSync(oldClaude, '');

    const plan = planHarnesses({
      update: true,
      platform: 'darwin',
      arch: 'arm64',
      home,
      exists: (f) => fs.existsSync(f),
      installed: {
        claude: { version: '2.1.322', path: oldClaude, source: 'npm', owner: 'lean' },
        'opencode-v2': { version: '2.2.7', path: '/some/gone/node/bin/opencode', source: 'npm', owner: 'lean' },
      },
      saved: {
        claude: { owner: 'lean', source: 'npm', path: oldClaude, node: oldNode },
        'opencode-v2': { owner: 'lean', source: 'npm', path: '/some/gone/node/bin/opencode' },
      },
    });

    // Native install for claude + npm rm -g for claude; zip install for opencode-v2 + manual note for missing npm
    const claudeInstallIdx = plan.commands.findIndex((c) => c.harness === 'claude' && c.harnessSource === 'native');
    const claudeRemoveIdx = plan.commands.findIndex((c) => c.migratedFromNpm === 'claude');
    assert.notEqual(claudeInstallIdx, -1, 'claude native install planned');
    assert.notEqual(claudeRemoveIdx, -1, 'claude npm removal planned');
    assert.ok(claudeInstallIdx < claudeRemoveIdx, 'native install runs before npm removal');
    const rmCmd = plan.commands[claudeRemoveIdx];
    assert.equal(rmCmd.run[0][0], oldNpm);
    assert.deepEqual(rmCmd.run[0].slice(1), ['rm', '-g', '@anthropic-ai/claude-code']);

    const ocInstallIdx = plan.commands.findIndex((c) => c.harness === 'opencode-v2' && c.harnessSource === 'zip');
    assert.notEqual(ocInstallIdx, -1, 'opencode-v2 zip install planned');
    assert.ok(plan.notes.some((n) => /npm rm -g @opencode\/cli/.test(n)), 'manual removal note printed when old npm is missing');
  });
});

test('item 2: migration never touches a user-owned npm harness', () => {
  const plan = planHarnesses({
    update: true,
    platform: 'darwin',
    arch: 'arm64',
    installed: {
      claude: { version: '2.1.322', path: '/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude', source: 'npm', owner: 'yours' },
    },
    saved: {
      claude: { owner: 'yours', source: 'npm' },
    },
  });
  assert.equal(plan.commands.length, 0);
});

test('item 5: doctor warns on lean-recorded npm claude/opencode-v2 copy', () => {
  withTempHome((home) => {
    const state = {
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      pins: {},
      options: { agents: ['claude'], tools: [], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [],
      harnesses: {
        claude: { version: '2.1.322', path: '/tmp/v22/bin/claude', source: 'npm', owner: 'lean' },
      },
    };
    const rows = [];
    doctor({ home, state, exec: false, nodeVersion: process.versions.node, collect: rows });
    assert.ok(rows.some((r) => r.status === 'changed' && /--update/.test(r.detail) && /claude/i.test(r.detail)), 'doctor warns to migrate npm claude copy');
  });
});

test('fix 1: self-updated lean-owned claude and opencode-v2 newer than pin never downgrade and doctor is ok', () => {
  const claudePin = PINS['claude-code'].version;
  const ocPin = PINS['opencode-v2'].version;
  const plan = planHarnesses({
    update: true,
    platform: 'darwin',
    arch: 'arm64',
    saved: {
      claude: { owner: 'lean', source: 'native', version: claudePin },
      'opencode-v2': { owner: 'lean', source: 'zip', version: ocPin },
    },
    installed: {
      claude: { owner: 'lean', source: 'native', version: '2.1.400' },
      'opencode-v2': { owner: 'lean', source: 'zip', version: '2.4.7' },
    },
  });
  assert.equal(plan.commands.length, 0);
  assert.deepEqual(plan.notes, [
    `claude updated itself to 2.1.400 (newer than pin ${claudePin}): left as it is`,
    `opencode-v2 updated itself to 2.4.7 (newer than pin ${ocPin}): left as it is`,
  ]);

  const rows = harnessDoctorRows(
    {
      claude: { owner: 'lean', source: 'native', version: '2.1.400' },
      'opencode-v2': { owner: 'lean', source: 'zip', version: '2.4.7' },
    },
    PINS,
    new Set(['claude', 'opencode-v2']),
    'darwin',
  );
  assert.equal(rows[0].status, 'ok');
  assert.equal(rows[0].detail, `claude updated itself to 2.1.400 (newer than pin ${claudePin}): left as it is`);
  assert.equal(rows[1].status, 'ok');
  assert.equal(rows[1].detail, `opencode-v2 updated itself to 2.4.7 (newer than pin ${ocPin}): left as it is`);
});

function setupNpmClaudeMigration(home, { installExit, npmRmExit = 0 }) {
  const stubBin = path.join(home, 'stub-bin');
  const oldNodeDir = path.join(home, '.nvm', 'versions', 'node', 'v22.20.0', 'bin');
  const npmCli = path.join(home, '.nvm', 'versions', 'node', 'v22.20.0', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  fs.mkdirSync(stubBin, { recursive: true });
  fs.mkdirSync(oldNodeDir, { recursive: true });
  fs.mkdirSync(path.dirname(npmCli), { recursive: true });

  const bashStub = path.join(stubBin, 'bash');
  fs.writeFileSync(bashStub, `#!/bin/sh\nexit ${installExit}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(stubBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const oldNode = path.join(oldNodeDir, 'node');
  const logFile = path.join(home, 'npm-rm.log');
  fs.writeFileSync(oldNode, `#!/bin/sh\necho "$@" >> "${logFile}"\nexit ${npmRmExit}\n`, { mode: 0o755 });
  fs.writeFileSync(npmCli, '');
  const oldClaude = path.join(oldNodeDir, 'claude');
  fs.writeFileSync(oldClaude, '#!/bin/sh\necho "2.1.322"\n', { mode: 0o755 });

  const stateDir = path.join(home, '.config', 'lean-agents');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
    version: '2.2.0',
    installedAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    pins: {},
    options: { agents: ['claude'], tools: [], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
    files: [],
    harnesses: {
      claude: { version: '2.1.322', path: oldClaude, source: 'npm', owner: 'lean', node: oldNode },
    },
    commands: [{
      desc: 'install claude 2.1.322 (npm)',
      ok: true,
      harness: 'claude',
      harnessSource: 'npm',
      undo: [[oldNode, npmCli, 'rm', '-g', '@anthropic-ai/claude-code']],
    }],
  }));
  return { stubBin, logFile, stateFile: path.join(stateDir, 'state.json') };
}

test('fix 2: migration skips npm removal and keeps npm record when native install fails', { skip: process.platform !== 'darwin' ? 'macOS bash stub' : false }, async () => {
  const { spawnSync } = await import('node:child_process');
  withTempHome((home) => {
    const { stubBin, logFile, stateFile } = setupNpmClaudeMigration(home, { installExit: 1 });
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--update', '--yes', '--verbose'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), PATH: `${stubBin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin` },
    });
    assert.match(res.stdout, /  - kept the old npm claude: the native install failed/);
    assert.equal(fs.existsSync(logFile), false, 'npm rm -g was not executed');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.harnesses.claude.source, 'npm');
    assert.ok(state.commands.some((c) => c.harness === 'claude' && c.harnessSource === 'npm' && JSON.stringify(c.undo).includes('rm')), 'old npm record kept in state.commands');
  });
});

test('fix 3: after successful migration, state.commands has no npm rm -g undo record for that harness', { skip: process.platform !== 'darwin' ? 'macOS bash stub' : false }, async () => {
  const { spawnSync } = await import('node:child_process');
  withTempHome((home) => {
    const { stubBin, logFile, stateFile } = setupNpmClaudeMigration(home, { installExit: 0 });
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--update', '--yes', '--verbose'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), PATH: `${stubBin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin` },
    });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.equal(fs.existsSync(logFile), true, 'npm rm -g executed');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.commands.some((c) => c.harness === 'claude' && /rm.*-g/.test(JSON.stringify(c.undo))), false, 'no npm rm -g undo record remains for claude');
  });
});

test('round2 fix 1: darwin native harness install adds reversible PATH block for ~/.local/bin and ~/.opencode/bin', () => {
  withTempHome((home) => {
    const zshrc = path.join(home, '.zshrc');
    fs.writeFileSync(zshrc, '# user zshrc\n');
    const hp = planHarnesses({ requested: ['claude', 'opencode-v2'], installed: {}, platform: 'darwin', arch: 'arm64', home });
    assert.ok(hp.actions.length >= 1, 'darwin plan includes block action(s)');
    assert.ok(hp.actions.every((a) => a.kind === 'block'), 'uses block action kind');
    const bodies = hp.actions.map((a) => a.body).join('\n');
    assert.match(bodies, /\.local\/bin/, 'contains .local/bin');
    assert.match(bodies, /\.opencode\/bin/, 'contains .opencode/bin');

    const planned = planActions(hp.actions, [home]);
    const entries = applyActions(planned, path.join(home, 'backups'), home, [home]);
    const afterInstall = fs.readFileSync(zshrc, 'utf8');
    assert.match(afterInstall, /\.local\/bin/);
    assert.match(afterInstall, /\.opencode\/bin/);

    undoActions(entries, [home]);
    assert.equal(fs.readFileSync(zshrc, 'utf8'), '# user zshrc\n');
  });
});

test('round2 fix 2: native install ok + npm rm fails keeps the npm record in state.commands', { skip: process.platform !== 'darwin' ? 'macOS bash stub' : false }, async () => {
  const { spawnSync } = await import('node:child_process');
  withTempHome((home) => {
    const { stubBin, logFile, stateFile } = setupNpmClaudeMigration(home, { installExit: 0, npmRmExit: 1 });
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--update', '--yes', '--verbose'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), PATH: `${stubBin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin` },
    });
    assert.notEqual(res.status, 0);
    assert.equal(fs.existsSync(logFile), true, 'npm rm -g was attempted');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.ok(state.commands.some((c) => c.harness === 'claude' && c.harnessSource === 'npm' && JSON.stringify(c.undo).includes('rm')), 'npm record kept when npm rm -g fails');
  });
});

test('round2 fix 3: claude fresh native install refuses existing binary; update does not', () => {
  const macFresh = planHarnesses({ requested: ['claude'], installed: {}, platform: 'darwin', arch: 'arm64' });
  const macFreshCmd = macFresh.commands[0].run[0][2];
  assert.match(macFreshCmd, /\[ ! -e "\$HOME\/\.local\/bin\/claude" \] \|\| \{ echo "Claude Code already exists; left unchanged" >&2; exit 1; \}/);
  assert.ok(macFreshCmd.indexOf('.local/bin/claude') < macFreshCmd.indexOf('curl'), 'guard runs before curl');

  const winFresh = planHarnesses({ requested: ['claude'], installed: {}, platform: 'win32', arch: 'x64' });
  const winFreshCmd = winFresh.commands[0].run[0][4];
  assert.match(winFreshCmd, /Test-Path -LiteralPath \(Join-Path \$d 'claude\.exe'\).*Claude Code already exists; left unchanged/);

  const macUpd = planHarnesses({
    update: true,
    platform: 'darwin',
    arch: 'arm64',
    saved: { claude: { owner: 'lean', source: 'native', version: '2.1.0' } },
    installed: { claude: { owner: 'lean', source: 'native', version: '2.1.0' } },
  });
  assert.doesNotMatch(macUpd.commands[0].run[0][2], /already exists; left unchanged/);

  const winUpd = planHarnesses({
    update: true,
    platform: 'win32',
    arch: 'x64',
    saved: { claude: { owner: 'lean', source: 'native', version: '2.1.0' } },
    installed: { claude: { owner: 'lean', source: 'native', version: '2.1.0' } },
  });
  assert.doesNotMatch(winUpd.commands[0].run[0][4], /already exists; left unchanged/);
});
