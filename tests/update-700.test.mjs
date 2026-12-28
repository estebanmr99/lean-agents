// --update fixes (#700): a moved npx pin needs no prereq step, a tool left as it is keeps its old pin, a removed tool's
// env key is reverted only while unchanged, an OpenCode value lean wrote is upgraded, and the rtk advice follows the path.
// Stub npx and claude on PATH; temp HOMEs only.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as pins from '../scripts/lib/pins.mjs';
import { applyJsonEdits } from '../scripts/lib/fsops.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'update-700-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  // npx and claude succeed; `claude mcp get <name>` also succeeds, so an MCP server counts as already there.
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx.cmd'), '@echo off\r\nexit /b 0\r\n');
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude.cmd'), '@echo off\r\nexit /b 0\r\n');
  return { home, bin };
}
const run = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--no-core', '--no-bun', '--no-gh', ...args], {
  encoding: 'utf8', timeout: 180000,
  env: hermeticEnv(s.home, { PATH: s.bin, LEAN_AGENTS_NODE: process.execPath }),
});
const install = (s, tools) => run(s, ['--agents', 'claude', '--tools', tools]);
const update = (s) => run(s, ['--update']);
const stateFile = (s) => path.join(s.home, '.config', 'lean-agents', 'state.json');
const readState = (s) => JSON.parse(fs.readFileSync(stateFile(s), 'utf8'));
const writeState = (s, st) => fs.writeFileSync(stateFile(s), `${JSON.stringify(st, null, 2)}\n`);
const setPin = (s, key, version) => { const st = readState(s); st.pins[key] = version; writeState(s, st); };

test('#1 a moved npx pin adds no "npx is missing" step and the update exits 0', () => {
  const s = sandbox();
  try {
    const a = install(s, 'caveman');
    assert.equal(a.status, 0, a.stdout + a.stderr);
    setPin(s, 'caveman', '0.0.1');
    const u = update(s);
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.doesNotMatch(u.stdout, /npx is missing/);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('#7 a tool left as it is keeps its old pin in state.json', () => {
  const s = sandbox();
  try {
    // #923: Serena's Claude Code server (`claude mcp get` succeeds, so it is already there) with a Serena and uvx of the user's;
    // the Playwright MCP tool this test used is gone.
    fs.writeFileSync(path.join(s.bin, 'uvx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(s.bin, 'uvx.cmd'), '@echo off\r\nexit /b 0\r\n');
    fs.mkdirSync(path.join(s.home, '.local', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(s.home, '.local', 'bin', process.platform === 'win32' ? 'serena.exe' : 'serena'), '');
    const a = install(s, 'serena');
    assert.equal(a.status, 0, a.stdout + a.stderr);
    setPin(s, 'serena', 'v0.0.1');
    const u = update(s);
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.match(u.stdout, /left as it is; lean-agents did not install it/);
    assert.equal(readState(s).pins.serena, 'v0.0.1');
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('#9 a removed tool is named, and its env key is reverted only while the value is still ours', () => {
  for (const [value, kept] of [['1', false], ['2', true]]) {
    const s = sandbox();
    try {
      const a = install(s, 'caveman');
      assert.equal(a.status, 0, a.stdout + a.stderr);
      const settings = path.join(s.home, '.claude', 'settings.json');
      fs.mkdirSync(path.dirname(settings), { recursive: true });
      fs.writeFileSync(settings, JSON.stringify({ env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: value } }, null, 2));
      const st = readState(s);
      st.options.tools.push('code-mode');
      st.files.push({ path: settings, kind: 'json', hash: 'x', applied: [{ mode: 'set', path: ['env', 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE'], value: '1' }] });
      writeState(s, st);
      const u = update(s);
      assert.equal(u.status, 0, u.stdout + u.stderr);
      assert.match(u.stdout, /code-mode was removed in 2\.0: removing its settings/);
      const env = JSON.parse(fs.readFileSync(settings, 'utf8')).env;
      if (kept) assert.equal(env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, value);
      else assert.equal(env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, undefined);
    } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
  }
});

test('#8 an OpenCode value lean wrote is upgraded; a value the user changed is kept', () => {
  const owned = [{ mode: 'setIfAbsent', path: ['mcp', 'playwright'], value: { type: 'local', command: ['npx', '-y', '@playwright/mcp@0.0.83'] } }];
  const edit = { mode: 'setIfAbsent', path: ['mcp', 'playwright'], value: { type: 'local', command: ['npx', '-y', '@playwright/mcp@0.0.84'] } };
  const ours = JSON.stringify({ mcp: { playwright: { type: 'local', command: ['npx', '-y', '@playwright/mcp@0.0.83'] } } });
  const up = applyJsonEdits(ours, [edit], owned);
  assert.match(up.text, /@playwright\/mcp@0\.0\.84/);
  assert.equal(up.kept.length, 0);

  const theirs = JSON.stringify({ mcp: { playwright: { type: 'local', command: ['npx', '-y', '@playwright/mcp@0.0.99'] } } });
  const kept = applyJsonEdits(theirs, [edit], owned);
  assert.match(kept.text, /@playwright\/mcp@0\.0\.99/);
  assert.equal(kept.kept.length, 1);
});

test('#5 rtk advice follows the resolved path, not the package manager', () => {
  const pin = pins.PINS.rtk.version;
  const winget = pins.rtkUpdateAdvice('D:\\AppData\\Local\\Microsoft\\WinGet\\Links\\rtk.exe', { localAppData: 'D:\\AppData\\Local' });
  assert.equal(winget, 'winget upgrade --id rtk-ai.rtk -e');
  assert.equal(pins.rtkUpdateAdvice('/opt/homebrew/bin/rtk'), 'brew upgrade rtk');
  assert.equal(pins.rtkUpdateAdvice('/usr/local/Cellar/rtk/1.2.1/bin/rtk'), 'brew upgrade rtk');
  const other = pins.rtkUpdateAdvice('C:\\tools\\rtk.exe', { localAppData: 'D:\\AppData\\Local' });
  assert.equal(other, `replace C:\\tools\\rtk.exe with rtk ${pin} from https://github.com/rtk-ai/rtk/releases`);
  assert.equal(pins.rtkUpdateAdvice('/opt/tools/rtk'), `replace /opt/tools/rtk with rtk ${pin} from https://github.com/rtk-ai/rtk/releases`);
});

test('#7 a step recorded under another Node version counts as ours', () => {
  assert.equal(pins.isSameStep('install context-mode on Node 22.20.0', 'install context-mode on Node 24.15.0'), true);
  assert.equal(pins.isSameStep('install context-mode on Node 22.20.0', 'install rtk'), false);
  assert.equal(pins.isSameStep('install rtk', 'install rtk'), true);
});

test('#7 doctor warns when the installed context-mode is behind its pin, and says "pins match" only when it matches', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'update-700-doc-'));
  try {
    const nvm = path.join(home, '.nvm');
    fs.mkdirSync(nvm, { recursive: true });
    fs.writeFileSync(path.join(nvm, 'nvm.sh'), '');
    const pkg = path.join(nvm, 'versions', 'node', 'v22.20.0', 'lib', 'node_modules', 'context-mode');
    fs.mkdirSync(pkg, { recursive: true });
    const pin = pins.PINS['context-mode'].version;
    const state = (version) => ({ version: '0', commands: [], files: [], toolNode: { version: '22.20.0' }, pins: { 'context-mode': pin },
      options: { agents: ['claude'], tools: ['context-mode'], privacy: 'standard', network: preset('on') } });
    const rows = (st) => {
      let out = '';
      const write = process.stdout.write;
      process.stdout.write = (s) => { out += s; return true; };
      try { doctor({ home, state: st, exec: false, json: true, env: { NVM_DIR: nvm }, platform: 'linux' }); } finally { process.stdout.write = write; }
      return JSON.parse(out).rows;
    };
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.0.1' }));
    const behind = rows(state());
    assert.ok(behind.some((r) => r.status === 'warn' && r.detail?.includes(`context-mode 0.0.1 behind pin ${pin}`)), JSON.stringify(behind));
    assert.ok(!behind.some((r) => r.item === 'pinned versions'));

    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: pin }));
    const match = rows(state());
    assert.ok(match.some((r) => r.item === 'pinned versions' && r.status === 'ok'), JSON.stringify(match));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
