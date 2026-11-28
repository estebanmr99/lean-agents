import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'fail-first.sh');

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-fail-first-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'user.email', 't@example.com');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', type: 'module' }));
  fs.writeFileSync(path.join(dir, 'src.mjs'), 'export const value = 1;\n');
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(SCRIPT, path.join(dir, 'scripts', 'fail-first.sh'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'fail-first-changes.sh'), path.join(dir, 'scripts', 'fail-first-changes.sh'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  const base = git(dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'src.mjs'), 'export const value = 2;\n');
  fs.mkdirSync(path.join(dir, 'tests'));
  fs.writeFileSync(
    path.join(dir, 'tests', 'x.test.mjs'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { value } from '../src.mjs';\ntest('fixed', () => assert.equal(value, 2));\n",
  );
  fs.writeFileSync(
    path.join(dir, 'tests', 'p.test.mjs'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { value } from '../src.mjs';\ntest('always', () => assert.ok(value >= 1));\n",
  );
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'fix');
  return { dir, base };
}

function run(dir, ...args) {
  const env = { ...process.env, FAIL_FIRST_NPM: ':' };
  // Running `node --test` inside `node --test` otherwise skips the child files.
  delete env.NODE_TEST_CONTEXT;
  return spawnSync('bash', [path.join(dir, 'scripts', 'fail-first.sh'), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env,
  });
}

function changes(dir, base, head) {
  return spawnSync('bash', [path.join(dir, 'scripts', 'fail-first-changes.sh'), base, head], {
    cwd: dir,
    encoding: 'utf8',
  });
}

const skips = process.platform === 'win32' ? { skip: 'fail-first.sh is a bash script' } : {};

test('fail-first: a test for the fix fails on base', skips, () => {
  const { dir, base } = makeRepo();
  const r = run(dir, base, 'tests/x.test.mjs');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^FAILS-ON-BASE tests\/x\.test\.mjs$/m);
  assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1);
});

test('fail-first: a test that also passes on base exits 1', skips, () => {
  const { dir, base } = makeRepo();
  const r = run(dir, base, 'tests/p.test.mjs');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /^PASSES-ON-BASE tests\/p\.test\.mjs$/m);
  assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1);
});

test('fail-first: bad arguments exit 2 with usage', skips, () => {
  const { dir, base } = makeRepo();
  for (const args of [['missing-sha', 'tests/x.test.mjs'], [base], [base, '../x.test.mjs']]) {
    const r = run(dir, ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /^usage: fail-first\.sh /);
    assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1);
  }
});

test('fail-first-changes: renames, install scripts and docs-only diffs', skips, () => {
  const { dir } = makeRepo();
  const commit = (msg) => {
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', msg);
    return git(dir, 'rev-parse', 'HEAD');
  };
  let base = git(dir, 'rev-parse', 'HEAD');

  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'x.md'), 'x\n');
  let head = commit('docs');
  let r = changes(dir, base, head);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^code: no$/m);
  assert.doesNotMatch(r.stdout, /^tests:/m);
  base = head;

  fs.writeFileSync(path.join(dir, 'install.sh'), '#!/bin/sh\n');
  head = commit('install.sh');
  r = changes(dir, base, head);
  assert.match(r.stdout, /^code: yes$/m);
  assert.doesNotMatch(r.stdout, /^tests:/m);
  base = head;

  fs.writeFileSync(path.join(dir, 'scripts', 'a.sh'), '#!/bin/sh\n');
  base = commit('add scripts/a.sh');
  git(dir, 'mv', 'scripts/a.sh', 'scripts/b.sh');
  fs.appendFileSync(path.join(dir, 'scripts', 'b.sh'), '# edit\n');
  head = commit('rename and edit scripts/b.sh');
  r = changes(dir, base, head);
  assert.match(r.stdout, /^code: yes$/m);
  base = head;

  fs.writeFileSync(path.join(dir, 'tests', 'r.test.mjs'), "import { test } from 'node:test';\ntest('r', () => {});\n");
  base = commit('add tests/r.test.mjs');
  git(dir, 'mv', 'tests/r.test.mjs', 'tests/s.test.mjs');
  fs.appendFileSync(path.join(dir, 'tests', 's.test.mjs'), "test('s', () => {});\n");
  head = commit('rename and edit tests/s.test.mjs');
  r = changes(dir, base, head);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^tests: tests\/s\.test\.mjs$/m);
  assert.match(r.stdout, /^code: no$/m);
});

test('fail-first-changes fails closed when the base commit is missing', skips, () => {
  const { dir } = makeRepo();
  const r = changes(dir, 'deadbeef', 'HEAD');
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stdout, /^code:/m);
  assert.match(r.stderr, /bad base or head/);
});

test('fail-first: the CI job runs only on pull requests with no expressions in run blocks', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const lines = ci.split('\n');
  const start = lines.indexOf('  fail-first:');
  assert.ok(start >= 0, 'fail-first job is missing');
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^  [A-Za-z0-9_-]+:$/.test(lines[i])) { end = i; break; }
  }
  const job = lines.slice(start, end);
  const text = job.join('\n');
  assert.match(text, /ubuntu-latest/);
  assert.match(text, /fetch-depth: 0/);
  assert.match(text, /github\.event_name == 'pull_request'/);
  for (let i = 0; i < job.length; i += 1) {
    const m = job[i].match(/^(\s*)run:\s*(\|.*)?$/);
    if (!m) continue;
    const indent = m[1].length;
    assert.ok(!(m[2] || '').includes('${{'), job[i]);
    let j = i + 1;
    while (j < job.length && (job[j].trim() === '' || job[j].match(/^\s*/)[0].length > indent)) {
      assert.ok(!job[j].includes('${{'), job[j]);
      j += 1;
    }
  }
});