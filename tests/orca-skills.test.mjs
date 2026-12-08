// #728: Orca's skills install: detect `orca`, read its --json plan, copy it into state, and take back only what Orca wrote.
// The plan JSON shape is the real one (Orca CLI 1.4.280 on macOS, 2026-12-08): `{ plan: { skills: [{ name, ops: [{ path, kind }] }] } }`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { terminalCommands, orcaCliPath, orcaPlanArg, parseOrcaPlan, orcaPlannedChanges, stillNeeded } from '../scripts/lib/terminals.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPLY = path.join(ROOT, 'scripts', 'lib', 'orca-skills-apply.mjs');
const win = process.platform === 'win32';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orca-skills-'));
const ORCA_AGENTS = ['claude', 'opencode-v2', 'vscode-copilot'];

// A stand-in binary: prints the given plan, and on `--dry-run` pretends Orca found another writer's copy (`replace`).
function fakeOrca(home, { plan } = {}) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const shared = path.join(home, '.agents', 'skills', 'orca-cli');
  const body = plan ?? { plan: { scope: 'global', skills: [
    { name: 'orca-cli', ops: [{ path: shared, kind: 'replace' }, { path: path.join(home, '.claude', 'skills', 'orca-cli'), kind: 'link' }] },
    { name: 'orchestration', ops: [{ path: path.join(home, '.agents', 'skills', 'orchestration'), kind: 'write' }] },
  ] } };
  const script = path.join(bin, win ? 'orca.cmd' : 'orca');
  fs.writeFileSync(script, win
    ? `@echo off\r\necho ${JSON.stringify(JSON.stringify(body))}\r\nexit /b 0\r\n`
    : `#!/bin/sh\necho '${JSON.stringify(body)}'\n`, { mode: 0o755 });
  return { dir: bin, script };
}

// The engine appends the plan to the undo's command line (`-- <JSON>`); the folder a run adds is what the install prints.
const apply = (home, plan, verbose = false) => spawnSync(process.execPath, [APPLY, plan], {
  encoding: 'utf8', input: verbose ? 'the install output' : undefined, env: { ...process.env, HOME: home, USERPROFILE: home, LEAN_AGENTS_STATE: path.join(home, 'state.json') },
});
const readState = (home) => JSON.parse(fs.readFileSync(path.join(home, 'state.json'), 'utf8'));

test('orcaCliPath: PATH first, else the folder Orca\'s installer ships', () => {
  assert.equal(orcaCliPath({ platform: 'darwin', env: {}, find: (b) => (b === 'orca' ? '/usr/local/bin/orca' : null) }), '/usr/local/bin/orca');
  assert.equal(orcaCliPath({ platform: 'darwin', env: {}, find: () => null, exists: (p) => p === '/Applications/Orca.app/Contents/Resources/bin/orca' }), '/Applications/Orca.app/Contents/Resources/bin/orca');
  const winPath = path.win32.join('C:\\Local', 'Programs', 'orca', 'resources', 'bin', 'orca.exe');
  assert.equal(orcaCliPath({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Local' }, find: () => null, exists: (p) => p === winPath }), winPath);
  assert.equal(orcaCliPath({ platform: 'win32', env: {}, find: () => null, exists: () => false }), null, 'no LOCALAPPDATA, no guess');
  assert.equal(orcaCliPath({ platform: 'darwin', env: {}, find: () => null, exists: () => false }), null);
});

test('orca skills install: the three default skills, Orca --agent names, no Skills CLI copy', () => {
  const exec = fakeOrca(tmp());
  const old = { PATH: process.env.PATH, CLI: process.env.LEAN_AGENTS_ORCA_CLI };
  try {
    process.env.PATH = `${exec.dir}${path.delimiter}${old.PATH}`;
    process.env.LEAN_AGENTS_ORCA_CLI = exec.script;
    const cmd = terminalCommands({ home: exec.dir, terminals: ['orca'], agents: ORCA_AGENTS, network: {}, env: {} }).find((c) => c.tool === 'orca' && c.run.flat().includes('skills'));
    assert.ok(cmd, 'the Orca skills step is planned');
    const argv = cmd.run.flat();
    assert.equal(argv[0], exec.script, 'the resolved binary, not a bare name');
    for (const s of ['orca-cli', 'orchestration', 'orca-computer-use']) assert.ok(argv.includes(s), `${s} is installed`);
    assert.equal(argv[argv.indexOf('--agent') + 1], 'claude,opencode2,copilot', 'Orca ids, not Skills CLI names');
    assert.ok(argv.includes('--json'));
    assert.ok(!argv.includes('--force'), 'no dry run said replace: no force');
    assert.ok(!JSON.stringify(cmd).includes('skills@'), 'no Skills CLI call at all');
    assert.ok(cmd.undo.some((u) => u.join(' ').includes('orca-skills-apply.mjs')), 'the undo records what Orca wrote');
  } finally {
    process.env.PATH = old.PATH;
    if (old.CLI === undefined) delete process.env.LEAN_AGENTS_ORCA_CLI; else process.env.LEAN_AGENTS_ORCA_CLI = old.CLI;
  }
});

test('orca skills install: --force only when the dry run plans a replace', () => {
  const home = tmp();
  const old = { PATH: process.env.PATH, CLI: process.env.LEAN_AGENTS_ORCA_CLI, FORCE: process.env.LEAN_AGENTS_ORCA_SKILL_FORCE };
  try {
    // No `orca` on PATH: the dry run cannot run, so no step may guess --force.
    delete process.env.LEAN_AGENTS_ORCA_CLI;
    process.env.LEAN_AGENTS_ORCA_SKILL_FORCE = '1';
    const plain = terminalCommands({ home, terminals: ['orca'], agents: ['claude'], network: {}, env: process.env }).find((c) => c.tool === 'orca').run.flat();
    assert.ok(!plain.includes('--force'), 'a failed dry run never forces');

    const exec = fakeOrca(home);
    process.env.PATH = `${exec.dir}${path.delimiter}${old.PATH}`;
    // The dry run (fake) plans `replace` on the shared copy: the default run leaves it alone, the opt-in run forces.
    // Orca's presence and this switch are read at run time; `env` only carries a run's values (the PATH changes already applied).
    const verb = (e) => terminalCommands({ home, terminals: ['orca'], agents: ['claude'], network: {}, env: e })
      .find((c) => c.run.flat().includes('skills')).run.flat().filter((a) => a === '--force');
    delete process.env.LEAN_AGENTS_ORCA_SKILL_FORCE;
    assert.deepEqual(verb(process.env), [], 'no LEAN_AGENTS_ORCA_SKILL_FORCE: no force');
    assert.deepEqual(verb({ ...process.env, LEAN_AGENTS_ORCA_SKILL_FORCE: '1' }), ['--force'], 'opt-in migration');
  } finally {
    process.env.PATH = old.PATH;
    if (old.CLI === undefined) delete process.env.LEAN_AGENTS_ORCA_CLI; else process.env.LEAN_AGENTS_ORCA_CLI = old.CLI;
    if (old.FORCE === undefined) delete process.env.LEAN_AGENTS_ORCA_SKILL_FORCE; else process.env.LEAN_AGENTS_ORCA_SKILL_FORCE = old.FORCE;
  }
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

test('orcaPlanArg: the plan the install printed, one line for the undo command', () => {
  const printed = JSON.stringify({ executed: true, plan: { skills: [{ name: 'orca-cli', ops: [{ path: '/s/a', kind: 'write' }] }] } }, null, 2).split('\n');
  const arg = orcaPlanArg(['$ orca skills install --json', ...printed, '[exit 0]']);
  assert.equal(arg[0], '--');
  assert.deepEqual(JSON.parse(arg[1]).plan.skills[0].ops, [{ path: '/s/a', kind: 'write' }]);
  assert.equal(orcaPlanArg(['no plan here', '[exit 0]']), null, 'nothing printed: nothing to record');
});

test('summary tips: the three Orca settings, printed not written (#728)', () => {
  const home = tmp();
  const texts = stillNeeded({ home, terminals: ['orca'], agents: ['claude'], exec: false, env: {} }).map((t) => t.text).join('\n');
  assert.match(texts, /Settings > Prompt cache timer/);
  assert.match(texts, /Keep computer awake/);
  assert.match(texts, /Auto-generate tab titles/);
  assert.match(texts, /restart Orca after env changes/, 'the existing Orca notes stay');
});

test('undo: removes only the unchanged write/link entries, leaves `keep` and edits alone', () => {
  const home = tmp();
  const shared = path.join(home, '.agents', 'skills', 'orca-cli');
  const link = path.join(home, '.claude', 'skills', 'orca-cli');
  const kept = path.join(home, '.agents', 'skills', 'orchestration');
  for (const d of [shared, kept]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(shared, link, 'dir');
  fs.writeFileSync(path.join(shared, 'SKILL.md'), 'mine');
  fs.writeFileSync(path.join(kept, 'SKILL.md'), 'kept');
  const plan = { plan: { skills: [
    { name: 'orca-cli', ops: [{ path: shared, kind: 'write' }, { path: link, kind: 'link' }] },
    { name: 'orchestration', ops: [{ path: kept, kind: 'keep' }] },
  ] } };
  const r = apply(home, `-- ${JSON.stringify(plan)}`);
  assert.equal(r.status, 0, r.stderr);
  const rec = readState(home).files;
  assert.deepEqual(rec.map((f) => [f.skill, f.action]).sort(), [['orca-cli', 'link'], ['orca-cli', 'write']], 'keep is not recorded');
  assert.equal(rec.find((f) => f.path === link).hash, `link:${fs.readlinkSync(link)}`, 'a link is recorded by its target, never followed');

  fs.writeFileSync(path.join(shared, 'SKILL.md'), 'edited by the user');
  // The record's undo at uninstall time: `node orca-skills-apply.mjs --undo -- <plan>` (the live log is empty by then).
  assert.equal(spawnSync(process.execPath, [APPLY, '--undo', '--', JSON.stringify(plan)], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, LEAN_AGENTS_STATE: path.join(home, 'state.json') } }).status, 0, 'lines are optional: --undo alone works');
  assert.equal(fs.readFileSync(path.join(shared, 'SKILL.md'), 'utf8'), 'edited by the user', 'a copy the user changed stays');
  assert.ok(fs.existsSync(kept), 'keep is never touched');
  assert.throws(() => fs.lstatSync(link), 'the untouched link goes');
  assert.deepEqual(readState(home).files, []);
});
