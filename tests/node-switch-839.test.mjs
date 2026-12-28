// #839 round 4: --update --node <new> with context-mode on the old tool Node. The install on the new Node must run (the old copy
// on PATH must not skip it) while the old copy is removed, and its record carries the NEW Node's undo and env.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

function nodeSwitch() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-839-switch-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  // Stubs: ps/npx do nothing, and a context-mode on PATH is the old Node's copy.
  for (const n of ['ps', 'npx', 'context-mode']) fs.writeFileSync(path.join(bin, n), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const nvmDir = path.join(home, '.nvm');
  fs.mkdirSync(nvmDir, { recursive: true });
  fs.writeFileSync(path.join(nvmDir, 'nvm.sh'), '# stub\n');
  const nodes = {};
  for (const v of ['24.11.0', '24.15.0']) {
    const dir = path.join(nvmDir, 'versions', 'node', `v${v}`);
    const modules = path.join(dir, 'lib', 'node_modules');
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(modules, 'npm', 'bin'), { recursive: true });
    const node = path.join(dir, 'bin', 'node');
    fs.writeFileSync(node, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(modules, 'npm', 'bin', 'npm-cli.js'), '');
    nodes[v] = { dir, modules, node };
  }
  fs.mkdirSync(path.join(nodes['24.11.0'].modules, 'context-mode'), { recursive: true });
  fs.writeFileSync(path.join(nodes['24.11.0'].modules, 'context-mode', 'package.json'), JSON.stringify({ version: PINS['context-mode'].version }));
  const stateDir = path.join(home, '.config', 'lean-agents');
  fs.mkdirSync(stateDir, { recursive: true });
  const stateFile = path.join(stateDir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    version: '2.2.0', installedAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
    leanNode: { version: '24.11.0', path: nodes['24.11.0'].node }, pins: { 'context-mode': PINS['context-mode'].version },
    options: { agents: ['opencode-v2'], tools: ['context-mode'], privacy: 'standard', network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' }, terminals: [] },
    files: [],
    commands: [{ tool: 'context-mode', desc: 'install context-mode on Node 24.11.0', ok: true, owner: 'lean', env: { OLD_NODE_ENV: '1' },
      undo: [[nodes['24.11.0'].node, path.join(nodes['24.11.0'].modules, 'npm', 'bin', 'npm-cli.js'), 'uninstall', '-g', '--prefix', nodes['24.11.0'].dir, 'context-mode']] }],
  }));
  const env = hermeticEnv(home, { XDG_CONFIG_HOME: path.join(home, '.config'), NVM_DIR: nvmDir, npm_config_prefix: path.join(home, '.npm-global'), NPM_CONFIG_PREFIX: path.join(home, '.npm-global'), npm_config_cache: path.join(home, '.npm'), PATH: bin });
  const res = spawnSync(process.execPath, [LEAN, '--home', home, '--update', '--yes', '--verbose', '--node', '24.15.0'], { cwd: ROOT, encoding: 'utf8', env });
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  return { res, state, nodes };
}

const POSIX = { skip: process.platform === 'win32' && 'POSIX shell stubs' };

test('--node switch with the old context-mode on PATH installs on the new Node and removes the old copy, or neither', POSIX, () => {
  const { res, state } = nodeSwitch();
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  const installed = state.commands.some((c) => c.desc === 'install context-mode on Node 24.15.0' && c.ok);
  const removed = !state.commands.some((c) => c.desc === 'install context-mode on Node 24.11.0');
  assert.equal(installed, removed, `installed=${installed} removed=${removed}\n${res.stdout}`);
  assert.ok(installed, res.stdout);
});

test('the record of the install on the new Node carries the new Node\'s undo and env', POSIX, () => {
  const { res, state, nodes } = nodeSwitch();
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  const rec = state.commands.find((c) => c.desc === 'install context-mode on Node 24.15.0');
  assert.ok(rec, res.stdout);
  assert.ok(rec.undo[0].includes(nodes['24.15.0'].dir), JSON.stringify(rec.undo));
  assert.ok(!JSON.stringify(rec.undo).includes(nodes['24.11.0'].dir), JSON.stringify(rec.undo));
  assert.ok(!rec.env?.OLD_NODE_ENV, JSON.stringify(rec.env));
});
