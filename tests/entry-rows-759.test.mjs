// #759 rows: a failed undo is redacted in every mode, --remove-tools keeps its warning for a tool with no record,
// a shallow clone says why the tool-version table is missing, and judge() never calls an all-skip run ok.
import { trackTemp } from './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { availableTools, judge, plan } from '../scripts/check.mjs';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { previousTag, SHALLOW_NOTE, notesMarkdown, SHALLOW_MARK, toolVersionsSection, pinsAtPreviousTag } from '../scripts/release.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });
const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--no-exec', '--yes', '--network', 'on', ...args], { encoding: 'utf8', env: env(home) });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');

// The user name is the temp folder's last segment (the redaction test passes it as USER).
function tempHome() {
  const dir = trackTemp(path.join(os.tmpdir(), `lean759${process.pid}${Math.random().toString(36).slice(2, 6)}`));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// A fake nvm so --node moves the lean Node and undoes the old copy first (POSIX); bin holds an npx stub.
function fakeNvm(home, versions = ['22.20.0', '24.15.0']) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // --update reads the process list before touching OpenCode; an empty list says nothing is running.
  fs.writeFileSync(path.join(bin, 'ps'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const nvmDir = path.join(home, '.nvm');
  for (const v of versions) {
    const dir = path.join(nvmDir, 'versions', 'node', `v${v}`);
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'lib', 'node_modules', 'npm', 'bin'), { recursive: true });
    // A working node, so the new copy's install succeeds and the old copy is undone (an empty file makes npm's
    // `#!/usr/bin/env node` pass but the install step exit 1).
    fs.writeFileSync(path.join(dir, 'bin', 'node'), '#!/bin/sh\ncase "$*" in *"$LEAN_TEST_STEPS"*) ;; *) exit 1 ;; esac\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '');
  }
  fs.writeFileSync(path.join(nvmDir, 'nvm.sh'), '# stub\n');
  return { bin, nvmDir };
}

// Seeds an install whose old Node copy has a command whose undo fails and prints the home and user: the failed undo path.
// The home folder is named USER and USER is also set, so a run that only masks the home path still leaks the name.
const USER = 'lean759user';

// A failed undo of the copy under the old Node, with the home path and the user name in its output and in its desc.
// PATH holds only the stubbed npx (plus bash and shellcheck, batched by /usr/bin/env) so no real tool runs; every other step
// is then a missing tool or a skipped prereq, which leaves the old Node copy as the only step that executes.
function seedFailedUndo(root) {
  const home = path.join(root, USER);
  fs.mkdirSync(home, { recursive: true });
  const { bin, nvmDir } = fakeNvm(home);
  // The stub node reads LEAN_TEST_STEPS: the second run (--verbose) names the new copy without moving the old one, so
  // the old copy is still there to be undone.
  // PATH is only the stub bin, as before: with /bin on it the real Orca app CLI (#!/usr/bin/env bash) would run and print its JSON.
  const e = { ...hermeticEnv(home, { USER, LEAN_AGENTS_NODE: '22.20.0', LEAN_TEST_STEPS: 'context-mode', NVM_DIR: nvmDir }), PATH: bin };
  const lean = (...args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', '--network', 'on', ...args], { encoding: 'utf8', env: e });
  const init = lean('--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode');
  assert.equal(init.status, 0, init.stderr);
  const s = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  // The old copy is the fake Node 22.20.0 in this nvm, not the Node running the tests.
  s.leanNode = { version: '22.20.0', path: path.join(nvmDir, 'versions', 'node', 'v22.20.0', 'bin', 'node') };
  // The undo output carries both, and the desc names the user on its own (outside the home path): a fix that masks only
  // the home path would still leak the name. MARKER is built inside the child, so it never appears in the argv.
  // A plain re-run installs the new copy first, and only after that comes to the old one: its line names the copy, not the removal.
  const script = `console.log('failed under ${home} for user ${USER}'); console.error('failed under ${home} for user ${USER}');\n`
    + `const m = ['child', 'marker', ${JSON.stringify(home)}].join('-');\n`
    + `console.log('marker ' + m);\n`
    + 'process.exit(1)';
  s.commands.push({ tool: 'context-mode', desc: `install context-mode on Node 22.20.0 for ${home} (user ${USER})`, removeCmdDesc: 'install context-mode on Node 22.20.0', run: [], undo: [[process.execPath, '-e', script]], ok: true });
  // The new copy is already there, so its install is skipped and the old copy is the one step this run undoes.
  const newPkg = path.join(nvmDir, 'versions', 'node', 'v24.15.0', 'lib', 'node_modules', 'context-mode', 'package.json');
  fs.mkdirSync(path.dirname(newPkg), { recursive: true });
  fs.writeFileSync(newPkg, JSON.stringify({ name: 'context-mode', version: '2.1.7' }));
  fs.writeFileSync(stateFile(home), JSON.stringify(s, null, 2));
  // `env` names the fake nvm's node stubs, which understand LEAN_TEST_STEPS and are the whole PATH.
  return { home, env: e, lean: (...args) => lean('--node', '24.15.0', ...args) };
}

// Each run's first new install moves the old copy alone, so the three runs take a freshly seeded home each.
function failedUndoRun() {
  // Never under the real HOME: a throwaway root in the OS temp dir, which the child also gets as HOME and USERPROFILE.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean759-'));
  const { home, lean } = seedFailedUndo(root);
  const leaks = (out) => out.includes(home) || out.includes(root) || new RegExp(`\\b${USER}\\b`).test(out);
  return { home, root, leaks, run: lean, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const POSIX_ONLY = { skip: process.platform === 'win32' ? 'fake nvm via NVM_DIR (nvm-windows reads NVM_HOME)' : false };

test('#759: a failed undo prints its output with the home path and user name redacted', POSIX_ONLY, () => {
  const t = failedUndoRun();
  try {
    // --update: `behind` is only filled there, or the branch skips a copy the pin did not move.
    const r = t.run('--update');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /failed under/, r.stdout);
    assert.ok(!t.leaks(r.stdout), `leaked the home path or user name:\n${r.stdout}`);
    assert.ok(!t.leaks(r.stderr), `stderr leaked the home path or user name:\n${r.stderr}`);
    // The child printed a marker it built itself around the home path, from the old copy and from the copy already there.
    assert.match(r.stdout, /child-marker-~/, r.stdout);
  } finally { t.done(); }
});

test('#759: --verbose shows a failed undo with the home path and user name redacted', POSIX_ONLY, () => {
  const t = failedUndoRun();
  try {
    const r = t.run('--verbose');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /failed under/, r.stdout);
    assert.match(r.stdout, /could not remove the old/, r.stdout);
    // The same child-built markers the quiet run checks reach the terminal here, masked.
    assert.match(r.stdout, /child-marker-~/, r.stdout);
    assert.ok(!t.leaks(r.stdout), `--verbose leaked:\n${r.stdout}`);
    assert.ok(!t.leaks(r.stderr), `--verbose stderr leaked:\n${r.stderr}`);
  } finally { t.done(); }
});

test('#759: --json reports a failed undo with the home path and user name redacted', POSIX_ONLY, () => {
  const t = failedUndoRun();
  try {
    const r = t.run('--json');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.ok(out.errors.some((x) => /could not remove the old/.test(x)), JSON.stringify(out.errors));
    for (const x of out.errors) assert.ok(!t.leaks(x), `--json error leaked: ${x}`);
    assert.ok(!t.leaks(r.stdout), `--json leaked:\n${r.stdout}`);
    assert.ok(!t.leaks(r.stderr), `--json stderr leaked:\n${r.stderr}`);
  } finally { t.done(); }
});

// Extra case: the dry-run plan, where printJson writes the machine-readable one.
test('#759: the --json plan of an old Node copy hides the home path', POSIX_ONLY, () => {
  const t = failedUndoRun();
  try {
    const dry = JSON.parse(t.run('--dry-run', '--json').stdout);
    const plan = dry.commands.filter((c) => /remove context-mode from old Node 22\.20\.0/.test(c.desc));
    assert.ok(plan.length, JSON.stringify(dry.commands.map((c) => c.desc)));
    // The machine-readable plan masks home paths only: whole-word masking would mangle a runnable argv (item 3).
    assert.ok(!JSON.stringify(plan).includes(t.home), `--dry-run --json leaked the home path:\n${JSON.stringify(plan)}`);
  } finally { t.done(); }
});

// The branch that runs an undo for a copy that is *already there* (install(), `if (there)`): its own output must be
// masked too. It undoes a copy an earlier run made, so the saved record names that step and the pin moved.
test('#759: an undo of a copy that is already there masks the home path and user name', POSIX_ONLY, () => {
  const t = failedUndoRun();
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(t.home), 'utf8'));
    const nodeStub = path.join(t.home, '.nvm', 'versions', 'node', 'v24.15.0', 'bin', 'node');
    const npmCli = path.join(t.home, '.nvm', 'versions', 'node', 'v24.15.0', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    // The stub prints the marker, the home path and the user name, then fails: the branch reports that masked output.
    // Its node and npm are the plan's own, prefixed with the tool name the saved step installs.
    const marker = `there-marker-${process.pid}`;
    fs.writeFileSync(nodeStub, '#!/bin/sh\n' + `echo "${marker} ${t.home} user ${USER}"\necho "${marker} ${t.home} user ${USER}" >&2\nexit 1\n`, { mode: 0o755 });
    // The new copy is present with a saved pin older than the current one, so the branch replaces it instead of skipping.
    const present = path.join(t.home, '.nvm', 'versions', 'node', 'v24.15.0', 'lib', 'node_modules', 'context-mode', 'package.json');
    fs.mkdirSync(path.dirname(present), { recursive: true });
    fs.writeFileSync(present, '{}');
    // `behindPins` wants the shape a saved run writes: { version }, not a bare string.
    s.pins = { ...(s.pins ?? {}), 'context-mode': { version: '0.0.1' } };
    // A saved install step of that name is what the branch calls its own copy; its undo is the stub.
    const prefix = path.join(t.home, '.nvm', 'versions', 'node', 'v24.15.0');
    s.commands = s.commands.filter((c) => c.tool !== 'context-mode');
    s.commands.push({ tool: 'context-mode', desc: 'install context-mode on Node 24.15.0', run: [[nodeStub, npmCli, 'install', '-g', '--prefix', prefix, 'context-mode@2.1.7']], undo: [[nodeStub, npmCli, 'uninstall', '-g', '--prefix', prefix, 'context-mode']], ok: true });
    fs.writeFileSync(stateFile(t.home), JSON.stringify(s, null, 2));
    // --update: `behind` is only filled there, or the branch skips a copy whose pin did not move. --json replays the
    // branch's own output once, so the marker on stderr is the branch's, not the plan listing the step's argv.
    const r = t.run('--update', '--json');
    assert.match(r.stderr, new RegExp(marker + ' ~ user <user>'), `the there-branch did not print its masked output:\n${r.stdout}${r.stderr}`);
    assert.ok(!t.leaks(r.stdout), `the there-branch leaked:\n${r.stdout}`);
    assert.ok(!t.leaks(r.stderr), `the there-branch leaked on stderr:\n${r.stderr}`);
  } finally { t.done(); }
});


// An old-Node copy that is still on disk is removed, not skipped: its remove step carries no "is it there" probe, so the
// "already there" branch never touches it (it would leave the copy behind).
test('#759: an old Node copy that is still there is still a step to run, not skipped', POSIX_ONLY, () => {
  const root = tempHome();
  try {
    const home = path.join(root, USER);
    fs.mkdirSync(home, { recursive: true });
    fakeNvm(home);
    const e = { ...hermeticEnv(home, { USER, LEAN_AGENTS_NODE: '22.20.0', NVM_DIR: path.join(home, '.nvm') }), PATH: path.join(home, 'bin') };
    const lean = (...args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', '--yes', '--network', 'on', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode', ...args], { encoding: 'utf8', env: e });
    // The state an earlier release leaves when its context-mode copy sits under Node 22.20.0, which it no longer runs:
    // leanNode and toolNode name 22.20.0, and the step there is recorded as ok with its undo.
    const rec = lean('--no-exec');
    assert.equal(rec.status, 0, rec.stderr + rec.stdout);
    const now = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
    const old = path.join(home, '.nvm', 'versions', 'node', 'v22.20.0');
    fs.writeFileSync(path.join(old, 'bin', 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(stateFile(home), JSON.stringify({
      ...now,
      leanNode: { version: '22.20.0', path: path.join(old, 'bin', 'node') },
      toolNode: { version: '22.20.0', installedByLean: false },
      commands: [{ tool: 'context-mode', ok: true, desc: 'install context-mode on Node 22.20.0', run: [], undo: [[path.join(old, 'bin', 'node'), 'uninstall', '-g', '--prefix', old, 'context-mode']] }],
    }, null, 2));
    // The copy is still on disk, which is exactly what the remove step's own probe would call "already there".
    const present = path.join(home, '.nvm', 'versions', 'node', 'v22.20.0', 'lib', 'node_modules', 'context-mode', 'package.json');
    fs.mkdirSync(path.dirname(present), { recursive: true });
    fs.writeFileSync(present, '{}');
    // Both plans of a --yes run list every step, the copy's uninstalls included: the copy on disk is there, which is
    // what its own probe says, so the remove step must not carry that probe over and come out as "already there".
    const listed = lean('--dry-run', '--verbose', '--node', '24.15.0');
    assert.equal(listed.status, 0, listed.stderr + listed.stdout);
    assert.match(listed.stdout, /^\s*- remove context-mode from old Node 22\.20\.0:?\s*$/m, listed.stdout);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// run() in --json mode pipes stdout so the JSON stays clean, so the child's own output must be replayed on stderr.
// Run in a child of its own: run() writes to this process's stderr, and the test has to see it.
test("#759: run() in --json mode still shows the command's own stdout and stderr", () => {
  const prog = `import { run } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'system.mjs')).href)};
const inner = "console.log('OUT-MARK');console.error('ERR-MARK');process.exit(1)";
run([process.execPath, '-e', inner], { json: true, log() {} });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', prog], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /OUT-MARK/, `--json dropped the command's stdout:\n${r.stderr}`);
  assert.match(r.stderr, /ERR-MARK/, `--json dropped the command's stderr:\n${r.stderr}`);
  assert.ok(!r.stdout.includes('OUT-MARK'), `--json must keep stdout clean:\n${r.stdout}`);
});

// A piped child hits spawnSync's 1 MiB maxBuffer and is killed, where a child that inherits stderr has no limit.
test('#759: run() in --json mode accepts a command whose output is over 1 MiB', () => {
  const prog = `import { run } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'system.mjs')).href)};
const inner = 'process.stdout.write("x".repeat(2*1024*1024))';
process.exit(run([process.execPath, '-e', inner], { json: true, log() {} }) ? 0 : 1);`;
  // Only the exit code matters: drop the 2 MiB replay so this harness's own pipe buffer cannot kill the child.
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', prog], { stdio: 'ignore' });
  assert.equal(r.status, 0, '--json killed a command that printed 2 MiB');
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
// A shallow checkout whose only tag is the one being released: `git show <tag>:core/pins.json` fails there, and the
// run is still a shallow clone, so the notes must carry SHALLOW_NOTE instead of an empty table.
test('#759: a shallow checkout of the released tag itself says why the tool-version table is missing', () => {
  const git = (args) => {
    if (args[0] === 'tag') return 'v2.5.0\n';
    if (args[0] === 'rev-parse') return 'true\n';
    throw new Error('fatal: path core/pins.json does not exist in v2.5.0');
  };
  assert.equal(pinsAtPreviousTag('2.5.0', git), SHALLOW_MARK);
  // Not shallow: the same failure is a tag from before core/pins.json existed, and the table is simply skipped.
  const old = (args) => (args[0] === 'rev-parse' ? 'false\n' : git(args));
  assert.equal(pinsAtPreviousTag('2.5.0', old), null);
});

// A full clone with no tags is a first release, not a shallow clone: no note, no sentinel.
test('#759: a full clone with no release tags skips the table without calling it shallow', () => {
  const git = (args) => {
    if (args[0] === 'tag') return '';
    if (args[0] === 'rev-parse') return 'false\n';
    throw new Error('unexpected git call');
  };
  assert.equal(pinsAtPreviousTag('2.5.0', git), null);
});

test('#759: judge fails when every check is skipping', () => {
  // main() judges only real results: on a machine without bash and shellcheck, plan(['node']) has two node steps.
  assert.equal(judge([]).ok, false, `all-skip run counted as ok: ${JSON.stringify(judge([]))}`);
  assert.match(judge([]).reason, /nothing ran/);
  assert.equal(judge([{ name: 'lint-workflows', status: 'ok' }, { name: 'test', status: 'ok' }]).ok, true);
  const red = judge([{ name: 'lint-workflows', status: 'ok' }, { name: 'test', status: 'failed' }]);
  assert.equal(red.ok, false);
  assert.match(red.reason, /test/);
  assert.deepEqual(plan(['node'], 'linux').run.map((s) => s.name), ['lint-workflows', 'changelog', 'check-claims', 'check-stale', 'test'], 'node steps must not be skipped for a missing node on PATH');
  // A machine with no bash, shellcheck or node on PATH still runs the node steps: they use process.execPath.
  assert.deepEqual(availableTools(() => false), ['node']);
  assert.deepEqual(availableTools((tool) => tool === 'bash'), ['node', 'bash']);
  assert.deepEqual(plan(availableTools(() => false), 'linux').run.map((s) => s.name), ['lint-workflows', 'changelog', 'check-claims', 'check-stale', 'test']);
});
