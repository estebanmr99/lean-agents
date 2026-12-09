// The #811 hermetic test step must resolve Node from the job's own PATH, not from a workflow context, and must run
// scripts/run-tests.mjs (what npm test runs). The old step read ${{ env.RUNNER_TOOL_CACHE }}/node/22.*/bin/node, which is
// never set in the workflow env context and cannot glob inside quotes: CI failed with exit 127, No such file or directory.
// The empty env also dropped Git for Windows' cmd dir, so the Windows step keeps git's dir on PATH and no Node dir beyond
// setup-node's.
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

// The env -i line that starts the runner; everything else in it is the allowlist of what the step passes.
function envLine(run) {
  return run.split('\n').map((l) => l.trim()).filter((l) => /\benv -i\b/.test(l));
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
    const env = envLine(run);
    assert.equal(env.length, 1, `${name}: one env -i run`);
    assert.match(env[0], /^env -i PATH="\$\(dirname "\$NODE"\):\/usr\/bin:\/bin" /, `${name}: PATH is the Node dir and the system dirs only`);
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
    const env = envLine(run);
    assert.equal(env.length, 1, `${name}: one env -i run`);
    assert.match(env[0], /^env -i PATH="\$\(dirname "\$NODE"\):\/usr\/bin:\/bin" .*scripts\/run-tests\.mjs/, `${name}: run the npm test runner`);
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
  // Git for Windows keeps git.exe in cmd and where.exe cannot read an MSYS path, so the Windows step hands over the
  // job's own PATH in its Windows form, read from the process block. Nothing else from the job is passed, so no secret is
  // logged.
  assert.match(win, /WIN_PATH="\$\(tr '\\n\\0' '  ' < \/proc\/\$\$\/environ/, 'the Windows PATH travels too');
  assert.match(win, /\$WIN_PATH"/, 'and is passed to env -i');
  const allowed = ['SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'MSYS2_[A-Z_]+', 'MSYSTEM', 'MSYS'];
  const names = /grep -E '\^\(([^)]*)\)/.exec(win)[1].replace(/\|=|=$/g, '').split('|');
  assert.deepEqual(names, allowed, 'only the system variables, plus PATH by its own name');
  // Without node_modules the unit gate measured nothing, so the job installs them first.
  assert.ok(ci.indexOf('- run: npm ci') > 0 && ci.indexOf('- run: npm ci') < ci.indexOf('Unit gate (npm test)'), 'npm ci runs before the unit gate');
  assert.match(step(ci, 'Unit gate (npm test)').run, /^npm test$/m);
});
