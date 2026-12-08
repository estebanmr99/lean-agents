// #728: Orca's install reports what it wrote; the engine keeps that plan on the undo's command line, and --uninstall
// hands it to the undo only while the recorded digest still matches. No engine run here: the step's pieces, wired as lean.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { orcaPlanArg } from '../scripts/lib/terminals.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPLY = path.join(ROOT, 'scripts', 'lib', 'orca-skills-apply.mjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-orca-'));
const state = path.join(home, '.config', 'lean-agents', 'state.json');
const shared = path.join(home, '.agents', 'skills', 'orca-cli');
const link = path.join(home, '.claude', 'skills', 'orca-cli');

test('install: the plan Orca printed is kept as one awkward-safe line; undo: only the untouched copy goes', () => {
  for (const d of [shared]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(shared, link, 'dir');
  fs.writeFileSync(path.join(shared, 'SKILL.md'), 'v1');
  const printed = JSON.stringify({ executed: true, plan: { scope: 'global', skills: [{ name: 'orca-cli', ops: [{ path: shared, kind: 'write' }, { path: link, kind: 'link' }] }] } }, null, 1);
  const planText = orcaPlanArg(['$ orca skills install --json', ...printed.split('\n'), '[exit 0]']);
  assert.deepEqual(planText.slice(0, 1), ['--']);

  const install = [process.execPath, APPLY, '--', ...planText.slice(1)]; // the engine's marker: the plan itself
  const undo = [process.execPath, APPLY, '--undo', ...planText];
  // No LEAN_AGENTS_STATE: the recorded undo runs with the engine's env, so it finds state.json under HOME.
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const done = spawnSync(install[0], install.slice(1), { encoding: 'utf8', env });
  assert.equal(done.status, 0, done.stderr);
  const rec = JSON.parse(fs.readFileSync(state, 'utf8')).files.filter((f) => f.tool === 'orca');
  assert.deepEqual(rec.map((f) => [f.skill, f.action]).sort(), [['orca-cli', 'link'], ['orca-cli', 'write']], 'what the install printed is what is recorded');

  fs.writeFileSync(path.join(shared, 'SKILL.md'), 'edited'); // the user changed it: no longer Orca's copy
  const uninstall = spawnSync(undo[0], undo.slice(1), { encoding: 'utf8', env });
  assert.equal(uninstall.status, 0, uninstall.stderr);
  assert.equal(fs.readFileSync(path.join(shared, 'SKILL.md'), 'utf8'), 'edited', 'a copy the user changed stays');
  assert.throws(() => fs.lstatSync(link), 'the untouched link goes');
  assert.deepEqual(JSON.parse(fs.readFileSync(state, 'utf8')).files, []);
});
