// #877/#878: ownership next to an organization's Claude Code system package, and a lean-owned harness past its pin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectHarnesses, harnessDoctorRows } from '../scripts/lib/harness.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { PINS } from '../scripts/lib/pins.mjs';

const ORG = 'C:\\Program Files\\ClaudeCode\\claude.exe';
const HOME = 'C:\\Profiles\\employee';
const LOCAL = path.win32.join(HOME, '.local', 'bin', 'claude.exe');
const OLD_LOCAL = path.win32.join(HOME, '.local', 'bin', 'old', 'claude.exe');
const MANAGED = 'C:\\Program Files\\ClaudeCode\\managed-settings.json';
const ORG_DETAIL = '2.1.345, yours: managed by your organization (system install); lean keeps managing ~/.claude';

// A Windows profile where `where.exe claude` finds the organization copy first, both copies are present, and the local
// managed-settings.json is present or was deleted by the organization's installer (source managed vs native).
// --doctor asks the harness binary for --version directly (quiet) and where.exe through run, so the stub stands in for both.
function winProbe({ managed, version = '2.1.345' }) {
  const q = (argv) => {
    if (/where\.exe$/i.test(String(argv[0]))) return argv[1] === 'claude' ? { ok: true, out: `${ORG}\r\n${LOCAL}\r\n` } : { ok: false, out: '' };
    if (argv[0] === ORG && argv.at(-1) === '--version') return { ok: true, out: `${version} (Claude Code)\r\n` };
    return { ok: false, out: '' };
  };
  const files = new Set([ORG, LOCAL, ...(managed ? [MANAGED] : [])]);
  return { q, exists: (file) => files.has(file) };
}

const state = (harnesses) => ({
  version: '2.7.0', installedAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z', pins: {},
  options: { agents: ['claude'], tools: [], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
  files: [], commands: [], harnesses,
});

function runDoctor(home, opts) {
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    doctor({ home, nodeVersion: process.versions.node, json: true, run: () => ({ ok: false, out: '' }), ...opts });
  } finally {
    process.stdout.write = write;
  }
  return JSON.parse(out);
}

test('#878: a lean record survives a managed -> native switch at the same path, case-insensitive on win32', () => {
  const local = LOCAL;
  const q = (argv) => (/where\.exe$/i.test(argv[0]) ? { ok: true, out: `${local}\r\n` } : { ok: true, out: '2.1.345 (Claude Code)\r\n' });
  const files = new Set([local]);
  const run = (saved) => detectHarnesses({ home: HOME, platform: 'win32', env: {}, q, exists: (f) => files.has(f), state: saved, system: true }).claude;
  const lean = { owner: 'lean', source: 'managed', path: local, version: '2.1.345' };
  const switched = run({ claude: lean });
  assert.equal(switched.source, 'native');
  assert.equal(switched.owner, 'lean');
  assert.equal(run({ claude: { ...lean, path: local.toUpperCase() } }).owner, 'lean');
  // A native record switched the other way keeps it too.
  assert.equal(run({ claude: { owner: 'lean', source: 'native', path: local } }).owner, 'lean');
  // Another path is not the same copy.
  assert.equal(run({ claude: { ...lean, path: OLD_LOCAL } }).owner, 'yours');
  // A different source is still a different copy (unchanged).
  assert.equal(run({ claude: { ...lean, source: 'npm' } }).owner, 'yours');
});

test('#877: the organization Claude Code system package stays yours and --doctor says why, text and json', () => {
  const home = os.homedir();
  const found = detectHarnesses({ home, platform: 'win32', env: {}, ...winProbe({ managed: true }), system: true }).claude;
  assert.equal(found.path, ORG);
  assert.equal(found.org, true);
  assert.equal(found.owner, 'yours');
  // The per-user copy at ~/.local/bin stays lean's and is not the organization's.
  const own = detectHarnesses({ home: HOME, platform: 'win32', env: {}, ...winProbe({ managed: false }), state: { claude: { owner: 'lean', source: 'native', path: ORG } }, system: false }).claude;
  assert.equal(own.path, LOCAL);
  assert.equal(own.org, undefined);
  assert.equal(own.owner, 'lean');

  // A record lean made for the per-user copy when the organization's package later took the PATH: still yours, with the
  // reason, whether or not the local managed-settings.json is still there.
  for (const managed of [true, false]) {
    const probe = winProbe({ managed });
    // The organization's copy is the one PATH runs, so lean leaves it yours.
    const rows = harnessDoctorRows({ claude: detectHarnesses({ home, platform: 'win32', env: {}, ...probe, system: true }).claude }, PINS, new Set(['claude']), 'win32', home);
    assert.deepEqual(rows.find((r) => r.item === 'claude'), { item: 'claude', status: 'note', detail: ORG_DETAIL }, `managed-settings.json present: ${managed}`);
  }
  // Same finding through --doctor: its harness detection reads the same probe and records the row (collect is the row list).
  const text = [];
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    const probe = winProbe({ managed: false });
    doctor({ home, platform: 'win32', exec: true, noMcp: true, collect: text, state: state({}), cwd: 'C:\\work', fsx: { ...fs, existsSync: probe.exists }, run: probe.q });
  } finally { process.stdout.write = write; }
  const claude = text.find((x) => x.item === 'claude');
  assert.equal(claude.detail, ORG_DETAIL);
});

test('#877: --doctor says a lean-owned harness newer than its pin updated itself, text and json', () => {
  const pin = PINS['claude-code'].version;
  const newer = { version: '2.1.400', path: 'claude', source: 'native', owner: 'lean' };
  const rows = harnessDoctorRows({ claude: newer }, PINS, new Set(['claude']), 'win32');
  assert.deepEqual(rows.map((r) => [r.status, r.detail]), [['ok', `2.1.400, newer than the pin (${pin}): updated itself`]]);
  // Same version, older version and a user-owned copy keep the plain row.
  assert.match(harnessDoctorRows({ claude: { ...newer, version: pin } }, PINS, new Set(), 'win32')[0].detail, new RegExp(`CI tested ${pin} \\(same\\)`));
  assert.match(harnessDoctorRows({ claude: { ...newer, version: '2.1.300' } }, PINS, new Set(), 'win32')[0].detail, new RegExp(`CI tested ${pin} \\(older\\)`));
  assert.match(harnessDoctorRows({ claude: { ...newer, owner: 'yours' } }, PINS, new Set(), 'win32')[0].detail, new RegExp(`CI tested ${pin} \\(newer\\)`));

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-877-updated-'));
  try {
    // win32 detection only accepts .exe hits from where.exe and probes the user copy at ~/.local/bin/claude.exe.
    const local = path.join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, '#!/bin/sh\necho 2.1.400\n');
    fs.chmodSync(local, 0o755);
    let out = '';
    // The probe finds the copy through which (win32: where.exe) and asks it for --version; the row says it updated itself.
    const finder = process.platform === 'win32' ? /^where\.exe$/i : /^which$/;
    const q = (argv) => (finder.test(String(argv[0]).split(/[\\/]/).at(-1)) && ['claude', 'claude.exe'].includes(argv[1]) ? { ok: true, out: `${local}\n` }
      : argv[0] === local && argv.at(-1) === '--version' ? { ok: true, out: '2.1.400 (Claude Code)\n' } : { ok: false, out: '' });
    const write = process.stdout.write;
    process.stdout.write = (s) => { out += s; return true; };
    try {
      doctor({ home, exec: true, json: true, state: state({ claude: { owner: 'lean', source: 'native', path: local, version: pin } }), fsx: { ...fs, existsSync: (f) => f === local }, run: q });
    } finally { process.stdout.write = write; }
    const dbg = detectHarnesses({ home, platform: process.platform, env: {}, q, exists: (f) => f === local, system: true });
    assert.fail(`DBG home=${home} local=${local} q=${JSON.stringify(q([process.platform === 'win32' ? 'C:/Windows/System32/where.exe' : 'which', 'claude']))} det=${JSON.stringify(dbg)} state=${JSON.stringify(JSON.parse(out).harnesses)}`);
    const row = JSON.parse(out).rows.find((x) => x.item === 'claude');
    assert.equal(row.status, 'ok');
    assert.equal(row.detail, `2.1.400, newer than the pin (${pin}): updated itself`);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
