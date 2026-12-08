// #759 P2/P3 rows: a failed undo is redacted, --remove-tools only offers tools it can act on,
// a shallow clone says why the tool-version table is missing, and judge() never calls an all-skip run ok.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { judge } from '../scripts/check.mjs';
import { previousTag, SHALLOW_NOTE } from '../scripts/release.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => ({ PATH: process.env.PATH, HOME: home, NVM_DIR: path.join(os.tmpdir(), 'no-nvm'), LEAN_AGENTS_NODE: '24.22.2' });
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--no-exec', '--yes', '--network', 'on', ...args], { encoding: 'utf8', env: env(home) });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');

// The user name is the temp folder's last segment (the redaction test passes it as USER).
function tempHome() {
  const dir = path.join(os.tmpdir(), `lean759${process.pid}${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('#759: a failed undo prints its output with the home path and user name redacted', { skip: process.platform === 'win32' ? 'fake nvm via NVM_DIR (nvm-windows reads NVM_HOME)' : false }, () => {
  const home = tempHome();
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const nvmDir = path.join(home, '.nvm');
  for (const v of ['22.20.0', '24.15.0']) {
    const dir = path.join(nvmDir, 'versions', 'node', `v${v}`);
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'lib', 'node_modules', 'npm', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'node'), '');
    fs.writeFileSync(path.join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '');
  }
  fs.writeFileSync(path.join(nvmDir, 'nvm.sh'), '# stub\n');
  const e = { PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}`, HOME: home, USER: path.basename(home), NVM_DIR: nvmDir, LEAN_AGENTS_NODE: '22.20.0' };
  const lean = (...args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', '--network', 'on', ...args], { encoding: 'utf8', env: e });

  const init = lean('--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode');
  assert.equal(init.status, 0, init.stderr);
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  s.leanNode = { version: '22.20.0', path: process.execPath };
  // The old Node's copy is undone before the move; that undo fails and its output must come out redacted.
  s.commands.push({ tool: 'context-mode', desc: 'install context-mode on Node 22.20.0', run: [], undo: [[process.execPath, '-e', `console.log('failed under ${home}'); process.exit(1)`]], ok: true });
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));

  const r = lean('--node', '24.15.0');
  assert.match(r.stdout, /failed under/, r.stdout);
  assert.ok(!r.stdout.includes(home), `home path leaked:\n${r.stdout}`);
  assert.ok(!r.stdout.includes(path.basename(home)), `user name leaked:\n${r.stdout}`);
  // Outside the step output, the closing summary prints the backup folder with the same unredacted path.
  assert.ok(!r.stdout.includes(os.tmpdir()), `temp path leaked:\n${r.stdout}`);
});

test('#759: --remove-tools drops a stateless tool with a record nothing can act on', () => {
  const home = tempHome();
  const init = run(home, ['--agents', 'claude', '--tools', 'egm']);
  assert.equal(init.status, 0, init.stderr);
  assert.ok(JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).options.tools.includes('egm'));
  const r = run(home, ['--remove-tools', 'egm', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Removed: egm/);
  assert.ok(!JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).options.tools.includes('egm'));
});

test('#759: --remove-tools still warns for a saved tool with no record that writes files', () => {
  const home = tempHome();
  assert.equal(run(home, ['--agents', 'claude', '--tools', 'caveman']).status, 0);
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  s.files = s.files.filter((f) => f.tool !== 'caveman');
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
  const r = run(home, ['--remove-tools', 'caveman', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /caveman: no per-tool record; any files stay until --uninstall/);
});

test('#759: a shallow clone says why the tool-version table is missing', () => {
  // A shallow checkout has no tags: previousTag finds nothing, and notes.md carries SHALLOW_NOTE instead of a silent gap.
  assert.equal(previousTag([], '2.5.0'), null);
  assert.match(SHALLOW_NOTE, /this checkout has no release tags/);
});

test('#759: judge fails when every check is skipping', () => {
  const steps = [
    { name: 'lint-workflows', status: 'skipping' },
    { name: 'check-private', status: 'skipping' },
    { name: 'shellcheck', status: 'skipping' },
    { name: 'test', status: 'skipping' },
  ];
  const verdict = judge(steps);
  assert.equal(verdict.ok, false, `all-skip run counted as ok: ${JSON.stringify(verdict)}`);
  assert.match(verdict.reason, /nothing ran/);
  assert.equal(judge([...steps.map((s) => ({ ...s, status: 'ok' }))]).ok, true);
  assert.equal(judge([...steps.slice(1), { name: 'test', status: 'ok' }]).ok, true);
  const red = judge([...steps.map((s) => ({ ...s, status: s.status === 'skipping' ? 'failed' : 'ok' }))]);
  assert.equal(red.ok, false);
  assert.match(red.reason, /check-private/);
});
