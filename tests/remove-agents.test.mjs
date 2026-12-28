// --remove-agents and record pruning (#719); temp HOME, no real tool runs.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });

const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: env(home) });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const writeState = (home, state) => fs.writeFileSync(stateFile(home), JSON.stringify(state, null, 2));
const rules = (home) => path.join(home, '.config', 'lean-agents', 'AGENTS.md');
const cursorFiles = (home) => readState(home).files.filter((f) => f.path.startsWith(path.join(home, '.cursor'))).map((f) => f.path);

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rma-'));
  const r = run(home, ['--no-exec', '--yes', '--agents', 'claude,cursor', '--tools', 'rtk', '--network', 'on']);
  assert.equal(r.status, 0, r.stderr);
  return home;
}

test('--remove-agents cursor: dry run changes nothing; apply removes only cursor files and records', () => {
  const home = setup();
  const before = readState(home);
  const mine = cursorFiles(home);
  assert.ok(mine.length && mine.every((f) => fs.existsSync(f)), 'cursor files written');

  const dry = run(home, ['--remove-agents', 'cursor', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Removing agents: cursor/);
  assert.deepEqual(readState(home), before, 'dry run changes nothing');

  const r = run(home, ['--remove-agents', 'cursor', '--yes', '--no-exec']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(mine.every((f) => !fs.existsSync(f)), 'cursor files removed');
  const after = readState(home);
  assert.deepEqual(after.options.agents, ['claude']);
  assert.equal(cursorFiles(home).length, 0, 'cursor records dropped');
  assert.ok(fs.existsSync(rules(home)), 'shared rules stay');
  assert.ok(after.files.some((f) => f.path === rules(home)), 'shared rules record stays');
  assert.ok(after.files.some((f) => f.path.startsWith(path.join(home, '.claude'))), 'claude records stay');

  const doc = run(home, ['--doctor', '--no-exec']);
  assert.doesNotMatch(doc.stdout, /\.cursor.*missing/);
});

test('--remove-agents refuses to remove every agent, skips agents without records, rejects unknown names', () => {
  const home = setup();
  const all = run(home, ['--remove-agents', 'claude,cursor', '--yes', '--no-exec']);
  assert.equal(all.status, 2);
  assert.match(all.stderr, /use --uninstall/);
  const none = run(home, ['--remove-agents', 'antigravity', '--yes', '--no-exec']);
  assert.equal(none.status, 0);
  assert.match(none.stdout, /not in your configured agents\n/);
  assert.match(none.stdout, /Nothing to remove/);
  const typo = run(home, ['--remove-agents', 'cursr', '--yes', '--no-exec']);
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /unknown agent: cursr/);
});

test('the printed --remove-agents hint works after --agents dropped the agent; --json output stays JSON', () => {
  const home = setup();
  const mine = cursorFiles(home);
  const j = run(home, ['--no-exec', '--yes', '--json', '--agents', 'claude']);
  assert.equal(j.status, 0, j.stderr);
  assert.doesNotMatch(j.stdout, /no longer configured/);
  assert.deepEqual(readState(home).options.agents, ['claude']);
  const doc = JSON.parse(run(home, ['--doctor', '--no-exec', '--json']).stdout).rows;
  fs.rmSync(mine[0]);
  const row = JSON.parse(run(home, ['--doctor', '--no-exec', '--json']).stdout).rows.find((x) => x.item.includes('.cursor') && x.status !== 'ok');
  assert.ok(doc.length);
  assert.equal(row?.status, 'note', JSON.stringify(row)); // unplanned missing file: note, not error
  const r = run(home, ['--remove-agents', 'cursor', '--yes', '--no-exec']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /removing its leftover records/);
  assert.ok(mine.every((f) => !fs.existsSync(f)), 'cursor files removed');
  assert.equal(cursorFiles(home).length, 0, 'cursor records dropped');
});

test('--update drops records of deleted files no agent plans any more, and keeps planned ones', () => {
  const home = setup();
  const s = readState(home);
  const ghost = path.join(home, '.cursor', 'gone-old.md');
  s.files.push({ path: ghost, kind: 'file', hash: 'x', created: true });
  writeState(home, s);
  const planned = cursorFiles(home).find((f) => f.endsWith('.md'));
  fs.rmSync(planned);
  const r = run(home, ['--update', '--no-exec', '--yes']);
  assert.equal(r.status, 0, r.stderr);
  const paths = readState(home).files.map((f) => f.path);
  assert.ok(!paths.includes(ghost), 'unplanned missing record pruned');
  assert.ok(paths.includes(planned) && fs.existsSync(planned), 'planned file restored and kept');
});

test('--update with fewer --agents points to --remove-agents; retired tool message is honest', () => {
  const home = setup();
  const r = run(home, ['--no-exec', '--yes', '--agents', 'claude']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /cursor: no longer configured; its files stay\. `--remove-agents cursor`/);
  const s = readState(home);
  s.options.tools.push('graphify-old');
  writeState(home, s);
  const u = run(home, ['--update', '--no-exec', '--yes']);
  assert.match(u.stdout, /graphify-old was removed in 2\.0: dropped from your tools/);
  assert.doesNotMatch(u.stdout, /graphify-old was removed in 2\.0: removing its settings/);
});

test('doctor: a deleted stale OpenCode tui.json is a note, not a missing error', () => {
  const home = setup();
  const oc = path.join(home, '.config', 'opencode');
  fs.mkdirSync(oc, { recursive: true });
  fs.writeFileSync(path.join(oc, 'cli.json'), '{}\n');
  const s = readState(home);
  s.files.push({ path: path.join(oc, 'tui.json'), kind: 'json', hash: 'x' });
  writeState(home, s);
  const rows = JSON.parse(run(home, ['--doctor', '--no-exec', '--json']).stdout).rows;
  const row = rows.find((x) => /tui\.json$/.test(x.item));
  assert.equal(row?.status, 'note', JSON.stringify(row));
});

test('--update offers the saved undo of a retired tool (default no keeps it); --remove-agents after a rerun removes the files', () => {
  const home = setup();
  const again = run(home, ['--no-exec', '--yes', '--agents', 'claude,cursor', '--tools', 'rtk', '--network', 'on']);
  assert.equal(again.status, 0, again.stderr); // second run: repeated records for the same paths
  const mine = cursorFiles(home);
  const s = readState(home);
  s.options.tools.push('graphify-old');
  s.commands.push({ tool: 'graphify-old', desc: 'graphify-old hook', run: [], undo: [[process.execPath, '-e', '0']], ok: true });
  writeState(home, s);
  const u = run(home, ['--update', '--yes', '--no-exec']);
  assert.equal(u.status, 0, u.stderr); // --yes takes the default (no); the yes branch is --remove-tools, tested below
  assert.match(u.stdout, /`--remove-tools graphify-old` undoes what it installed/);
  assert.ok(readState(home).commands.some((c) => c.tool === 'graphify-old'), 'default no: record kept');
  const r = run(home, ['--remove-agents', 'cursor', '--yes', '--no-exec']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(mine.every((f) => !fs.existsSync(f)), 'cursor files removed despite repeated records');
});

test('--remove-tools accepts a tool retired in 2.0 while its records remain', () => {
  const home = setup();
  const s = readState(home);
  s.commands.push({ tool: 'graphify-old', desc: 'graphify-old hook', run: [], undo: [[process.execPath, '-e', '0']], ok: true });
  writeState(home, s);
  const r = run(home, ['--remove-tools', 'graphify-old', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!readState(home).commands.some((c) => c.tool === 'graphify-old'));
});
