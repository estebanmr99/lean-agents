// Regression tests for #705: Warp/Orca ownership, Antigravity IDE/app rows, and agy self-update.
import './helpers/temp-cleanup.mjs';
import './stub-orca.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectHarnesses, harnessDoctorRows, planHarnesses } from '../scripts/lib/harness.mjs';
import { terminalCommands } from '../scripts/lib/terminals.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { PINS } from '../scripts/lib/pins.mjs';

const j = path.join;
const tmp = () => fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-705-')));

function runDoctor(home, opts = {}) {
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    doctor({ home, state: null, exec: false, json: true, run: () => ({ ok: false, out: '' }), ...opts });
  } finally {
    process.stdout.write = write;
  }
  return JSON.parse(out);
}

test('terminalCommands records harness and harnessSource for Warp and Orca on darwin and win32', () => {
  for (const platform of ['darwin', 'win32']) {
    const env = platform === 'win32' ? { LOCALAPPDATA: j('D:', 'Users', 'dev', 'AppData', 'Local') } : {};
    const cmds = terminalCommands({ home: tmp(), terminals: [], installTerminals: ['warp', 'orca'], agents: [], platform, system: true, env });
    for (const id of ['warp', 'orca']) {
      const cmd = cmds.find((c) => c.tool === id);
      assert.ok(cmd, `${platform} ${id} command exists`);
      assert.equal(cmd.harness, id);
      assert.equal(cmd.harnessSource, 'native');
    }
  }
});

test('Warp and Orca installed by lean show owner lean on win32 and darwin; without lean state they show yours', () => {
  const winHome = os.homedir();
  const localAppData = path.win32.join('C:', 'Users', 'dev', 'AppData', 'Local');
  const winWarp = path.win32.join(localAppData, 'Programs', 'Warp');
  const winOrca = path.win32.join(localAppData, 'Programs', 'Orca');
  const norm = (p) => String(p).replace(/\\/g, '/').toLowerCase();
  const winFs = { ...fs, existsSync: (p) => norm(p) === norm(winWarp) || norm(p) === norm(winOrca) };
  const winEnv = { LOCALAPPDATA: localAppData, LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '1.0.0', orca: '1.4.280' }) };

  const leanState = {
    version: '2.1.1',
    installedAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    pins: {},
    options: { agents: ['claude'], tools: [], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: ['warp', 'orca'], installTerminals: ['warp', 'orca'] },
    files: [],
    commands: [
      { desc: 'Install Warp app', ok: true, tool: 'warp' },
      { desc: 'Install Orca app', ok: true, tool: 'orca' },
    ],
    harnesses: {},
  };

  const winLean = runDoctor(winHome, { platform: 'win32', exec: true, fsx: winFs, env: winEnv, state: leanState });
  assert.equal(winLean.harnesses.warp.owner, 'lean');
  assert.equal(winLean.harnesses.orca.owner, 'lean');
  assert.match(winLean.rows.find((r) => r.item === 'warp').detail, /\blean\b/);
  assert.match(winLean.rows.find((r) => r.item === 'orca').detail, /\blean\b/);

  const winYours = runDoctor(winHome, { platform: 'win32', exec: true, fsx: winFs, env: winEnv, state: null });
  assert.equal(winYours.harnesses.warp.owner, 'yours');
  assert.equal(winYours.harnesses.orca.owner, 'yours');

  const macHome = os.homedir();
  const macWarp = j(macHome, 'Applications', 'Warp.app');
  const macOrca = j(macHome, 'Applications', 'Orca.app');
  const macFs = { ...fs, existsSync: (p) => p === macWarp || p === macOrca };
  const macEnv = { LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '1.0.0', orca: '1.4.280' }) };

  const macLean = runDoctor(macHome, { platform: 'darwin', exec: true, fsx: macFs, env: macEnv, state: leanState });
  assert.equal(macLean.harnesses.warp.owner, 'lean');
  assert.equal(macLean.harnesses.orca.owner, 'lean');

  const macYours = runDoctor(macHome, { platform: 'darwin', exec: true, fsx: macFs, env: macEnv, state: null });
  assert.equal(macYours.harnesses.warp.owner, 'yours');
  assert.equal(macYours.harnesses.orca.owner, 'yours');
});

test('Antigravity IDE and app rows never list antigravity-cli and isolate their own config dirs', () => {
  const home = tmp();
  const noHostApp = { ...fs, existsSync: (p) => !/^\/Applications\/Antigravity( IDE)?\.app$/.test(p) && fs.existsSync(p) };
  try {
    fs.mkdirSync(j(home, '.gemini', 'antigravity-cli'), { recursive: true });
    for (const platform of ['darwin', 'win32']) {
      const out = runDoctor(home, {
        platform,
        fsx: noHostApp,
        exec: true,
        run: () => ({ ok: false, failed: false, status: 0x8A150014, out: '' }),
      });
      const ideRow = out.rows.find((r) => r.item === 'antigravity ide');
      const appRow = out.rows.find((r) => r.item === 'antigravity app');
      assert.ok(ideRow, `${platform}: ide row present`);
      // #712: the separate agent app gets no row when it is absent and has no config of its own.
      assert.equal(appRow, undefined, `${platform}: no app row`);
      assert.match(ideRow.detail, /not installed/);
      assert.doesNotMatch(ideRow.detail, /config found|antigravity-cli/);
    }

    fs.mkdirSync(j(home, '.gemini', 'antigravity-ide'), { recursive: true });
    const withIde = runDoctor(home, {
      platform: 'win32',
      fsx: noHostApp,
      exec: true,
      run: () => ({ ok: false, failed: false, status: 0x8A150014, out: '' }),
    });
    const ideRow = withIde.rows.find((r) => r.item === 'antigravity ide');
    const appRow = withIde.rows.find((r) => r.item === 'antigravity app');
    assert.match(ideRow.detail, /config found: antigravity-ide/);
    assert.doesNotMatch(ideRow.detail, /antigravity-cli/);
    assert.equal(appRow, undefined);

    const winPresent = runDoctor(home, {
      platform: 'win32',
      fsx: noHostApp,
      exec: true,
      run: (argv) => (argv[0] === 'winget' && argv.includes('Google.AntigravityIDE')
        ? { ok: true, out: 'Name ID Version\nAntigravity IDE Google.AntigravityIDE 1.0.0\n' }
        : { ok: false, failed: false, status: 0x8A150014, out: '' }),
    });
    assert.equal(winPresent.rows.find((r) => r.item === 'antigravity ide').status, 'ok');
    // The real-PC report (#712): IDE installed, agent app never used -> one row, no contradicting note.
    assert.deepEqual(winPresent.rows.filter((r) => r.item.startsWith('antigravity ')).map((r) => r.item), ['antigravity ide']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('agy self-update newer than pin is ok, never a failure, and never downgraded', () => {
  const pin = PINS['antigravity-cli-win'].version;
  assert.equal(pin, '1.5.30');

  const newer = planHarnesses({
    update: true,
    platform: 'win32',
    arch: 'x64',
    saved: { antigravity: { owner: 'lean', source: 'zip', version: pin } },
    installed: { antigravity: { owner: 'lean', source: 'zip', version: '1.5.31' } },
  });
  assert.equal(newer.commands.length, 0);
  assert.deepEqual(newer.notes, [`agy updated itself to 1.5.31 (newer than pin ${pin}): left as it is`]);

  const equal = planHarnesses({
    update: true,
    platform: 'win32',
    arch: 'x64',
    saved: { antigravity: { owner: 'lean', source: 'zip', version: pin } },
    installed: { antigravity: { owner: 'lean', source: 'zip', version: pin } },
  });
  assert.equal(equal.commands.length, 0);
  assert.equal(equal.notes.length, 0);

  const older = planHarnesses({
    update: true,
    platform: 'win32',
    arch: 'x64',
    saved: { antigravity: { owner: 'lean', source: 'zip', version: '1.5.1' } },
    installed: { antigravity: { owner: 'lean', source: 'zip', version: '1.5.1' } },
  });
  assert.equal(older.commands.length, 1);
  assert.equal(older.commands[0].harness, 'antigravity');
  assert.match(older.commands[0].desc, /^update Antigravity CLI/);

  const [docRow] = harnessDoctorRows(
    { antigravity: { owner: 'lean', source: 'zip', version: '1.5.31' } },
    PINS,
    new Set(['antigravity']),
    'win32',
  );
  assert.equal(docRow.status, 'ok');
  assert.equal(docRow.detail, `1.5.31, newer than the pin (${pin}): updated itself`);
});
