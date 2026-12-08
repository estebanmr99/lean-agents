// scripts/release-check.mjs: the offline release gate passes only on a folded tree whose versions and tags match (#758).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkAll, PINNED, PLACEHOLDERS } from '../scripts/release-check.mjs';

const VERSION = '2.5.0';
const README = '# Changelog fragments\n';
const finish = (body) => `# Changelog\n\n## [Unreleased]\n\n## [${VERSION}] - 2026-12-08\n\n${body}\n\n## [2.4.0] - 2026-12-01\n\n### Added\n- old (#1)\n`;

// The skill pins and the manual-install row pin the tag; the fixture keeps that row free so a test can break one pin.
function fixture({ changelog = finish('### Added\n- new (#758)'), changes = ['README.md'], version = VERSION, lockVersion = version, manual = `v${version}` } = {}) {
  return {
    'CHANGELOG.md': changelog,
    'changes/README.md': README,
    ...Object.fromEntries(changes.filter((f) => f !== 'README.md').map((f) => [`changes/${f}`, '### Added\n- new (#758)\n'])),
    'package.json': JSON.stringify({ name: 'x', version }, null, 2),
    'package-lock.json': JSON.stringify({ name: 'x', version: lockVersion, packages: { '': { name: 'x', version: lockVersion } } }, null, 2),
    'docs/manual-install.md': `| lean-update | npx skills@1.8.1 add lean-agents#${manual} --skill lean-update |\n`,
    'docs/team-rollout.md': 'npx lean-agents@<version> --dry-run\nnpx lean-agents@latest\n',
    'docs/team-rollout.es.md': 'npx lean-agents@<version> --dry-run\n',
    'core/pins.json': JSON.stringify({ pins: { 'lean-update': { version: `v${version}` }, 'lean-team': { version: `v${version}` } } }, null, 2),
  };
}

function write(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
  if (files) for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

function runFixture(files, gitIn = () => { throw new Error('no git in a fixture'); }) {
  const root = write(files);
  const p = (rel) => ({ rel, text: fs.readFileSync(path.join(root, rel), 'utf8') });
  try {
    return checkAll({
      version: VERSION,
      pkg: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')),
      lock: JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')),
      changelog: fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'),
      fragments: fs.readdirSync(path.join(root, 'changes')),
      files: [...PINNED, ...PLACEHOLDERS].map(p),
      gitIn,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const failed = (result) => result.filter((r) => !r.ok).map((r) => r.name);

test('a folded release state passes every check', () => {
  const result = runFixture(fixture());
  assert.deepEqual(failed(result), [], JSON.stringify(result));
});

test('a leftover changelog fragment fails', () => {
  const result = runFixture(fixture({ changes: ['README.md', '758.md'] }));
  assert.deepEqual(failed(result), ['changes/']);
  assert.match(result.find((r) => r.name === 'changes/').reason, /758\.md/);
});

test('a missing version in the lockfile fails', () => {
  const result = runFixture(fixture({ lockVersion: '2.4.0' }));
  assert.deepEqual(failed(result), ['package-lock.json']);
  assert.match(result.find((r) => r.name === 'package-lock.json').reason, /version is 2\.4\.0/);
});

test('a stale tag pin fails', () => {
  const files = fixture();
  files['core/pins.json'] = files['core/pins.json'].split(`v${VERSION}"`).join('2.4.9"');
  const result = runFixture(files);
  assert.deepEqual(failed(result), ['tag pins']);
  assert.match(result.find((r) => r.name === 'tag pins').reason, /core\/pins\.json/);
});

// A pin `v2.5.0.1` is not `v2.5.0`: the tag check is bounded on both sides.
test('a longer tag is not a pin', () => {
  const files = fixture();
  files['core/pins.json'] = files['core/pins.json'].split(`v${VERSION}"`).join(`${VERSION}.1"`);
  assert.deepEqual(failed(runFixture(files)), ['tag pins']);
});

test('the team rollout guide keeps its @<version> placeholder, never @latest', () => {
  const files = fixture();
  files['docs/team-rollout.es.md'] = 'npx lean-agents@latest\n';
  assert.deepEqual(failed(runFixture(files)), ['team-rollout placeholders']);
});

test('lines under ## [Unreleased] and a missing version section fail', () => {
  assert.deepEqual(failed(runFixture(fixture({ changelog: finish('### Added\n- new (#758)').replace('## [Unreleased]\n', '## [Unreleased]\n- not folded (#1)\n') }))), ['CHANGELOG.md']);
  assert.deepEqual(failed(runFixture(fixture({ changelog: finish('### Added\n- new (#758)').replace(`## [${VERSION}]`, '## [9.9.9]') }))), ['CHANGELOG.md']);
});

test('the lean-update tag in manual-install.md follows package.json', () => {
  assert.deepEqual(failed(runFixture(fixture({ manual: 'v2.4.0' }))), ['tag pins', 'lean-update tag']);
});

test('the tag check: skip before the tag exists, pass when it is on origin/main, fail when it is not', () => {
  const noTag = () => { const e = new Error('git: no tag'); e.status = 128; throw e; };
  assert.deepEqual(failed(runFixture(fixture(), noTag)), []);
  assert.match(runFixture(fixture(), noTag).find((r) => r.name === 'tag').note, /does not exist yet/);
  const gate = (ancestor) => (args) => { if (args[0] === 'merge-base' && !ancestor) { const e = new Error('not an ancestor'); e.status = 1; throw e; } return 'a'.repeat(40); };
  assert.deepEqual(failed(runFixture(fixture(), gate(true))), []);
  assert.deepEqual(failed(runFixture(fixture(), gate(false))), ['tag']);
});

// The script runs in the repo itself: a real clone with a v* tag, exercised offline end to end.
test('the script exits 0 on a real folded clone and 1 after a version bump is missed', () => {
  const root = write(fixture());
  const script = path.resolve(import.meta.dirname, '..', 'scripts', 'release-check.mjs');
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.copyFileSync(script, path.join(root, 'scripts', 'release-check.mjs'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'ignore' });
  git.add = (...args) => git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args);
  git('init', '-q', '-b', 'main');
  git.add('add', '-A');
  git.add('commit', '-q', '-m', 'fixture');
  git('tag', `v${VERSION}`);
  git('symbolic-ref', 'refs/remotes/origin/main', 'refs/heads/main'); // a new ref cannot point at a branch name
  const run = () => { try { return { status: 0, out: execFileSync(process.execPath, [path.join(root, 'scripts', 'release-check.mjs'), VERSION], { cwd: root, encoding: 'utf8' }) }; } catch (e) { return { status: e.status, out: e.stdout }; } };
  const clean = run();
  assert.equal(clean.status, 0, clean.out);
  assert.equal(clean.out.split('\n').filter(Boolean).length, 8, JSON.stringify(clean.out));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'x', version: '2.4.0' }));
  git.add('add', '-A');
  git.add('commit', '-q', '-m', 'bump missed');
  const stale = run();
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(clean.status, 0, clean.out);
  assert.equal(clean.status, 0, JSON.stringify({ status: clean.status, out: clean.out }));
  assert.equal(stale.status, 1, stale.out);
  assert.match(stale.out, /^FAIL package\.json: version is 2\.4\.0/m);
});
