// #611: OPENCODE=0 is not inside, deferred steps are redacted, and deferral uses an explicit flag.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { deferredStep, insideOpenCode, touchesOpenCode } from '../scripts/lib/opencode-service.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

const OLD_TOUCHES = (c) => !c.filesOnly && /opencode/i.test([c.desc, ...(c.run ?? []).flat()].join(' '));

function plan(args, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-plan-'));
  const r = spawnSync(process.execPath, [LEAN, '--home', home, ...args], {
    encoding: 'utf8',
    env: { PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`, HOME: home, NVM_DIR: path.join(home, '.nvm'), ...env },
    input: '',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// A PATH with a fake package manager and no rtk or context-mode, so both prereq installs are planned.
function isolatedPath() {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-bin-'));
  const node = path.join(bin, process.platform === 'win32' ? 'node.exe' : 'node');
  if (process.platform === 'win32') fs.copyFileSync(process.execPath, node);
  else fs.symlinkSync(process.execPath, node);
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'winget.cmd'), '@exit /b 0\r\n');
  else fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const dirs = [bin];
  if (process.platform === 'win32') dirs.push(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'));
  return dirs.join(path.delimiter);
}

function isolatedEnv() {
  const env = { PATH: isolatedPath(), LEAN_AGENTS_NODE: TOOL_NODE };
  // where.exe needs PATHEXT to find the fake winget.cmd.
  if (process.platform === 'win32') Object.assign(env, { PATHEXT: process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD', SystemRoot: process.env.SystemRoot });
  return env;
}

test('insideOpenCode ignores 0, empty and blank values', () => {
  for (const env of [{ OPENCODE: '0' }, { OPENCODE: '' }, { OPENCODE: ' ' }, {}]) assert.equal(insideOpenCode(env), false);
  assert.equal(insideOpenCode({ OPENCODE: '1' }), true);
});

test('deferredStep redacts the home directory', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-redact-'));
  const step = deferredStep({ tool: 'x', desc: `run ${path.join(home, 'bin', 'tool')}` }, home);
  assert.equal(step.tool, 'x');
  assert.equal(step.desc.includes(home), false);
  assert.match(step.desc, /~/);
  assert.deepEqual(deferredStep({ tool: 'opencode', file: true, desc: 'update x' }, home), { tool: 'opencode', desc: 'update x', file: true });
});

test('touchesOpenCode uses the agent and the explicit flag, not text', () => {
  assert.equal(touchesOpenCode({ agent: 'opencode-v2', desc: 'x', run: [['npx', 'y']] }), true);
  assert.equal(touchesOpenCode({ opencode: true, desc: 'install all runtimes' }), true);
  assert.equal(touchesOpenCode({ agent: 'claude', desc: 'mentions opencode in text' }), false);
  assert.equal(touchesOpenCode({ opencode: true, filesOnly: true, desc: 'x' }), false);
});

test('parity: every command the old regex flagged still matches', () => {
  // --terminal orca adds the Orca skill command to the compared set; it is filesOnly, so both rules leave it alone.
  for (const terminal of ['none', 'orca']) {
    const out = plan(['--yes', '--agents', 'opencode-v2,claude', '--all-tools', '--terminal', terminal, '--no-exec', '--dry-run', '--json']);
    const flagged = out.commands.filter(OLD_TOUCHES);
    assert.ok(out.commands.length > 0);
    for (const c of flagged) assert.equal(touchesOpenCode(c), true, c.desc);
  }
});

test('parity: a claude-only plan matches no OpenCode command', () => {
  const out = plan(['--yes', '--agents', 'claude', '--all-tools', '--no-exec', '--dry-run', '--json']);
  assert.equal(out.commands.filter(touchesOpenCode).length, 0);
});

test('only rtk and context-mode prereqs carry the OpenCode flag', () => {
  // --dry-run returns before any command runs; --no-exec would drop the prereq commands from the plan.
  // Simulate Node 24 so context-mode is not skipped on a Node 22 test runner.
  const out = plan(['--yes', '--agents', 'opencode-v2,claude', '--all-tools', '--dry-run', '--json'], isolatedEnv());
  for (const tool of ['rtk', 'context-mode']) {
    // Since #839 both prereq installs carry the owner mark, so they are planned only when they really run (never in a dry
    // run): their step `desc` is `install <tool> <pin>`, and its `oc` mark puts the flag wherever the plan carries it (a
    // real run, or the plugin step of a dry run).
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-real-'));
    const r = spawnSync(process.execPath, [LEAN, '--home', home, '--yes', '--agents', 'opencode-v2,claude', '--all-tools', '--dry-run', '--json'], {
      encoding: 'utf8', env: { ...isolatedEnv(), HOME: home, NVM_DIR: path.join(home, '.nvm') },
    });
    assert.equal(r.status, 0, r.stderr);
    const all = JSON.parse(r.stdout).commands;
    const matches = all.filter((c) => c.tool === tool && c.desc.startsWith(`install ${tool} `));
    assert.ok(matches.length, `${tool} prereq install is planned`);
    for (const c of matches) assert.equal(c.opencode, true, `${c.desc} is loaded by a running OpenCode`);
  }
  const flagged = out.commands.filter((c) => c.opencode);
  assert.deepEqual([...new Set(flagged.map((c) => c.tool))].sort(), ['context-mode', 'rtk']);
});

test('a claude-only plan carries no OpenCode flag', () => {
  const out = plan(['--yes', '--agents', 'claude', '--all-tools', '--dry-run', '--json'], isolatedEnv());
  assert.equal(out.commands.filter((c) => c.opencode).length, 0);
  assert.equal(out.commands.filter(touchesOpenCode).length, 0);
});