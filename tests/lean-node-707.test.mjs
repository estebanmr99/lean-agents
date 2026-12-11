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
    fs.writeFileSync(nodeBin, '');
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
    PATH: `${emptyBin}${path.delimiter}${path.dirname(process.execPath)}`,
    ...extraEnv,
  };
  return spawnSync(process.execPath, [LEAN, '--home', home, ...args], { cwd: ROOT, encoding: 'utf8', env });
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
    // #839: rtk is lean-owned. Without a `brew` on PATH that counts as "already at the pin", else the plan becomes a
    // required rtk install, which a --dry-run leaves out. This test is about context-mode's move, not about rtk.
    fs.writeFileSync(path.join(emptyBin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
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
    assert.ok(plan.commands.some((c) => /^install context-mode/.test(c.desc) && c.run.some((argv) => argv.some((x) => x.includes('v24.15.0')) && argv.includes('install'))), `installs context-mode on new Node: ${JSON.stringify(plan.commands.map((c) => [c.desc, c.run]))}`);
    assert.ok(plan.commands.some((c) => /24\.11\.0/.test(c.desc) && c.run.some((argv) => argv.includes('uninstall'))), 'removes context-mode from old Node via recorded undo');
  });
});

test('fix 5: --update on another Node keeps a context-mode copy lean-agents does not own (#839)', () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    fs.writeFileSync(path.join(emptyBin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(emptyBin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const { nvmDir, nodes } = makeFakeNvm(home, ['24.11.0', '24.15.0']);
    const ctxCli = path.join(nodes['24.11.0'].modules, 'context-mode', 'cli.mjs');
    fs.mkdirSync(path.dirname(ctxCli), { recursive: true });
    fs.writeFileSync(path.join(nodes['24.11.0'].modules, 'context-mode', 'package.json'), JSON.stringify({ version: '2.1.7' }));
    fs.writeFileSync(ctxCli, '');
    const stateDir = path.join(home, '.config', 'lean-agents');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
      version: '2.2.0', leanNode: { version: '24.11.0', path: nodes['24.11.0'].node },
      pins: { 'context-mode': '2.1.7' },
      options: { agents: ['opencode-v2'], tools: ['rtk', 'context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
      files: [],
      // A 2.6.0 record installed nothing lean-agents can take back: the copy on the old Node is the user's.
      commands: [{ tool: 'context-mode', desc: 'install context-mode on Node 24.11.0', ok: true, undo: [] }],
    }));

    const res = runLean(home, ['--update', '--dry-run', '--json', '--yes'], { NVM_DIR: nvmDir, LEAN_AGENTS_NODE: TOOL_NODE });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const plan = JSON.parse(res.stdout);
    // The active Node has no context-mode yet, so the plan installs one there (lean-agents owns it); it must not replace or
    // remove the copy on the old Node, which a 2.6.0 record cannot prove lean-agents installed.
    const install = plan.commands.find((c) => /^install context-mode/.test(c.desc));
    assert.ok(install, JSON.stringify(plan.commands.map((c) => c.desc)));
    assert.ok(!install.run.some((a) => a.includes('v24.11.0')), JSON.stringify(install.run));
    assert.ok(!plan.commands.some((c) => /remove context-mode/.test(c.desc)), JSON.stringify(plan.commands.map((c) => c.desc)));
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
      NVM_DIR: nvmDir,
      LEAN_AGENTS_NODE: '22.20.0',
    });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const plan = JSON.parse(res.stdout);
    // The step names the pin; the Node it installs on is in its argv.
    const cm = plan.commands.filter((c) => /^install context-mode/.test(c.desc));
    assert.ok(cm.some((c) => c.run.some((a) => a.some((x) => x.includes('v24.15.0')))), 'selects 24.15.0 instead of reusing 24.11.0');
    assert.ok(!cm.some((c) => c.run.some((a) => a.some((x) => x.includes('v24.11.0')))), 'does not reuse 24.11.0');
  });
});
