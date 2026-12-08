// #728: Orca's skills install: detect `orca`, read its --json plan, copy it into state, and take back only what Orca wrote.
// The plan JSON shape is the real one (Orca CLI 1.4.280 on macOS, 2026-12-08): `{ plan: { skills: [{ name, ops: [{ path, kind }] }] } }`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { terminalCommands, orcaCliPath, parseOrcaPlan, orcaPlannedChanges, stillNeeded } from '../scripts/lib/terminals.mjs';
import { whereFirst } from '../scripts/lib/system.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const win = process.platform === 'win32';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orca-skills-'));
const ORCA_AGENTS = ['claude', 'opencode-v2', 'vscode-copilot'];
const SKILLS = ['orca-cli', 'orchestration', 'orca-computer-use'];

// A stand-in `orca` (a Node script, so its JSON is valid on every platform). It prints `plan`; with `dryRun` it answers the
// --dry-run probe with that plan instead. Each run appends its argv to `argvFile` (the plan is added once the inspect dir exists).
function fakeOrca(home, { plan = planFor(home), dryRun, argvFile } = {}) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  // The Skills CLI step (`npx … skills add`) needs `git` and `npx` beside `orca`; every step but Orca is a stub here.
  for (const name of ['git', 'npx']) {
    const f = path.join(bin, name);
    if (!fs.existsSync(f)) fs.writeFileSync(f, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  const js = path.join(bin, 'orca.js');
  const log = argvFile ? `\n  try { (process.env[${JSON.stringify(argvFile)}] && require('node:fs').appendFileSync(process.env[${JSON.stringify(argvFile)}], JSON.stringify(process.argv.slice(2)) + '\\n')); } catch { /* no log */ }` : '';
  fs.writeFileSync(js, `const dry = process.argv.includes('--dry-run'); const answer = ${JSON.stringify(dryRun ? { ok: dryRun, rest: plan } : { ok: plan, rest: plan })};${log}\nconsole.log(JSON.stringify(dry ? answer.ok : answer.rest));\n`);
  if (win) fs.writeFileSync(path.join(bin, 'orca.cmd'), `@echo off\r\n"${process.execPath}" "${js}" %*\r\n`, { mode: 0o755 });
  else fs.writeFileSync(path.join(bin, 'orca'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
  return bin;
}

// What Orca reports for a fresh install: the shared copy per skill (`write`) and one link per agent folder (`link`).
function planFor(home, { dryRun = false } = {}) {
  const skills = SKILLS.map((name) => ({ name, ops: [{ path: path.join(home, '.agents', 'skills', name), kind: dryRun ? 'write' : 'write' }, { path: path.join(home, '.claude', 'skills', name), kind: 'link' }] }));
  return { executed: !dryRun, plan: { scope: 'global', skills } };
}

// A home where Orca's install already wrote something: the shared copy and its link exist, as on a real first run.
function installed(home, skills = SKILLS) {
  return {
    dirs: skills.flatMap((n) => [path.join(home, '.agents', 'skills', n), path.join(home, '.claude', 'skills', n)]),
    links: skills.map((n) => [path.join(home, '.claude', 'skills', n), path.join(home, '.agents', 'skills', n)]),
    files: skills.map((n) => [path.join(home, '.agents', 'skills', n, 'SKILL.md'), `${n} v1`]),
  };
}
function lay(home, x) {
  for (const d of x.dirs) fs.mkdirSync(d, { recursive: true });
  for (const [l, t] of x.links) { fs.rmSync(l, { recursive: true, force: true }); fs.symlinkSync(t, l, 'dir'); }
  for (const [f, c] of x.files) fs.writeFileSync(f, c);
}

// The engine with a throwaway HOME; PATH holds the fake `orca` first (and the real node), unless `path` says otherwise.
const lean = (home, args, { bin, path: pathVar = `${bin}${path.delimiter}${path.dirname(process.execPath)}`, env = {} } = {}) => spawnSync(process.execPath, [LEAN, '--home', home, '--yes', ...args], {
  encoding: 'utf8', timeout: 240000, env: { ...process.env, HOME: home, USERPROFILE: home, NVM_DIR: path.join(home, '.nvm'), PATH: pathVar, ...env },
});
const state = (home) => JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));

// Under `node --test` the app folder is not an answer (#728): these runs are the real lookup on a PATH they control.
test('orcaCliPath: PATH first; the installer folder only on a real run, never in a test', () => {
  assert.equal(orcaCliPath({ platform: 'darwin', env: {}, find: (b) => (b === 'orca' ? '/usr/local/bin/orca' : null) }), '/usr/local/bin/orca');
  const winPath = path.win32.join('C:\\Local', 'Programs', 'orca', 'resources', 'bin', 'orca.exe');
  assert.equal(orcaCliPath({ platform: 'win32', env: { PATH: '' }, find: () => null, exists: () => false }), null, 'no LOCALAPPDATA, no guess');
  assert.equal(orcaCliPath({ platform: 'darwin', env: { PATH: '' }, find: () => null, exists: () => false }), null);
  const seen = [];
  orcaCliPath({ platform: 'darwin', env: { PATH: '/somewhere/bin' }, find: (b, e) => { seen.push([b, e?.PATH]); return null; }, exists: () => false });
  assert.deepEqual(seen, [['orca', '/somewhere/bin']], 'the caller\'s PATH decides which `orca` is found');
  // The real lookup: a `orca` that is not on this machine's PATH must not be found (it used to read process.env instead).
  const empty = tmp();
  assert.equal(orcaCliPath({ platform: 'linux', env: { PATH: empty }, exists: () => false }), null, 'not on the given PATH: not found');
  fs.rmSync(empty, { recursive: true, force: true });
});

test('orca skills install: the three default skills, Orca --agent names, no Skills CLI copy', () => {
  const home = tmp();
  const bin = fakeOrca(home);
  try {
    const cmd = terminalCommands({ home, terminals: ['orca'], agents: ORCA_AGENTS, network: {}, env: { PATH: bin } }).find((c) => c.tool === 'orca' && c.run.flat().includes('skills'));
    assert.ok(cmd, 'the Orca skills step is planned');
    const argv = cmd.run.flat();
    assert.equal(argv[0], path.join(bin, win ? 'orca.cmd' : 'orca'), 'the resolved binary, not a bare name');
    for (const s of SKILLS) assert.ok(argv.includes(s), `${s} is installed`);
    assert.equal(argv[argv.indexOf('--agent') + 1], 'claude,opencode2,copilot', 'Orca ids, not Skills CLI names');
    assert.ok(argv.includes('--json'));
    assert.ok(!argv.includes('--force'), 'no dry run saw a foreign copy: no force');
    assert.ok(!JSON.stringify(cmd).includes('skills@'), 'no Skills CLI call at all');
    assert.deepEqual(cmd.undo, [], 'nothing runs on --uninstall: the digest-checked file records are enough');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('orca missing: a bare `orca` on PATH, never null, and the install says it skipped the skills', () => {
  const home = tmp();
  const bin = fakeOrca(home, { argvFile: 'ORCA_ARGV_LOG' });
  const log = path.join(home, 'argv.log');
  // A PATH with node and nothing else: the real lookup must not fall back to this machine's Orca.app (#728).
  const env = { PATH: path.dirname(process.execPath) };
  try {
    const rows = terminalCommands({ home, terminals: ['orca'], agents: ['claude'], network: {}, env, find: (b, e) => whereFirst(b, e) })
      .filter((x) => x.tool === 'orca');
    assert.equal(rows.length, 1, 'one Orca step even when the lookup fails');
    assert.ok(!JSON.stringify(rows).includes('null'), 'nothing null reaches the shell');
    assert.equal(rows[0].run.flat()[0], 'orca', 'a bare `orca`, resolved by the PATH the command runs in');
    // No Orca on PATH (the stubs the other steps need stay): the install's tips say the skills were not installed.
    fs.rmSync(path.join(bin, win ? 'orca.cmd' : 'orca'));
    const r = lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin });
    const argvRuns = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    assert.ok(!argvRuns.includes('skills'), 'no `orca skills` call without a binary');
    assert.match(r.stdout, /orca .*not found/i, 'the install says it skipped the Orca skills');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('orca skills install: --force only when the dry run says the shared copy is someone else\'s (`leave`)', () => {
  const home = tmp();
  const base = { home, terminals: ['orca'], agents: ['claude'], network: {} };
  // `find: whereFirst` asks the PATH given (a bare `sh` lets libuv's own search win, #728).
  const argv = (e, { find } = {}) => terminalCommands({ ...base, env: e, ...(find && { find }) }).find((c) => c.run.flat().includes('skills'))
    ?.run.flat().filter((a) => a === '--force') ?? [];
  const leave = (h) => ({ plan: { scope: 'global', skills: [{ name: 'orca-cli', ops: [{ path: path.join(h, '.agents', 'skills', 'orca-cli'), kind: 'leave' }] }] } });
  try {
    const foreign = fakeOrca(home, { dryRun: leave(home) });
    fs.mkdirSync(path.join(home, '.agents', 'skills', 'orca-cli'), { recursive: true });
    fs.writeFileSync(path.join(home, '.agents', 'skills', 'orca-cli', 'SKILL.md'), 'from the Skills CLI');
    const rows = terminalCommands({ ...base, env: { PATH: foreign } }).filter((c) => c.tool === 'orca');
    assert.deepEqual(rows.map((c) => c.desc), ['Replace the copies in ~/.agents/skills another tool wrote (Orca moves them to ~/.agents/.orca-skill-backups first)', 'Orca skills (orca-cli, orchestration, orca-computer-use) for the selected agents, via `orca skills install`'], 'the migration is its own step, listed before the install'); // literal-tilde: the step's own description uses `~` for the user's home
    assert.deepEqual(rows[0].run.flat().filter((a) => a === '--force'), ['--force']);
    assert.deepEqual(argv({ PATH: foreign }), ['--force'], 'the install forces after the migration step');

    const ours = fakeOrca(home, { dryRun: planFor(home, { dryRun: true }) });
    assert.deepEqual(argv({ PATH: ours }), [], 'a copy Orca wrote itself (`write`) is updated without --force');
    // No Orca: run with the real `find` on a PATH that cannot hold it (a bare `sh` swallows a minimal env, #728).
    const saved = process.env;
    process.env = { ...saved, PATH: path.dirname(process.execPath) };
    try { assert.deepEqual(argv({ PATH: path.dirname(process.execPath) }, { find: (b, e) => whereFirst(b, e) }), [], 'no dry run: no force'); } finally { process.env = saved; }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('parseOrcaPlan: the real --json object, not a skill listing', () => {
  const out = JSON.stringify({ executed: true, scope: 'global', plan: { skills: [{ name: 'orca-cli', ops: [{ path: '/s/orca-cli', kind: 'write' }, { path: '/s/x', kind: 'keep' }] }] } }, null, 2);
  assert.deepEqual(orcaPlannedChanges(parseOrcaPlan(out)).map((c) => [c.skill, c.action, c.path]), [
    ['orca-cli', 'write', '/s/orca-cli'],
    ['orca-cli', 'keep', '/s/x'],
  ]);
  assert.equal(parseOrcaPlan('orca-cli\njira-tickets\n'), null);
  assert.equal(parseOrcaPlan(''), null);
});

test('summary tips: the three Orca settings, printed not written (#728)', () => {
  const home = tmp();
  const texts = stillNeeded({ home, terminals: ['orca'], agents: ['claude'], exec: false, env: {} }).map((t) => t.text).join('\n');
  assert.match(texts, /Settings > Prompt cache timer/);
  assert.match(texts, /Keep computer awake/);
  assert.match(texts, /Auto-generate tab titles/);
  assert.match(texts, /restart Orca after env changes/, 'the existing Orca notes stay');
});

// The whole path through the engine: the install's full --json stdout is recorded in state.json as file rows, and a later
// --uninstall removes only the copies nobody touched. No helper script and no hand-run command in between.
test('install records what Orca wrote; --uninstall takes back only the copies nobody changed, and stays quiet about --force', () => {
  const home = tmp();
  const log = path.join(home, 'argv.log');
  const bin = fakeOrca(home, { plan: planFor(home), dryRun: planFor(home, { dryRun: true }), argvFile: 'ORCA_ARGV_LOG' });
  try {
    lay(home, installed(home));
    const r = lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin, env: { ORCA_ARGV_LOG: log } });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const files = state(home).files.filter((f) => f.tool === 'orca');
    assert.deepEqual(files.map((f) => [f.skill, f.path.replace(home, '$HOME').split(path.sep).join('/')]).sort(), SKILLS.flatMap((s) => [
      [s, `$HOME/.agents/skills/${s}`], [s, `$HOME/.claude/skills/${s}`],
    ]).sort(), 'every write and link the install printed is recorded under HOME');
    for (const f of files) assert.ok(f.hash, `${f.path} has a digest`);
    const link = files.find((f) => f.path.endsWith(path.join('.claude', 'skills', 'orca-cli')));
    assert.equal(link.hash, `link:${path.join(home, '.agents', 'skills', 'orca-cli')}`, 'a link is recorded by its target, never followed');
    assert.deepEqual(state(home).commands.filter((c) => c.tool === 'orca').flatMap((c) => c.undo), [], 'no undo command: the file rows do it');
    assert.ok(!fs.existsSync(path.join(home, '.agents', '.orca-skill-backups')), 'nothing was forced, nothing was backed up');

    // The user edits one shared copy: it is theirs now.
    fs.writeFileSync(path.join(home, '.agents', 'skills', 'orchestration', 'SKILL.md'), 'edited by the user');
    const u = lean(home, ['--uninstall'], { bin });
    assert.equal(u.status, 0, `${u.stdout}\n${u.stderr}`);
    assert.equal(fs.readFileSync(path.join(home, '.agents', 'skills', 'orchestration', 'SKILL.md'), 'utf8'), 'edited by the user', 'a copy the user changed stays');
    for (const s of ['orca-cli', 'orca-computer-use']) {
      assert.ok(!fs.existsSync(path.join(home, '.agents', 'skills', s)), `${s}: the untouched copy goes`);
      assert.ok(!isLink(path.join(home, '.claude', 'skills', s)), `${s}: its link goes`);
    }
    assert.equal(isLink(path.join(home, '.claude', 'skills', 'orchestration')), false, 'the edited copy\'s link goes too (a link to it, not the copy)');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
