import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALLOW, check, judge, MARKERS } from '../scripts/check-stale.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-stale-796-'));

// Same pure check main() runs, with the file read and git both faked: no subprocess, no shared cwd.
const scanLines = (file, lines) => check('/fake', process.cwd(), () => lines.join('\n'), () => [file]).map((h) => `${h.file}:${h.line}: ${h.marker}`);

test('check-stale: a marker on a plain docs line fails with file:line, no git repo involved', () => {
  assert.deepEqual(scanLines('docs/intro.md', ['# Intro', 'Install it into Copilot CLI today.']), ['docs/intro.md:2: Copilot CLI']);
});

test('check-stale: the same marker with "removed in 2.0.0" passes', () => {
  assert.deepEqual(judge('docs/intro.md', ['Install it into Copilot CLI today.', 'Copilot CLI was removed in 2.0.0.']),
    [{ file: 'docs/intro.md', line: 1, marker: 'Copilot CLI' }]);
  for (const word of ['legacy', 'not supported', 'unsupported', 'out of scope', 'cleanup', 'migrated']) {
    assert.deepEqual(judge('docs/intro.md', [`Copilot CLI: ${word}.`]), [], word);
  }
});

test('check-stale: the allow words are words, not prefixes', () => {
  assert.equal(judge('docs/intro.md', ['Copilot CLI ships every migrator tool.']).length, 1, 'migrat must match migrate, not any author name');
});

test('check-stale: a CHANGELOG.md or tests/ hit passes, and a path join is not GSD', () => {
  assert.deepEqual(judge('CHANGELOG.md', ['- OpenCode 1.x support', '- Copilot CLI adapter']), []);
  assert.deepEqual(judge('tests/fixture.md', ['OpenCode 1.x']), []);
  assert.deepEqual(judge('scripts/lib/x.mjs', ['const p = path.join(a, b);']), []);
});

test('check-stale: markers are whole words, so a model id, a path or an author never hits', () => {
  assert.deepEqual(judge('docs/x.md', ['Prefix `opencode-v1-preview` and `xopencode-v1` are different ids.', 'Path docs/ROADMAP.md and author GSDowner never hit.']), []);
  assert.deepEqual(judge('docs/x.md', ['Use opencode-v1.', 'See `OpenCode 1.x.md`.']), [{ file: 'docs/x.md', line: 1, marker: 'opencode-v1' }, { file: 'docs/x.md', line: 2, marker: 'OpenCode 1.x' }]);
});

test('check-stale: every marker is found and each ALLOW entry names a file with a reason', () => {
  for (const marker of MARKERS) assert.equal(judge('docs/x.md', [`text ${marker} text`])[0]?.marker, marker, marker);
  for (const [file, reason] of Object.entries(ALLOW)) {
    assert.ok(fs.existsSync(file), `${file} exists`);
    assert.deepEqual(judge(file, ['Copilot CLI']), [], file);
    assert.ok(reason.length > 10, `${file} has a reason`);
  }
});

test('check-stale: the real repo passes', () => {
  assert.deepEqual(check(process.cwd()), []);
});

test('check-stale: the script exits 0 on this repo and names file:line of a new hit (in a temp git repo)', () => {
  const script = path.join(process.cwd(), 'scripts', 'check-stale.mjs');
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 0);
  // The probe runs in a throwaway git repo: the real tree is never written to.
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'docs'));
    fs.writeFileSync(path.join(dir, 'docs', 'intro.md'), '# Intro\n');
    const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).status, 0, args.join(' '));
    git('init', '-q');
    git('add', 'docs/intro.md');
    assert.equal(spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' }).stdout.trim(), 'no stale markers', 'clean repo exits 0');
    fs.writeFileSync(path.join(dir, 'docs', 'intro.md'), '# Intro\nInstall it into Copilot CLI today.\n');
    const r = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.ok(r.stdout.split('\n').includes('docs/intro.md:2: Copilot CLI'), r.stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 0, 'this repo is still green');
});

test('check-stale: a tracked file deleted but not staged is skipped, not an error (#837)', () => {
  const script = path.join(process.cwd(), 'scripts', 'check-stale.mjs');
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'changes'));
    fs.writeFileSync(path.join(dir, 'changes', '123.md'), '- one line (#123)\n');
    const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).status, 0, args.join(' '));
    git('init', '-q');
    git('add', 'changes/123.md');
    fs.unlinkSync(path.join(dir, 'changes', '123.md'));
    const r = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'no stale markers');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('check-stale: no git repository is an error, not a pass', () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync(new URL('../scripts/check-stale.mjs', import.meta.url), path.join(dir, 'scripts', 'check-stale.mjs'));
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: elsewhere\n');
    const r = spawnSync(process.execPath, ['scripts/check-stale.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /git ls-files failed/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
