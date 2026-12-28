// Regression tests for #718: doctor and install false positives (VS Code Insiders, Warp/Orca owner).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { vscodeUserDir, vscodeUserDirs } from '../scripts/lib/adapters/vscode-copilot.mjs';

const j = path.join;
const tmp = () => fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-718-')));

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

const baseState = (options, commands = []) => ({
  version: '2.2.1', installedAt: '2026-12-07T00:00:00.000Z', updatedAt: '2026-12-07T00:00:00.000Z', pins: {},
  options: { agents: [], tools: [], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [], ...options },
  files: [], commands, harnesses: {},
});

test('#718: VS Code mcp.json goes only to the builds that exist', () => {
  const home = tmp();
  const stable = vscodeUserDir(home);
  const insiders = vscodeUserDir(home, 'Code - Insiders');
  assert.deepEqual(vscodeUserDirs(home), [stable]); // neither: stable, as before
  fs.mkdirSync(path.dirname(insiders), { recursive: true });
  assert.deepEqual(vscodeUserDirs(home), [insiders]); // Insiders only: no stray stable folder
  fs.mkdirSync(path.dirname(stable), { recursive: true });
  assert.deepEqual(vscodeUserDirs(home), [stable, insiders]);
});

test('#718: the Orca skill or Warp plugin alone does not make a user-installed app lean-owned', () => {
  const localAppData = path.win32.join('C:', 'Users', 'dev', 'AppData', 'Local');
  const apps = ['Warp', 'Orca'].map((a) => path.win32.join(localAppData, 'Programs', a).toLowerCase());
  const fsx = { ...fs, existsSync: (p) => apps.includes(String(p).replace(/\//g, '\\').toLowerCase()) };
  const env = { LOCALAPPDATA: localAppData, LEAN_AGENTS_APP_VERSIONS: JSON.stringify({ warp: '1.0.0', orca: '1.4.280' }) };
  const state = baseState({ agents: ['claude'], terminals: ['warp', 'orca'], installTerminals: [] }, [
    { desc: 'Warp Claude plugin', ok: true, tool: 'warp', harness: 'warp' },
    { desc: 'Orca CLI skill', ok: true, tool: 'orca', harness: 'orca' },
  ]);
  // App detection needs system mode (home === os.homedir()), as in doctor-apps-705; fs.existsSync is stubbed, nothing is written.
  const got = runDoctor(os.homedir(), { platform: 'win32', exec: true, fsx, env, state });
  assert.equal(got.harnesses.warp.owner, 'yours');
  assert.equal(got.harnesses.orca.owner, 'yours');
});

test('#718: VS Code Insiders installed after the last run satisfies vscode-copilot', () => {
  const base = tmp();
  const app = j(base, 'Applications', 'Visual Studio Code - Insiders.app', 'Contents', 'Resources', 'app');
  fs.mkdirSync(j(app, 'bin'), { recursive: true });
  fs.writeFileSync(j(app, 'package.json'), JSON.stringify({ version: '1.100.0-insider' }));
  const bin = j(app, 'bin', 'code-insiders');
  fs.writeFileSync(bin, '');
  const got = runDoctor(base, { platform: 'darwin', exec: true, state: baseState({ agents: ['vscode-copilot'] }) });
  assert.ok(got.harnesses['vscode-insiders']?.version, 'Insiders detected');
  assert.notEqual(got.rows.find((r) => r.item === 'vscode')?.status, 'error');
});
