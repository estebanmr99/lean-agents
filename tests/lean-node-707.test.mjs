// Regression tests for #707 items 3, 4, 5: one leanNode, --node <version>, --update never reinstalls on Node switch, doctor rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-707-node-'));
  try {
    return fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function makeFakeNvm(home, versions) {
  const nvmDir = path.join(home, '.nvm');
  fs.mkdirSync(nvmDir, { recursive: true });
  fs.writeFileSync(path.join(nvmDir, 'nvm.sh'), '# stub\n');
  const win = process.platform === 'win32';
  const nodes = {};
  for (const v of versions) {
    const dir = win ? path.join(nvmDir, `v${v}`) : path.join(nvmDir, 'versions', 'node', `v${v}`);
    const binDir = win ? dir : path.join(dir, 'bin');
    const modules = win ? path.join(dir, 'node_modules') : path.join(dir, 'lib', 'node_modules');
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(path.join(modules, 'npm', 'bin'), { recursive: true });
    const nodeBin = path.join(binDir, win ? 'node.exe' : 'node');
    // A real stub: the engine runs `node --version`, and an empty file answers nothing.
    fs.writeFileSync(nodeBin, win ? `@echo v${v}\r\n` : `#!/bin/sh\necho "v${v}"\n`);
    fs.chmodSync(nodeBin, 0o755);
    fs.writeFileSync(path.join(modules, 'npm', 'bin', 'npm-cli.js'), '');
    nodes[v] = { dir, binDir, modules, node: nodeBin };
  }
  return { nvmDir, nodes };
}

function runLean(home, args, extraEnv = {}) {
  const emptyBin = path.join(home, 'empty-bin');
  fs.mkdirSync(emptyBin, { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    NVM_DIR: '',
    DBG6: `${home}-dbg6.json`,
    PATH: `${emptyBin}${path.delimiter}${path.dirname(process.execPath)}`,
    ...extraEnv,
  };
  const r = spawnSync(process.execPath, [LEAN, '--home', home, ...args], { cwd: ROOT, encoding: 'utf8', env });
  if (env.DBG12) fs.writeFileSync(env.DBG12, String(r.stdout) + '\n--E--\n' + String(r.stderr));
  return r;
}

test('item 3: --help documents --node and --node validates missing or too-old versions', { skip: process.platform === 'win32' ? 'fake nvm via NVM_DIR (nvm-windows reads NVM_HOME)' : false }, () => {
  withTempHome((home) => {
    const help = runLean(home, ['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--node\s+<version>/);

    makeFakeNvm(home, ['20.0.0', '24.15.0']);
    const missing = runLean(home, ['--no-exec', '--dry-run', '--yes', '--agents', 'opencode-v2', '--node', '24.99.0']);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /not installed/i);

    const tooOld = runLean(home, ['--no-exec', '--dry-run', '--yes', '--agents', 'opencode-v2', '--node', '20.0.0']);
    assert.notEqual(tooOld.status, 0);
    assert.match(tooOld.stderr, /does not satisfy|24\.15\.0/i);
  });
});

test('item 3: --node <version> moves leanNode and plans removal of old Node tool copy', { skip: process.platform === 'win32' ? 'fake nvm via NVM_DIR (nvm-windows reads NVM_HOME)' : false }, () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    fs.writeFileSync(path.join(emptyBin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { nvmDir, nodes } = makeFakeNvm(home, ['24.11.0', '24.15.0']);
    const oldCtxPkg = path.join(nodes['24.11.0'].modules, 'context-mode', 'package.json');
    fs.mkdirSync(path.dirname(oldCtxPkg), { recursive: true });
    fs.writeFileSync(oldCtxPkg, JSON.stringify({ version: '2.1.7' }));

    const stateDir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      leanNode: { version: '24.11.0', path: nodes['24.11.0'].node },
      pins: { 'context-mode': '2.1.7' },
      options: { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [{
        tool: 'context-mode',
        owner: 'lean',
        desc: 'install context-mode on Node 24.11.0',
        ok: true,
        undo: [[nodes['24.11.0'].node, path.join(nodes['24.11.0'].modules, 'npm', 'bin', 'npm-cli.js'), 'uninstall', '-g', '--prefix', nodes['24.11.0'].dir, 'context-mode']],
      }],
    }));

    const res = runLean(home, ['--update', '--dry-run', '--json', '--yes', '--node', '24.15.0'], { NVM_DIR: nvmDir });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const plan = JSON.parse(res.stdout);
    assert.ok(plan.commands.some((c) => /install context-mode on Node 24\.15\.0/.test(c.desc)), 'installs context-mode on new Node');
    assert.ok(plan.commands.some((c) => /24\.11\.0/.test(c.desc) && c.run.some((argv) => argv.includes('uninstall'))), 'removes context-mode from old Node via recorded undo');
  });
});

test('item 4: state with leanNode 24.11.0 + context-mode installed there, active Node 24.15.0 -> --update --dry-run --no-exec plans no install', () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    fs.writeFileSync(path.join(emptyBin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { nvmDir, nodes } = makeFakeNvm(home, ['24.11.0', '24.15.0']);
    const ctxCli = path.join(nodes['24.11.0'].modules, 'context-mode', 'cli.mjs');
    fs.mkdirSync(path.dirname(ctxCli), { recursive: true });
    fs.writeFileSync(path.join(nodes['24.11.0'].modules, 'context-mode', 'package.json'), JSON.stringify({ version: '2.1.7' }));
    fs.writeFileSync(ctxCli, '');

    const stateDir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      leanNode: { version: '24.11.0', path: nodes['24.11.0'].node },
      pins: { 'context-mode': '2.1.7' },
      options: { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [{ tool: 'context-mode', desc: 'install context-mode on Node 24.11.0', ok: true, undo: [] }],
    }));

    const res = runLean(home, ['--update', '--dry-run', '--no-exec', '--json', '--yes'], {
      NVM_DIR: nvmDir,
      LEAN_AGENTS_NODE: TOOL_NODE,
    });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const plan = JSON.parse(res.stdout);
    assert.ok(!plan.commands.some((c) => /install context-mode/.test(c.desc)), 'no context-mode install planned');
  });
});

test('item 5: doctor shows lean Node row and warns on old lean-recorded npm copy on another Node', () => {
  withTempHome((home) => {
    const { nvmDir, nodes } = makeFakeNvm(home, ['22.20.0', '24.15.0']);
    const oldPkg = path.join(nodes['22.20.0'].modules, 'context-mode', 'package.json');
    fs.mkdirSync(path.dirname(oldPkg), { recursive: true });
    fs.writeFileSync(oldPkg, JSON.stringify({ version: '2.1.7' }));

    const state = {
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      leanNode: { version: '24.15.0', path: nodes['24.15.0'].node },
      pins: {},
      options: { agents: ['opencode-v2'], tools: ['context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [{
        tool: 'context-mode',
        desc: 'install context-mode on Node 22.20.0',
        ok: true,
        undo: [[nodes['22.20.0'].node, path.join(nodes['22.20.0'].modules, 'npm', 'bin', 'npm-cli.js'), 'uninstall', '-g', '--prefix', nodes['22.20.0'].dir, 'context-mode']],
      }],
    };
    const rows = [];
    doctor({ home, state, exec: false, nodeVersion: '24.15.0', env: { NVM_DIR: nvmDir }, collect: rows });
    const leanRow = rows.find((r) => r.item === 'lean Node');
    assert.ok(leanRow && leanRow.status === 'ok' && leanRow.detail.includes('24.15.0'), 'lean Node row present and ok');
    const oldRow = rows.find((r) => /context-mode 2\.1\.7 on Node 22\.20\.0 is an old lean-agents copy: run --update to remove it/.test(r.detail));
    assert.ok(oldRow && oldRow.status === 'changed', 'old lean-agents copy warning present');
  });
});

test('fix 3: after --node move, no install context-mode on Node <old> record remains in state.commands', { skip: process.platform === 'win32' ? 'POSIX shell stub' : false }, () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    fs.writeFileSync(path.join(emptyBin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { nvmDir, nodes } = makeFakeNvm(home, ['24.11.0', '24.15.0']);
    for (const v of ['24.11.0', '24.15.0']) {
      fs.writeFileSync(nodes[v].node, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      fs.chmodSync(nodes[v].node, 0o755);
    }
    const oldCtxPkg = path.join(nodes['24.11.0'].modules, 'context-mode', 'package.json');
    fs.mkdirSync(path.dirname(oldCtxPkg), { recursive: true });
    fs.writeFileSync(oldCtxPkg, JSON.stringify({ version: '2.1.7' }));

    const stateDir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(stateDir, { recursive: true });
    const stateFile = path.join(stateDir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      leanNode: { version: '24.11.0', path: nodes['24.11.0'].node },
      pins: { 'context-mode': '2.1.7' },
      options: { agents: ['opencode-v2'], tools: ['context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [{
        tool: 'context-mode',
        owner: 'lean',
        desc: 'install context-mode on Node 24.11.0',
        ok: true,
        undo: [[nodes['24.11.0'].node, path.join(nodes['24.11.0'].modules, 'npm', 'bin', 'npm-cli.js'), 'uninstall', '-g', '--prefix', nodes['24.11.0'].dir, 'context-mode']],
      }],
    }));

    const res = runLean(home, ['--update', '--yes', '--verbose', '--node', '24.15.0'], { NVM_DIR: nvmDir });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.commands.some((c) => c.desc === 'install context-mode on Node 24.11.0'), false, 'old Node install record dropped');
  });
});

test('round2 fix 4: --node keeps old Node copy when new install fails', { skip: process.platform === 'win32' ? 'POSIX shell stub' : false }, () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    fs.writeFileSync(path.join(emptyBin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { nvmDir, nodes } = makeFakeNvm(home, ['24.11.0', '24.15.0']);
    const rmLog = path.join(home, 'old-rm.log');
    fs.writeFileSync(nodes['24.11.0'].node, `#!/bin/sh\necho "$@" >> "${rmLog}"\nexit 0\n`, { mode: 0o755 });
    fs.chmodSync(nodes['24.11.0'].node, 0o755);
    fs.writeFileSync(nodes['24.15.0'].node, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    fs.chmodSync(nodes['24.15.0'].node, 0o755);

    const oldCtxPkg = path.join(nodes['24.11.0'].modules, 'context-mode', 'package.json');
    fs.mkdirSync(path.dirname(oldCtxPkg), { recursive: true });
    fs.writeFileSync(oldCtxPkg, JSON.stringify({ version: '2.1.7' }));

    const stateDir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(stateDir, { recursive: true });
    const stateFile = path.join(stateDir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      leanNode: { version: '24.11.0', path: nodes['24.11.0'].node },
      pins: { 'context-mode': '2.1.7' },
      options: { agents: ['opencode-v2'], tools: ['context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [{
        tool: 'context-mode',
        owner: 'lean',
        desc: 'install context-mode on Node 24.11.0',
        ok: true,
        undo: [[nodes['24.11.0'].node, path.join(nodes['24.11.0'].modules, 'npm', 'bin', 'npm-cli.js'), 'uninstall', '-g', '--prefix', nodes['24.11.0'].dir, 'context-mode']],
      }],
    }));

    const res = runLean(home, ['--update', '--yes', '--verbose', '--node', '24.15.0'], { NVM_DIR: nvmDir });
    assert.notEqual(res.status, 0);
    assert.equal(fs.existsSync(rmLog), false, 'old Node uninstall did not run after new install failed');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.commands.some((c) => c.desc === 'install context-mode on Node 24.11.0'), true, 'old Node install record kept');
  });
});

test('round2 fix 5: recorded leanNode 24.11.0 is not reused when context-mode needs >=24.15.0', { skip: process.platform === 'win32' ? 'fake nvm via NVM_DIR (nvm-windows reads NVM_HOME)' : false }, () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    fs.writeFileSync(path.join(emptyBin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { nvmDir, nodes } = makeFakeNvm(home, ['24.11.0', '24.15.0']);
    const stateDir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
      version: '2.2.0',
      installedAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      leanNode: { version: '24.11.0', path: nodes['24.11.0'].node },
      pins: { 'context-mode': '2.1.7' },
      options: { agents: ['opencode-v2'], tools: ['context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      commands: [],
    }));

    const res = runLean(home, ['--update', '--dry-run', '--json', '--yes'], {
      DBG12: '/private/var/folders/35/krtpldk90g92p30_n_mwtvrm0000gq/T/opencode/rm5out.txt',
      NVM_DIR: nvmDir,
      LEAN_AGENTS_NODE: '22.20.0',
    });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const plan = JSON.parse(res.stdout);
    assert.ok(plan.commands.some((c) => /install context-mode on Node 24\.15\.0/.test(c.desc)), 'selects 24.15.0 instead of reusing 24.11.0');
    assert.ok(!plan.commands.some((c) => /24\.11\.0/.test(c.desc)), 'does not reuse 24.11.0');
  });
});
