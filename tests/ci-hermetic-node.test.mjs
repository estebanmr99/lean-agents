// The #811 hermetic test step must resolve Node from the job's own PATH, not from a workflow context, and must run
// scripts/run-tests.mjs (what npm test runs). The old step read ${{ env.RUNNER_TOOL_CACHE }}/node/22.*/bin/node, which is
// never set in the workflow env context and cannot glob inside quotes: CI failed with exit 127, No such file or directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');

// A step is its `- name:` line up to the next step or the end of the job; the run block is the `run: |` body.
export function step(text, name) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (i < 0) return null;
  const end = lines.findIndex((l, j) => j > i && /^\s*- (\s|\S)/.test(l) && !/^\S/.test(l) && /^ {6}- /.test(l));
  const block = lines.slice(i, end < 0 ? undefined : end);
  const r = block.findIndex((l) => /^\s*run: \|\s*$/.test(l));
  const run = [];
  if (r >= 0) {
    const ind = block[r].search(/\S/);
    for (let j = r + 1; j < block.length && (block[j].trim() === '' || block[j].search(/\S/) > ind); j++) run.push(block[j]);
  }
  // A one-line `run: npm test` is the command itself.
  const one = block.map((l) => l.match(/^\s*run: ([^|>].*)$/)?.[1]).find(Boolean);
  return { head: block.join('\n'), run: one ?? run.join('\n') };
}

test('#811: every hermetic step resolves Node with command -v, so no workflow context var or glob is read', () => {
  const steps = ci.split('\n').filter((l) => /- name: Hermetic Node 22 test/.test(l));
  assert.ok(steps.length >= 1, 'no hermetic test step');
  for (const name of steps.map((l) => l.replace(/^\s*- name: /, ''))) {
    const { head, run } = step(ci, name);
    assert.match(run, /^\s*NODE="\$\(command -v node\)"$/m, `${name}: Node must come from PATH`);
    assert.doesNotMatch(head + run, /\$\{\{\s*env\./, `${name}: a workflow context env is not set at step time`);
    assert.doesNotMatch(head + run, /bin\/node|\*/, `${name}: a glob never expands: no bin/node path, no *`);
    // No nvm or machine Node on PATH: the Node dir, then the system dirs only.
    assert.match(run, /env -i PATH="\$\(dirname "\$NODE"\):\/usr\/bin:\/bin" /, `${name}: PATH is the Node dir and the system dirs only`);
    assert.doesNotMatch(head + run, /NVM_HOME|NVM_SYMLINK|nodejs|\.nvm|Library\/Application Support/, `${name}: no nvm or machine Node dir`);
  }
});

test('#811: every hermetic step runs scripts/run-tests.mjs, the runner npm test uses, under an empty env', () => {
  const names = ci.split('\n').filter((l) => /- name: Hermetic Node 22 test/.test(l)).map((l) => l.replace(/^\s*- name: /, ''));
  assert.ok(names.length >= 1);
  const npmTest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.test;
  assert.equal(npmTest, 'node scripts/run-tests.mjs');
  for (const name of names) {
    const { run } = step(ci, name);
    assert.match(run, /env -i PATH="\$\(dirname "\$NODE"\):\/usr\/bin:\/bin" .*scripts\/run-tests\.mjs/, `${name}: run the npm test runner with env -i and only the system dirs after Node`);
    assert.equal((run.match(/env -i /g) ?? []).length, 1, `${name}: one env -i run`);
    // Throwaway HOME and NVM_DIR, so a test cannot read or write the real home or an nvm install.
    assert.match(run, /HOME="\$HOME_DIR"/);
    assert.match(run, /NVM_DIR="\$NVM_DIR"/);
  }
});

test('#811: the Windows step passes only the system variables a Windows Node needs, and CI runs npm test', () => {
  const win = step(ci, 'Hermetic Node 22 test (Windows)').run;
  assert.match(win, /SYSTEMROOT/);
  assert.match(win, /USERPROFILE|APPDATA/);
  assert.match(win, /TEMP\|TMP/);
  assert.match(win, /# .*(SYSTEMROOT|Windows Node)/, 'a comment says why the variables are passed');
  // The machine's Node dirs and nvm are never on the list.
  assert.doesNotMatch(win, /NVM_HOME|NVM_SYMLINK|nodejs\\\\|Program Files\\\\nodejs/i);
  assert.match(step(ci, 'Unit gate (npm test)').run, /^npm test$/m);
});
