// VS Code's version comes from the install's package.json; `code --version` can start or hang the editor on Windows (#3, #10).
// Also: VS Code and VS Code Insiders are detected as separate harnesses, each with its own row (#2). Temp dirs only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vscodeInstallVersion } from '../scripts/lib/system.mjs';
import { detectHarnesses, harnessDoctorRows } from '../scripts/lib/harness.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-vscode-')));
const write = (file, version) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ name: 'code-oss', version })); };

test('macOS: the version is read from Contents/Resources/app/package.json', () => {
  const app = path.join(tmp(), 'Visual Studio Code.app');
  write(path.join(app, 'Contents', 'Resources', 'app', 'package.json'), '1.99.2');
  assert.equal(vscodeInstallVersion(path.join(app, 'Contents', 'Resources', 'app', 'bin', 'code'), 'darwin'), '1.99.2');
});

test('Windows: resources/app first, then a hash-named folder, never a folder whose name starts with _', () => {
  const root = path.join(tmp(), 'Microsoft VS Code');
  const bin = path.join(root, 'bin', 'code.cmd');
  write(path.join(root, '_staging', 'resources', 'app', 'package.json'), '0.0.1');
  assert.equal(vscodeInstallVersion(bin, 'win32'), null, 'staging folder ignored');
  write(path.join(root, 'abc123hash', 'resources', 'app', 'package.json'), '1.98.1');
  assert.equal(vscodeInstallVersion(bin, 'win32'), '1.98.1');
  write(path.join(root, 'resources', 'app', 'package.json'), '1.100.0');
  assert.equal(vscodeInstallVersion(bin, 'win32'), '1.100.0');
});

test('detection reads the version from package.json and never runs code --version', () => {
  const app = path.join(tmp(), 'Visual Studio Code.app');
  const bin = path.join(app, 'Contents', 'Resources', 'app', 'bin', 'code');
  write(path.join(app, 'Contents', 'Resources', 'app', 'package.json'), '1.99.2');
  const calls = [];
  const q = (argv) => {
    calls.push(argv);
    if (argv[0] === 'which' && argv[1] === 'code') return { ok: true, out: `${bin}\n` };
    return { ok: false, out: '' };
  };
  const got = detectHarnesses({ home: tmp(), platform: 'darwin', env: {}, q, exists: fs.existsSync, system: true });
  assert.equal(got.vscode.version, '1.99.2');
  assert.equal(calls.some((argv) => argv[0] === bin && argv.at(-1) === '--version'), false);
});

test('Linux with no install package.json: asks code --version; on macOS the probe never runs', () => {
  const bin = path.join(tmp(), 'usr', 'bin', 'code');
  let called = 0;
  const q = (argv) => {
    if (argv[0] === 'which' && argv[1] === 'code') return { ok: true, out: `${bin}\n` };
    if (argv[0] === bin && argv.at(-1) === '--version') { called += 1; return { ok: true, out: '1.99.0\ncommit' }; }
    return { ok: false, out: '' };
  };
  // Only the stub binary exists: the host's own VS Code install must not answer for it.
  const exists = (p) => p === bin;
  // Linux and no package.json anywhere: the fallback asks the binary.
  const linux = detectHarnesses({ home: tmp(), platform: 'linux', env: {}, q, exists, system: true });
  assert.equal(linux.vscode.version, '1.99.0');
  assert.equal(called, 1);
  // macOS: vscodeInstallVersion runs instead and the --version probe is never called.
  const before = called;
  detectHarnesses({ home: tmp(), platform: 'darwin', env: {}, q, exists, system: true });
  assert.equal(called, before, 'macOS does not run code --version');
});

test('VS Code and VS Code Insiders both present: two harnesses, two doctor rows', () => {
  const base = tmp();
  const stable = path.join(base, 'Visual Studio Code.app', 'Contents', 'Resources', 'app', 'bin', 'code');
  const insiders = path.join(base, 'Visual Studio Code - Insiders.app', 'Contents', 'Resources', 'app', 'bin', 'code-insiders');
  write(path.join(base, 'Visual Studio Code.app', 'Contents', 'Resources', 'app', 'package.json'), '1.99.2');
  write(path.join(base, 'Visual Studio Code - Insiders.app', 'Contents', 'Resources', 'app', 'package.json'), '1.100.0-insider');
  const q = (argv) => {
    if (argv[0] === 'which' && argv[1] === 'code') return { ok: true, out: `${stable}\n` };
    if (argv[0] === 'which' && argv[1] === 'code-insiders') return { ok: true, out: `${insiders}\n` };
    return { ok: false, out: '' };
  };
  const got = detectHarnesses({ home: base, platform: 'darwin', env: {}, q, exists: fs.existsSync, system: true });
  assert.equal(got.vscode.version, '1.99.2');
  assert.equal(got['vscode-insiders'].version, '1.100.0-insider');
  const items = harnessDoctorRows(got).map((r) => r.item);
  assert.ok(items.includes('vscode') && items.includes('vscode-insiders'));
});
