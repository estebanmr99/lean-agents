// #699 / #13 and #15: a skills removal with nothing left to remove is done; Bun's PATH entry is removed only if lean-agents added it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run, bunInstall } from '../scripts/lib/system.mjs';

const silent = () => {};
// A stand-in for `npx skills@x remove ...`: prints `out` and exits with `status`.
const skillsRemove = (out, status) => [process.execPath, '-e', `console.log(${JSON.stringify(out)}); process.exit(${status})`, 'skills@1.8.0', 'remove', 'caveman'];

test('#13: a skills remove that finds nothing to remove counts as done', () => {
  assert.equal(run(skillsRemove('SKILLS_NO_MATCHING_SKILLS', 1), { dryRun: false, log: silent }), true);
});

test('#13: a skills remove that fails for another reason still fails', () => {
  assert.equal(run(skillsRemove('some other error', 1), { dryRun: false, log: silent }), false);
});

test('#15: bun undo keeps the user PATH entry when it was already there at plan time', () => {
  const home = '/tmp/lean-699-bun';
  const undo = bunInstall(home, home, 'win32', null, 'x64', { userPath: () => true }).undo;
  assert.equal(undo.length, 1, 'only the binary removal, no PATH edit');
  assert.ok(!undo.some((argv) => argv[0] === 'powershell'));
});

test('#15: bun undo removes the PATH entry when lean-agents added it', () => {
  const home = '/tmp/lean-699-bun';
  const undo = bunInstall(home, home, 'win32', null, 'x64', { userPath: () => false }).undo;
  assert.equal(undo.length, 2);
  assert.equal(undo[1][0], 'powershell');
});
