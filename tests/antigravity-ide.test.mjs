// Antigravity IDE folders and the VS Code extension are detected by existence only (#216). Temp HOME, no real agy.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { antigravityFootprint } from '../scripts/lib/system.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';

const j = path.join;
const tmp = () => fs.realpathSync(fs.mkdtempSync(j(os.tmpdir(), 'lean-agy-ide-')));
function seed(home) {
  for (const d of ['antigravity-ide', 'antigravity-cli', 'antigravity']) fs.mkdirSync(j(home, '.gemini', d), { recursive: true });
  fs.mkdirSync(j(home, '.vscode', 'extensions', 'google.google-antigravity-1.0.0'), { recursive: true });
  fs.mkdirSync(j(home, '.vscode', 'extensions', 'other.ext-1.0.0'), { recursive: true });
}
const names = (list) => list.map((f) => f.name);

test('footprint: empty HOME finds nothing, seeded HOME finds folders and the extension', () => {
  const home = tmp();
  assert.deepEqual(antigravityFootprint(home), []);
  seed(home);
  assert.deepEqual(names(antigravityFootprint(home)), ['antigravity-ide', 'antigravity-cli', 'antigravity (legacy)', 'vscode extension Google.google-antigravity']);
});

function doctorRows(home, opts = {}) {
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try { doctor({ home, state: null, exec: false, json: true, run: () => ({ ok: true, out: '' }), ...opts }); } finally { process.stdout.write = write; }
  return JSON.parse(out).rows;
}
// Only paths under the temp HOME exist, so a host App, IDE or admin file cannot change the result (#898).
const noHostApp = (home) => ({ ...fs, existsSync: (p) => String(p).startsWith(home) && fs.existsSync(p) });
const ide = (rows) => rows.find((r) => r.item === 'antigravity ide');
const appRow = (rows) => rows.find((r) => r.item === 'antigravity app');
const env = (home) => ({ LOCALAPPDATA: j(home, 'AppData', 'Local'), ProgramData: j(home, 'ProgramData') });

test('doctor: no rows without config; agy config alone gives none, and is never ok (#466)', () => {
  const home = tmp();
  fs.mkdirSync(j(home, '.gemini', 'antigravity-cli'), { recursive: true });
  for (const platform of ['darwin', 'win32', 'linux']) {
    const rows = doctorRows(home, { platform, env: env(home), fsx: noHostApp(home), exec: true, run: () => ({ ok: false, failed: false, status: 0x8A150014 }) });
    assert.equal(ide(rows), undefined, platform);
    assert.equal(appRow(rows), undefined, platform);
  }
});

test('doctor: App ok when installed; IDE footprint is only a note (#898)', () => {
  const home = tmp();
  seed(home);
  const rows = () => doctorRows(home, { platform: 'darwin', env: env(home), fsx: noHostApp(home) });
  assert.equal(appRow(rows()).status, 'note');
  assert.match(appRow(rows()).detail, /config found: antigravity \(legacy\).*--antigravity-app/);
  assert.equal(ide(rows()).status, 'note');
  assert.match(ide(rows()).detail, /antigravity-ide.*Google\.google-antigravity.*no longer manages the IDE/);
  fs.mkdirSync(j(home, 'Applications', 'Antigravity.app'), { recursive: true });
  assert.equal(appRow(rows()).status, 'ok');
  const home2 = tmp();
  seed(home2);
  const win = (run) => doctorRows(home2, { platform: 'win32', env: env(home2), fsx: noHostApp(home2), exec: true, run });
  assert.equal(appRow(win(() => ({ ok: true, out: '' }))).status, 'ok');
  assert.equal(appRow(win(() => ({ ok: false, failed: true }))).status, 'note');
});

test('doctor lists the Antigravity proxy and CA variables as set or not set, never values', () => {
  const keep = { ...process.env };
  for (const n of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_USE_SYSTEM_CA', 'http_proxy', 'https_proxy', 'no_proxy']) delete process.env[n];
  process.env.SSL_CERT_FILE = '/opt/x/ca-secret.pem';
  try {
    const net = doctorRows(tmp()).filter((r) => r.item === 'network env').map((r) => r.detail);
    assert.ok(net.includes('SSL_CERT_FILE=set'));
    for (const n of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA']) assert.ok(net.includes(`${n}=not set`), n);
    assert.equal(net.some((l) => l.includes('ca-secret')), false);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
  }
});
