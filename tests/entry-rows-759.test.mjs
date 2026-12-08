// #759 rows: a failed undo is redacted in every mode, --remove-tools keeps its warning for a tool with no record,
// a shallow clone says why the tool-version table is missing, and judge() never calls an all-skip run ok.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { availableTools, judge, plan } from '../scripts/check.mjs';
import { previousTag, SHALLOW_NOTE, notesMarkdown, SHALLOW_MARK, toolVersionsSection } from '../scripts/release.mjs';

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

// A fake nvm so --node moves the lean Node and undoes the old copy first (POSIX); bin holds an npx stub.
function fakeNvm(home, versions = ['22.20.0', '24.15.0']) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const nvmDir = path.join(home, '.nvm');
  for (const v of versions) {
    const dir = path.join(nvmDir, 'versions', 'node', `v${v}`);
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'lib', 'node_modules', 'npm', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'node'), '');
    fs.writeFileSync(path.join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '');
  }
  fs.writeFileSync(path.join(nvmDir, 'nvm.sh'), '# stub\n');
  return { bin, nvmDir };
}

// Seeds an install whose old Node copy has a command whose undo fails and prints the home and user: the failed undo path.
// The home folder is named USER and USER is also set, so a run that only masks the home path still leaks the name.
const USER = 'lean759user';

// Exec mode is what --node uses, and its steps talk straight to the terminal (logs, skills CLI), so the test adds one
// command to an install made with --no-exec. Its undo fails and prints the home and the user: that is the failed-undo path.
function seedFailedUndo(root) {
  const home = path.join(root, USER);
  fs.mkdirSync(home, { recursive: true });
  const { bin, nvmDir } = fakeNvm(home);
  const e = { PATH: [bin, ...new Set([path.dirname(process.execPath), process.env.PATH.split(path.delimiter)].flat())].join(path.delimiter), HOME: home, USER, NVM_DIR: nvmDir, LEAN_AGENTS_NODE: '22.20.0' };
  const lean = (...args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', '--network', 'on', ...args], { encoding: 'utf8', env: e });
  const init = lean('--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode');
  assert.equal(init.status, 0, init.stderr);
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  s.leanNode = { version: '22.20.0', path: process.execPath };
  // The undo output and the desc carry the home path, and the desc also names the user on its own (outside the home path);
  // --verbose prints the output, --json reports the desc as the error line, the plain run prints it in the plan.
  const script = `console.log('failed under ${home} for user ${USER}'); process.exit(1)`;
  s.commands.push({ tool: 'context-mode', desc: `install context-mode on Node 22.20.0 for ${home} (user ${USER})`, run: [], undo: [[process.execPath, '-e', script]], ok: true });
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
  return { home, lean };
}

test('#759: the --json plan prints a failed undo with the home path and user name redacted', { skip: process.platform === 'win32' ? 'fake nvm via NVM_DIR (nvm-windows reads NVM_HOME)' : false }, () => {
  const { home, lean } = seedFailedUndo(tempHome());
  // A dry run writes the machine-readable plan and runs nothing, so every byte is lean-agents' own output.
  const r = lean('--node', '24.15.0', '--dry-run', '--json');
  const out = JSON.parse(r.stdout);
  const undo = (c) => /remove context-mode from old Node 22\.20\.0/.test(c.desc);
  assert.ok(out.commands.some(undo), JSON.stringify(out.commands.map((c) => c.desc)));
  // The old copy's desc and its undo argv carry the home path, and the argv names the user outside the home path:
  // masking only the home path would still leak the name.
  assert.ok(!r.stdout.includes(home), `--json leaked the home path:\n${r.stdout}`);
  assert.ok(!new RegExp(`\\b${USER}\\b`).test(r.stdout), `--json leaked the user name:\n${r.stdout}`);
  assert.match(JSON.stringify(out.commands.filter(undo)), /<user>|~/, JSON.stringify(out.commands.filter(undo)));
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
  const notes = '### Fixed\n- a fix';
  const next = { pins: { rtk: { version: 'v1.2.0' }, uv: { version: '0.13.7' } } };
  // toolVersionsSection handles the sentinel before diffPins, which would otherwise list nothing (and the note would never show).
  assert.ok(toolVersionsSection(SHALLOW_MARK, next).includes(SHALLOW_NOTE), toolVersionsSection(SHALLOW_MARK, next));
  assert.doesNotMatch(toolVersionsSection(SHALLOW_MARK, next), /\| Tool \| Before \| After \|/);
  const table = (prev) => toolVersionsSection(prev, next);
  const shallow = notesMarkdown(`## [2.5.0] - 2026-12-09\n\n${notes}\n`, '2.5.0', SHALLOW_MARK, next);
  assert.ok(shallow.includes(notes) && shallow.includes(SHALLOW_NOTE), shallow);
  assert.doesNotMatch(shallow, /\| Tool \| Before \| After \|/, 'a shallow clone must not list every pin as new');
  assert.match(table({ pins: { rtk: { version: 'v1.1.0' } } }), /\| `rtk` \| v1\.1\.0 \| v1\.2\.0 \|/);
  assert.equal(table(null), '');
  assert.doesNotMatch(notesMarkdown(`## [2.5.0] - 2026-12-09\n\n${notes}\n`, '2.5.0', null, next), /Tool versions/);
});
test('#759: judge fails when every check is skipping', () => {
  // main() judges only real results: on a machine without bash and shellcheck, plan(['node']) has two node steps.
  assert.equal(judge([]).ok, false, `all-skip run counted as ok: ${JSON.stringify(judge([]))}`);
  assert.match(judge([]).reason, /nothing ran/);
  assert.equal(judge([{ name: 'lint-workflows', status: 'ok' }, { name: 'test', status: 'ok' }]).ok, true);
  const red = judge([{ name: 'lint-workflows', status: 'ok' }, { name: 'test', status: 'failed' }]);
  assert.equal(red.ok, false);
  assert.match(red.reason, /test/);
  assert.deepEqual(plan(['node'], 'linux').run.map((s) => s.name), ['lint-workflows', 'test'], 'node steps must not be skipped for a missing node on PATH');
  // A machine with no bash, shellcheck or node on PATH still runs the node steps: they use process.execPath.
  assert.deepEqual(availableTools(() => false), ['node']);
  assert.deepEqual(availableTools((tool) => tool === 'bash'), ['node', 'bash']);
  assert.deepEqual(plan(availableTools(() => false), 'linux').run.map((s) => s.name), ['lint-workflows', 'test']);
});
