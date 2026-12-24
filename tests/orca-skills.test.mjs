// #728: Orca's skills install: detect `orca`, read its --json plan, copy it into state, and take back only what Orca wrote.
// The plan JSON shape is the real one (Orca CLI 1.4.280 on macOS, 2026-12-08): `{ plan: { skills: [{ name, ops: [{ path, kind }] }] } }`.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { terminalCommands, orcaCliPath, orcaSkillsToReplace, parseOrcaPlan, orcaPlannedChanges, stillNeeded } from '../scripts/lib/terminals.mjs';
import * as system from '../scripts/lib/system.mjs';
import { undo, digestPath } from '../scripts/lib/fsops.mjs';
const { whereFirst } = system;
// Absent on 773baf9, where the test must fail rather than crash the file: calling it throws, the assertion then fails.
const whereFirstIn = system.whereFirstIn ?? (() => { throw new Error('whereFirstIn: no Windows-aware dirname yet'); });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const win = process.platform === 'win32';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orca-skills-'));
const ORCA_AGENTS = ['claude', 'opencode-v2', 'vscode-copilot'];
const SKILLS = ['orca-cli', 'orchestration', 'orca-computer-use'];

// A stand-in `orca` (a Node script, so its JSON is valid on every platform). It prints `plan`; with `dryRun` it answers the
// --dry-run probe with that plan instead. Each run appends its argv to `argvFile`,
// which is why the test writes its fixture shared copy BEFORE the fake exists: the probe must see it.
function fakeOrca(home, { plan = planFor(home), dryRun, argvFile, onWin = win } = {}) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  // The Skills CLI step (`npx … skills add`) needs `git` and `npx` beside `orca`; every step but Orca is a stub here.
  for (const name of ['git', 'npx']) {
    // Windows runs `npx.cmd`: an extensionless stub there loses to the real one on PATH.
    const f = path.join(bin, onWin ? `${name}.cmd` : name);
    if (!fs.existsSync(f)) fs.writeFileSync(f, onWin ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  const js = path.join(bin, 'orca.js');
  // The path is written into the fake itself: a step's child gets only the allowed env, so no variable would reach it (#728).
  const log = argvFile ? `\nrequire('node:fs').appendFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)) + '\\n');` : '';
  fs.writeFileSync(js, `const dry = process.argv.includes('--dry-run'); const answer = ${JSON.stringify(dryRun ? { ok: dryRun, rest: plan } : { ok: plan, rest: plan })};${log}\nconsole.log(JSON.stringify(dry ? answer.ok : answer.rest, null, 2));\n`);
  if (onWin) fs.writeFileSync(path.join(bin, 'orca.cmd'), `@echo off\r\n"${process.execPath}" "${js}" %*\r\n`, { mode: 0o755 });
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
// A junction needs no privilege on Windows (a 'dir' symlink throws EPERM there); POSIX ignores the type.
function lay(home, x, onWin = win) {
  for (const d of x.dirs) fs.mkdirSync(d, { recursive: true });
  for (const [l, t] of x.links) { fs.rmSync(l, { recursive: true, force: true }); fs.symlinkSync(t, l, onWin ? 'junction' : 'dir'); }
  for (const [f, c] of x.files) fs.writeFileSync(f, c);
}

// The engine with a throwaway HOME; PATH holds the fake `orca` first (and the real node), unless `path` says otherwise.
const HIDE_APP = `data:text/javascript,${encodeURIComponent("import fs from 'node:fs'; const real = fs.existsSync; fs.existsSync = (p) => !/Orca\\.app|Programs.orca.resources/.test(String(p)) && real(p);")}`;
const lean = (home, args, { bin, env = {} } = {}) => spawnSync(process.execPath, ['--import', HIDE_APP, LEAN, '--home', home, '--yes', ...args], {
  encoding: 'utf8', timeout: 60000, env: hermeticEnv(home, { NVM_DIR: path.join(home, '.nvm'), ...(bin && { PATH: bin }), ...env }),
});
const state = (home) => JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));

test('orcaCliPath: PATH first, else the folder Orca\'s installer ships', () => {
  assert.equal(orcaCliPath({ platform: 'darwin', env: {}, find: (b) => (b === 'orca' ? '/usr/local/bin/orca' : null) }), '/usr/local/bin/orca');
  const macPath = '/Applications/Orca.app/Contents/Resources/bin/orca';
  assert.equal(orcaCliPath({ platform: 'darwin', env: {}, find: () => null, exists: (p) => p === macPath }), macPath);
  const winPath = path.win32.join('C:\\Local', 'Programs', 'orca', 'resources', 'bin', 'orca.exe');
  assert.equal(orcaCliPath({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Local' }, find: () => null, exists: (p) => p === winPath }), winPath);
  assert.equal(orcaCliPath({ platform: 'win32', env: { PATH: '' }, find: () => null, exists: () => false }), null, 'no LOCALAPPDATA, no guess');
  assert.equal(orcaCliPath({ platform: 'darwin', env: { PATH: '' }, find: () => null, exists: () => false }), null);
  // `where.exe` prints `C:\...\orca.exe`: a POSIX dirname would answer `.` for it and lose Orca on every Windows PATH (#728).
  const winDir = 'C:\\Tools\\Orca';
  assert.equal(whereFirstIn('C:\\Tools\\Orca\\orca.exe', { Path: `${winDir};C:\\Windows` }, true), 'C:\\Tools\\Orca\\orca.exe', 'a backslash dir is matched, not `.`');
  assert.equal(whereFirstIn('C:\\Tools\\Orca\\orca.exe', { Path: 'C:\\Other' }, true), null, 'a folder outside the PATH is not an answer');
  const seen = [];
  orcaCliPath({ platform: 'darwin', env: { PATH: '/somewhere/bin' }, find: (b, e) => { seen.push([b, e?.PATH]); return null; }, exists: () => false });
  assert.deepEqual(seen, [['orca', '/somewhere/bin']], 'the caller\'s PATH decides which `orca` is found');
  // The real lookup: a `orca` that is not on this machine's PATH must not be found (it used to read process.env instead).
  const empty = tmp();
  assert.equal(orcaCliPath({ platform: 'linux', env: { PATH: empty }, exists: () => false }), null, 'not on the given PATH: not found');
  fs.rmSync(empty, { recursive: true, force: true });
});

test('orcaCliPath: a PATH `orca.cmd` becomes the orca.exe beside it (#842)', () => {
  // Orca's orca.cmd only forwards to its sibling orca.exe; its `if /I "%~1"=="..."` breaks when cmd.exe re-parses the line.
  const cmd = 'C:\\Programs\\orca\\resources\\bin\\orca.cmd';
  const exe = 'C:\\Programs\\orca\\resources\\bin\\orca.exe';
  const winFs = (present) => (p) => present.includes(p);
  assert.equal(orcaCliPath({ platform: 'win32', env: {}, find: () => cmd, exists: winFs([exe]) }), exe, 'orca.exe beside it wins');
  assert.equal(orcaCliPath({ platform: 'win32', env: {}, find: () => cmd.replace('.cmd', '.CMD'), exists: winFs([exe]) }), exe, 'the .cmd match ignores case');
  assert.equal(orcaCliPath({ platform: 'win32', env: {}, find: () => cmd, exists: winFs([]) }), cmd, 'no orca.exe: the found .cmd stays');
  assert.equal(orcaCliPath({ platform: 'win32', env: {}, find: () => 'C:\\Tools\\orca.exe', exists: () => { throw new Error('not consulted'); } }), 'C:\\Tools\\orca.exe', 'a non-.cmd PATH hit is returned unchanged');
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

test('orca missing: every Orca step is skipped with one clear row, and a bare `orca` is never spawned', () => {
  const home = tmp();
  // A PATH with node and nothing else: the real lookup must not fall back to this machine's Orca.app (#728).
  // hermeticEnv's PATH holds only a temp node shim.
  const env = hermeticEnv(tmp());
  try {
    const rows = terminalCommands({ home, terminals: ['orca'], agents: ['claude'], network: {}, env, find: (b, e) => whereFirst(b, e), exists: () => false })
      .filter((x) => x.tool === 'orca');
    assert.equal(rows.length, 1, 'one Orca row even when the lookup fails');
    assert.equal(rows[0].manual, true, 'a skip row: nothing to run');
    assert.deepEqual(rows[0].run, [], 'no bare `orca` reaches the shell');
    assert.match(rows[0].desc, /orca.*not found/i, 'the row says the binary was not found');
    // The real install too: the plan says so and no `orca skills` call is made (the fake, were it reached, would log one).
    const log = path.join(home, 'argv.log');
    const bin = fakeOrca(home, { argvFile: log });
    fs.rmSync(path.join(bin, win ? 'orca.cmd' : 'orca'));
    const r = lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin });
    const argvRuns = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    assert.ok(!argvRuns.includes('skills'), 'no `orca skills` call without a binary');
    assert.match(r.stdout, /Orca skills skipped/, 'the install says it skipped the Orca skills');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('orca skills install: --force only when the dry run says the shared copy is someone else\'s (`leave`)', () => {
  const home = tmp();
  const base = { home, terminals: ['orca'], agents: ['claude'], network: {} };
  // `find: whereFirst` asks the PATH given (a bare `sh` lets libuv's own search win, #728).
  // Every planned row that runs `orca skills install`; the forced migration is the one whose argv carries --force.
  // Only the steps that run `orca` itself (the plan's first word); the Skills CLI rows (`npx … skills`) are not Orca's.
  const argv = (e, { find } = {}) => terminalCommands({ ...base, env: e, ...(find && { find, exists: () => false }) }).filter((c) => /[\\/]orca(\.exe|\.cmd)?$/.test(c.run.flat()[0] ?? '') || c.run.flat()[0] === 'orca').map((c) => c.run.flat().filter((a) => a === '--force'));
  const leave = (h) => ({ plan: { scope: 'global', skills: [{ name: 'orca-cli', ops: [{ path: path.join(h, '.agents', 'skills', 'orca-cli'), kind: 'leave' }] }] } });
  try {
    fs.mkdirSync(path.join(home, '.agents', 'skills', 'orca-cli'), { recursive: true });
    fs.writeFileSync(path.join(home, '.agents', 'skills', 'orca-cli', 'SKILL.md'), 'from the Skills CLI');
    const foreign = fakeOrca(home, { dryRun: leave(home) });
    const rows = terminalCommands({ ...base, env: { PATH: foreign } }).filter((c) => c.tool === 'orca');
    const uniqq = (h) => ({ plan: { scope: 'global', skills: [{ name: 'orca-cli', ops: [{ path: path.join(h, '.agents', 'skills', 'orca-cli'), kind: 'leave', observed: 'foreign' }] }] } });
    const forced = fakeOrca(home, { dryRun: uniqq(home) });
    fs.mkdirSync(path.join(home, '.agents', 'skills', 'orca-cli'), { recursive: true });
    fs.writeFileSync(path.join(home, '.agents', 'skills', 'orca-cli', 'SKILL.md'), 'from the Skills CLI');
    assert.deepEqual(terminalCommands({ ...base, env: { PATH: forced } }).filter((c) => c.tool === 'orca').map((c) => c.desc), ['Replace the copies in ~/.agents/skills another tool wrote (Orca moves them to ~/.agents/.orca-skill-backups first)'], 'one step: the forced migration replaces the plain install'); // literal-tilde: the step's own description uses `~` for the user's home
    assert.deepEqual(rows[0].run.flat().filter((a) => a === '--force'), ['--force']);
    assert.equal(rows[0].orcaPlan, true, 'the forced run records its plan like the plain one');
    assert.deepEqual(rows[0].undo, [], 'nothing runs on --uninstall: the digest-checked file records are enough');
    assert.deepEqual(argv({ PATH: foreign }), [['--force']], 'one install command: the migration replaces the plain install, never both');

    const ours = fakeOrca(home, { dryRun: planFor(home, { dryRun: true }) });
    assert.deepEqual(argv({ PATH: ours }), [[]], 'a copy Orca wrote itself (`write`) is updated without --force');

    // The forced run recorded its rows through lean.mjs; then Orca's own next install moved one away (e.g. a --force
    // migration). That missing row must not stop --uninstall, and no row may be dropped from state.json (#728).
    const log = path.join(home, 'argv.log');
    const forcedRows = fakeOrca(home, { plan: planFor(home), dryRun: leave(home), argvFile: log });
    lay(home, installed(home));
    assert.equal(lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin: forcedRows }).status, 0);
    const installs = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((a) => a.includes('install') && !a.includes('--dry-run'));
    assert.equal(installs.length, 1, 'lean.mjs runs the install once');
    assert.ok(installs[0].includes('--force'), 'the `leave` dry run makes it the forced one');
    assert.equal(state(home).files.filter((f) => f.tool === 'orca').length, SKILLS.length * 2, 'the forced run records its rows');
    fs.rmSync(path.join(home, '.agents', 'skills', 'orca-cli'), { recursive: true, force: true });
    const u = lean(home, ['--uninstall'], { bin: forcedRows });
    assert.equal(u.status, 0, `${u.stdout}\n${u.stderr}`);
    assert.match(u.stdout, /Uninstalled\./, 'a row whose path is gone does not stop --uninstall');
    for (const s of ['orchestration', 'orca-computer-use']) assert.ok(!fs.existsSync(path.join(home, '.agents', 'skills', s)), `${s}: the unchanged copy goes`);
    // No Orca: run with the real `find` on a PATH that cannot hold it (a bare `sh` swallows a minimal env, #728).
    const saved = process.env;
    const bare = hermeticEnv(tmp()).PATH;
    process.env = { ...saved, PATH: bare };
    try { assert.deepEqual(argv({ PATH: bare }, { find: (b, e) => whereFirst(b, e) }), [], 'no Orca: no install row, so nothing to force'); } finally { process.env = saved; }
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
  // The step log keeps the `$ argv` header and one JSON line: the plan is still found.
  assert.equal(parseOrcaPlan(`$ /usr/local/bin/orca skills install --json\n${out}`)?.skills[0].name, 'orca-cli');
  // Progress lines first, then the object over many pretty-printed lines: the last JSON value is the plan, not the first `{`.
  const progress = ['Installing orca-cli (1/3)…', 'linking into ~/.claude/skills', '{"step": {"done": 1}}', 'Installing orchestration (2/3)…'].join('\n');
  assert.equal(parseOrcaPlan(`${progress}\n${out}`)?.skills.length, 1, 'progress lines before a pretty-printed plan do not hide it');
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
  const bin = fakeOrca(home, { plan: planFor(home), dryRun: planFor(home, { dryRun: true }) });
  try {
    lay(home, installed(home));
    const r = lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const files = state(home).files.filter((f) => f.tool === 'orca');
    assert.deepEqual(files.map((f) => [f.skill, f.path.replace(home, '$HOME').split(path.sep).join('/')]).sort(), SKILLS.flatMap((s) => [
      [s, `$HOME/.agents/skills/${s}`], [s, `$HOME/.claude/skills/${s}`],
    ]).sort(), 'every write and link the install printed is recorded under HOME');
    for (const f of files) assert.ok(f.hash, `${f.path} has a digest`);
    const link = files.find((f) => f.path.endsWith(path.join('.claude', 'skills', 'orca-cli')));
    assert.equal(link.hash.replace(/[\\/]$/, ''), `link:${path.join(home, '.agents', 'skills', 'orca-cli')}`, 'a link is recorded by its target, never followed');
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

    // The run above kept a step log; --verbose keeps none, and it must read the plan too (#728). The fake prints it
    // pretty-printed over more than 20 lines, so only a run that keeps the whole output records a row.
    const fresh = tmp();
    const freshBin = fakeOrca(fresh, { plan: planFor(fresh), dryRun: planFor(fresh, { dryRun: true }) });
    try {
      lay(fresh, installed(fresh));
      const verbose = lean(fresh, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core', '--verbose'], { bin: freshBin });
      assert.equal(verbose.status, 0, `${verbose.stdout}\n${verbose.stderr}`);
      assert.deepEqual(state(fresh).files.filter((f) => f.tool === 'orca').map((f) => [f.skill, f.path.replace(fresh, '$HOME').split(path.sep).join('/')]).sort(), SKILLS.flatMap((s) => [
        [s, `$HOME/.agents/skills/${s}`], [s, `$HOME/.claude/skills/${s}`],
      ]).sort(), '--verbose: no step log, the whole output is still read');
    } finally { fs.rmSync(fresh, { recursive: true, force: true }); }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

test('orcaSkillsToReplace: no orca means no probe, never a bare `orca`', () => {
  const calls = [];
  const found = orcaSkillsToReplace({ home: tmp(), agents: ['claude'], platform: 'darwin', env: {}, find: () => null, exists: () => false, run: (argv) => { calls.push(argv); return { ok: false, out: '' }; } });
  assert.deepEqual(found, []);
  assert.deepEqual(calls, [], 'nothing is spawned');
});

test('parseOrcaPlan: text printed after the object is ignored', () => {
  const out = JSON.stringify({ plan: { skills: [{ name: 'orca-cli', ops: [{ path: '/s/a "}" {', kind: 'write' }] }] } }, null, 2);
  for (const after of ['(node:1) Warning: something {odd}', 'done', '}']) assert.equal(parseOrcaPlan(`${out}\n${after}\n`)?.skills[0].name, 'orca-cli', after);
});

test('run keep without a step log: tail holds stdout only, so a stderr line cannot break the plan', () => {
  const tail = [];
  const script = "console.log(JSON.stringify({ plan: { skills: [] } }, null, 2)); console.error('warning: {noise')";
  assert.equal(system.run([process.execPath, '-e', script], { log: () => {}, tail, keep: true, json: true }), true);
  assert.deepEqual(JSON.parse(tail.join('\n')), { plan: { skills: [] } });
});

test('install records only a skill\'s own folder: a plan naming any other path never becomes deletable', () => {
  const home = tmp();
  const other = path.join(home, '.agents');
  const plan = planFor(home);
  plan.plan.skills[0].ops.push({ path: other, kind: 'write' });
  const bin = fakeOrca(home, { plan, dryRun: planFor(home) });
  try {
    lay(home, installed(home));
    const r = lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual(state(home).files.filter((f) => f.path === other), []);
    assert.match(r.stdout, /not recorded/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('Windows fixtures: .cmd stubs for git and npx, junctions instead of dir symlinks', (t) => {
  const home = tmp();
  try {
    const bin = fakeOrca(home, { onWin: true });
    for (const name of ['git', 'npx', 'orca']) assert.ok(fs.existsSync(path.join(bin, `${name}.cmd`)), `${name}.cmd`);
    const link = t.mock.method(fs, 'symlinkSync', () => {});
    lay(home, installed(home, ['orca-cli']), true);
    assert.deepEqual(link.mock.calls.map((c) => c.arguments[2]), ['junction']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('summary tips: a missing orca on Windows is one "Install CLI & Skills" tip, looked up on the given PATH', () => {
  const tips = (find) => stillNeeded({ home: tmp(), terminals: ['orca'], agents: ['claude'], platform: 'win32', env: {}, exec: true, find, exists: () => false })
    .filter((t) => t.text.includes('Install CLI & Skills'));
  assert.equal(tips(() => null).length, 1);
  const onPath = tips(() => 'C:\\Orca\\orca.exe');
  assert.equal(onPath.length, 1);
  assert.equal(onPath[0].check(), true, 'the check asks the same lookup, not this process\'s PATH');
});

// In a child with a timeout: a synchronous endless loop cannot be stopped by --test-timeout.
test('parseOrcaPlan: output that starts with a non-plan object returns null instead of looping forever', () => {
  const src = `import { parseOrcaPlan } from ${JSON.stringify(new URL('../scripts/lib/terminals.mjs', import.meta.url).href)}; console.log(parseOrcaPlan('{"ok":false}'), parseOrcaPlan('{ broken'));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8', timeout: 10000 });
  assert.equal(r.stdout.trim(), 'null null');
});

// Orca takes its home from the environment, not from a flag: without this, `--home X` would write into the real HOME.
test('--home: the probe and the install both give Orca that folder as HOME and USERPROFILE', () => {
  const home = tmp();
  const other = tmp();
  const seen = [];
  try {
    const run = (argv, timeout, env) => { seen.push(env); return { ok: false, out: '' }; };
    const [cmd] = terminalCommands({ home, terminals: ['orca'], agents: ['claude'], network: {}, env: { PATH: '/p', HOME: other, GITHUB_TOKEN: 'x' }, find: () => '/p/orca', run });
    assert.deepEqual(cmd.env, { HOME: home, USERPROFILE: home });
    assert.deepEqual([seen[0].HOME, seen[0].USERPROFILE, seen[0].PATH, seen[0].GITHUB_TOKEN], [home, home, '/p', undefined], 'the probe: same home, no secrets');
    // Through the engine, with the process HOME somewhere else: every Orca child sees --home.
    const bin = fakeOrca(home);
    const log = path.join(home, 'home.log');
    fs.appendFileSync(path.join(bin, 'orca.js'), `require('node:fs').appendFileSync(${JSON.stringify(log)}, process.env.HOME + '|' + process.env.USERPROFILE + '\\n');\n`);
    lay(home, installed(home));
    const r = lean(home, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'], { bin, env: { HOME: other, USERPROFILE: other } });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(lines.length, 2, 'probe and install');
    assert.deepEqual([...new Set(lines)], [`${home}|${home}`]);
  } finally { for (const d of [home, other]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('--uninstall of a `replace` row says where Orca put the original copy, once', () => {
  const home = tmp();
  try {
    const rows = ['orca-cli', 'orchestration'].map((name) => {
      const p = path.join(home, '.agents', 'skills', name);
      fs.mkdirSync(p, { recursive: true });
      return { kind: 'orca-skill', path: p, home, skill: name, action: 'replace', hash: digestPath(p) };
    });
    const backups = path.join(home, '.agents', '.orca-skill-backups');
    fs.mkdirSync(backups);
    const report = undo(rows, [home]);
    assert.deepEqual(report.filter(([, p]) => p === backups), [['your original is in', backups]]);
    assert.equal(report.filter(([what]) => what === 'removed').length, 2);
    assert.ok(fs.existsSync(backups), 'the backup is never touched');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('orca missing: the skip row is not a failure, and no empty command is printed by the plan, the install or --doctor', () => {
  const home = tmp();
  try {
    const bin = fakeOrca(home);
    fs.rmSync(path.join(bin, win ? 'orca.cmd' : 'orca'));
    const args = ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca', '--no-core'];
    for (const [name, extra] of [['plan', ['--dry-run']], ['install', []], ['verbose', ['--verbose']], ['doctor', ['--doctor']]]) {
      const r = lean(home, name === 'doctor' ? extra : [...args, ...extra], { bin });
      assert.doesNotMatch(r.stdout, /^\s*\$\s*$/m, `${name}: no blank command`);
      if (name !== 'doctor') {
        assert.match(r.stdout, /Orca skills skipped/, name);
        assert.equal(r.status, 0, `${name}: ${r.stdout}\n${r.stderr}`);
      }
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// Windows CI: PATH spells the temp folder in 8.3 short form, `where.exe` prints the long one. Simulated on any host.
test('whereFirstIn win32: a PATH entry in 8.3 short form holds the long path `where.exe` prints', () => {
  const env = { Path: 'D:\\tmp\\RUNNER~1\\bin;C:\\Windows', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  const realpath = (p) => p.replace('RUNNER~1', 'runneradmin');
  assert.equal(whereFirstIn('D:\\tmp\\runneradmin\\bin\\orca.cmd', env, true, realpath), 'D:\\tmp\\RUNNER~1\\bin\\orca.cmd', 'found, in the PATH\'s own spelling');
  assert.equal(whereFirstIn('D:\\tmp\\someone\\bin\\orca.cmd', env, true, realpath), null, 'another folder is still not an answer');
});

// Windows CI: `where.exe orca` also lists files nothing can spawn: an extensionless script, or `orca.js` (.JS is in PATHEXT).
const winWhere = (...names) => (b, e) => whereFirst(b, e, { win: true, all: () => names.map((n) => `D:\\tmp\\bin\\${n}`), realpath: (p) => p });
const winOrca = (...names) => orcaCliPath({ platform: 'win32', env: { PATH: 'D:\\tmp\\bin' }, find: winWhere(...names), exists: () => false });

test('whereFirst win32: only `orca.js` on the PATH means orca is missing', () => {
  assert.equal(winOrca('orca.js'), null);
});

test('whereFirst win32: an extensionless `orca` listed first does not hide `orca.cmd`', () => {
  assert.equal(winOrca('orca', 'orca.cmd'), 'D:\\tmp\\bin\\orca.cmd');
});
