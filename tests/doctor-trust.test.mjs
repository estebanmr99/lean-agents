// Doctor network trust rows: per-CLI and per-IDE extension service trust sources, redaction, and failure classes (#565).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { classifyProbeFailure, trustRows } from '../scripts/lib/trust.mjs';
import { preset } from '../scripts/lib/network.mjs';

function makeTempHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-trust-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeVscodeSettings(home, platform, data, edition = 'Code') {
  const userDir = platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', edition, 'User')
    : path.join(home, 'AppData', 'Roaming', edition, 'User');
  fs.mkdirSync(userDir, { recursive: true });
  const file = path.join(userDir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

function runDoctorRows(opts) {
  const rows = [];
  doctor({ exec: false, collect: rows, ...opts });
  return rows;
}

test('emits one trust row per CLI and per known IDE extension service with model-listing note', (t) => {
  const home = makeTempHome(t);
  const rows = runDoctorRows({ home, state: null, env: {}, platform: 'darwin' });
  const trust = rows.filter((r) => r.item.startsWith('network trust ('));
  const items = trust.map((r) => r.item);

  for (const want of [
    'network trust (claude CLI)',
    'network trust (opencode-v2 CLI)',
    'network trust (antigravity CLI)',
    'network trust (cursor CLI)',
    'network trust (antigravity extension)',
    'network trust (antigravity background server)',
    'network trust (vscode-copilot extension)',
  ]) {
    assert.ok(items.includes(want), `missing row: ${want}`);
  }

  for (const row of trust) {
    assert.match(row.detail, /model listing.*not an inference check/i, `missing disclaimer on ${row.item}`);
  }
});

test('reports trust source and set / not set / file exists for env CA, PEM setting, and system trust', (t) => {
  const home = makeTempHome(t);
  const existingCa = path.join(home, 'corp-root.pem');
  const missingCa = path.join(home, 'missing-ca.pem');
  const extPem = path.join(home, 'antigravity-ext.pem');
  fs.writeFileSync(existingCa, '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----\n');
  fs.writeFileSync(extPem, '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----\n');

  writeVscodeSettings(home, 'win32', {
    'antigravity.caCertificates': extPem,
    'http.systemCertificates': true,
    'http.proxy': 'http://proxy.internal:8080',
  });

  const env = {
    HTTPS_PROXY: 'http://proxy.internal:8080',
    NODE_EXTRA_CA_CERTS: existingCa,
    SSL_CERT_FILE: missingCa,
    NODE_USE_SYSTEM_CA: '1',
  };

  const rows = runDoctorRows({ home, state: null, env, platform: 'win32' });
  const byItem = Object.fromEntries(rows.map((r) => [r.item, r]));

  assert.match(byItem['network trust (claude CLI)'].detail, /trust: env CA/);
  assert.match(byItem['network trust (claude CLI)'].detail, /NODE_EXTRA_CA_CERTS=set \(file exists\)/);
  assert.match(byItem['network trust (claude CLI)'].detail, /SSL_CERT_FILE=set \(file missing\)/);
  assert.match(byItem['network trust (claude CLI)'].detail, /NODE_USE_SYSTEM_CA=set/);
  assert.match(byItem['network trust (claude CLI)'].detail, /proxy env=set/);

  assert.match(byItem['network trust (antigravity extension)'].detail, /trust: PEM setting/);
  assert.match(byItem['network trust (antigravity extension)'].detail, /antigravity\.caCertificates=set \(file exists\)/);
  assert.match(byItem['network trust (antigravity extension)'].detail, /http\.proxy=set/);

  assert.match(byItem['network trust (antigravity background server)'].detail, /trust: system/);
  assert.match(byItem['network trust (antigravity background server)'].detail, /reported by the vendor: uses system trust, not the extension PEM setting; lean-agents does not verify this/);
  assert.match(byItem['network trust (antigravity background server)'].detail, /proxy env=set/);

  assert.match(byItem['network trust (vscode-copilot extension)'].detail, /trust: system \+ env CA/);
  assert.match(byItem['network trust (vscode-copilot extension)'].detail, /http\.systemCertificates=set/);
  assert.match(byItem['network trust (vscode-copilot extension)'].detail, /NODE_EXTRA_CA_CERTS=set \(file exists\)/);
  assert.match(byItem['network trust (vscode-copilot extension)'].detail, /http\.proxy=set/);
});

test('marks missing PEM file as note without printing its path', (t) => {
  const home = makeTempHome(t);
  const missingPem = path.join(home, 'secret-missing-cert-777.pem');
  writeVscodeSettings(home, 'darwin', {
    'antigravity.caCertificates': missingPem,
  });

  const rows = trustRows({ home, env: {}, platform: 'darwin' });
  const ext = rows.find((r) => r.item === 'network trust (antigravity extension)');
  assert.equal(ext.status, 'note');
  assert.match(ext.detail, /antigravity\.caCertificates=set \(file missing\)/);
  assert.equal(ext.detail.includes('secret-missing-cert-777'), false);
});

test('never prints env or settings values (secrets absent from doctor output)', (t) => {
  const home = makeTempHome(t);
  const secretToken = 's3cr3t-p4ssw0rd-val-98765'; // gitleaks:allow (fake fixture: the test asserts it is never printed)
  const secretHost = 'corp-proxy-secret-host.internal';
  const secretPemName = 'ultra-secret-ca-bundle-555.pem';
  const pemPath = path.join(home, secretPemName);
  fs.writeFileSync(pemPath, 'FAKE');

  writeVscodeSettings(home, 'darwin', {
    'antigravity.caCertificates': pemPath,
    'http.proxy': `http://alice:${secretToken}@${secretHost}:8080`,
    'http.proxyAuthorization': `Basic ${secretToken}`,
  });

  const env = {
    HTTP_PROXY: `http://bob:${secretToken}@${secretHost}:3128`,
    HTTPS_PROXY: `https://bob:${secretToken}@${secretHost}:3128`,
    NO_PROXY: `localhost,127.0.0.1,::1,${secretHost}`,
    NODE_EXTRA_CA_CERTS: pemPath,
    SSL_CERT_FILE: path.join(home, 'another-secret-ssl-file.pem'),
  };

  const rows = runDoctorRows({ home, state: null, env, platform: 'darwin' });
  const serialized = JSON.stringify(rows);

  for (const forbidden of [secretToken, secretHost, secretPemName, 'another-secret-ssl-file']) {
    assert.equal(serialized.includes(forbidden), false, `leaked secret value: ${forbidden}`);
  }
});

test('classifyProbeFailure maps DNS, TLS, proxy auth, and HTTP status and redacts details', () => {
  const fakeCreds = ['u', 'p'].join(':');
  assert.equal(
    classifyProbeFailure('Error: getaddrinfo ENOTFOUND api.secret-internal.example.com'),
    'DNS',
  );
  assert.equal(
    classifyProbeFailure(`FetchError: unable to verify the first certificate (SELF_SIGNED_CERT_IN_CHAIN) for https://${fakeCreds}@secret.internal`),
    'TLS',
  );
  assert.equal(
    classifyProbeFailure('x509: certificate signed by unknown authority'),
    'TLS',
  );
  assert.equal(
    classifyProbeFailure(`HTTP/1.1 407 Proxy Authentication Required from http://${fakeCreds}@proxy.internal:8080`),
    'proxy auth',
  );
  assert.equal(
    classifyProbeFailure('Request failed with HTTP 502 Bad Gateway at https://secret.internal/v1/models'),
    'HTTP status 502',
  );
  assert.equal(
    classifyProbeFailure('status code: 403 Forbidden'),
    'HTTP status 403',
  );
  assert.equal(
    classifyProbeFailure('command not found: agy'),
    null,
  );
  assert.equal(classifyProbeFailure(''), null);
});

test('existing failed probe attaches only redacted failure class to the matching CLI row with no extra calls', (t) => {
  const home = makeTempHome(t);
  const secretHost = 'secret-gateway.corp.internal';
  const calls = [];
  const run = (argv) => {
    calls.push(argv);
    if (argv[0] === 'claude' && argv[1] === 'mcp') {
      return { ok: false, failed: false, status: 1, out: `Error: SELF_SIGNED_CERT_IN_CHAIN connecting to https://u:s3cr3t@${secretHost}` };
    }
    if (argv[0] === 'agy' && argv[1] === 'mcp') {
      return { ok: false, failed: false, status: 1, out: `HTTP/1.1 407 Proxy Authentication Required via http://u:s3cr3t@${secretHost}:8080` };
    }
    return { ok: true, failed: false, status: 0, out: 'ok' };
  };

  const state = {
    version: '0',
    commands: [],
    files: [],
    options: { agents: ['claude', 'antigravity'], tools: ['serena'], privacy: 'standard', network: preset('on') },
  };

  const rows = [];
  doctor({ home, state, exec: true, run, env: {}, platform: 'darwin', collect: rows });

  const claudeRow = rows.find((r) => r.item === 'network trust (claude CLI)');
  const agyRow = rows.find((r) => r.item === 'network trust (antigravity CLI)');

  assert.equal(claudeRow.status, 'note');
  assert.match(claudeRow.detail, /last probe failed: TLS/);
  assert.equal(claudeRow.detail.includes(secretHost), false);
  assert.equal(claudeRow.detail.includes('s3cr3t'), false);

  assert.equal(agyRow.status, 'note');
  assert.match(agyRow.detail, /last probe failed: proxy auth/);
  assert.equal(agyRow.detail.includes(secretHost), false);
  assert.equal(agyRow.detail.includes('s3cr3t'), false);

  // No new network calls (e.g. curl/models/fetch) were added by trust rows.
  assert.equal(calls.some((argv) => argv.includes('models') || argv[0] === 'curl'), false);
});

test('reads antigravity.caCertificates from Antigravity user-data dir on macOS and win32 with APPDATA', (t) => {
  const macHome = makeTempHome(t);
  const macPem = path.join(macHome, 'ag-mac.pem');
  fs.writeFileSync(macPem, 'FAKE');
  writeVscodeSettings(macHome, 'darwin', { 'antigravity.caCertificates': macPem }, 'Antigravity');

  const macRows = trustRows({ home: macHome, env: {}, platform: 'darwin' });
  const macExt = macRows.find((r) => r.item === 'network trust (antigravity extension)');
  assert.equal(macExt.status, 'ok');
  assert.match(macExt.detail, /antigravity\.caCertificates=set \(file exists\)/);

  const winHome = makeTempHome(t);
  const appData = path.join(winHome, 'CustomAppData');
  const winPem = path.join(winHome, 'ag-win.pem');
  fs.writeFileSync(winPem, 'FAKE');
  const agUserDir = path.join(appData, 'Antigravity', 'User');
  fs.mkdirSync(agUserDir, { recursive: true });
  fs.writeFileSync(path.join(agUserDir, 'settings.json'), JSON.stringify({ 'antigravity.caCertificates': winPem }));

  const winRows = trustRows({ home: winHome, env: { APPDATA: appData }, platform: 'win32' });
  const winExt = winRows.find((r) => r.item === 'network trust (antigravity extension)');
  assert.equal(winExt.status, 'ok');
  assert.match(winExt.detail, /antigravity\.caCertificates=set \(file exists\)/);
  assert.equal(winExt.detail.includes('ag-win.pem'), false);
});

test('does not attribute bare agent binary failures to cursor CLI', (t) => {
  const home = makeTempHome(t);
  const rows = trustRows({
    home,
    env: {},
    platform: 'darwin',
    probes: [
      { argv: ['agent', '--version'], result: { ok: false, out: 'Error: getaddrinfo ENOTFOUND example.invalid' } },
    ],
  });
  const cursorRow = rows.find((r) => r.item === 'network trust (cursor CLI)');
  assert.equal(cursorRow.status, 'ok');
  assert.doesNotMatch(cursorRow.detail, /last probe failed/);
});

