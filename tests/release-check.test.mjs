// scripts/release-check.mjs: the offline release gate passes only on a folded tree whose versions and tags match (#758).
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { checkAll, MANUAL_INSTALL } from '../scripts/release-check.mjs';

const VERSION = '2.5.0';
const SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts', 'release-check.mjs');
const finish = (body) => `# Changelog\n\n## [Unreleased]\n\n## [${VERSION}] - 2026-12-08\n\n${body}\n\n## [2.4.0] - 2026-12-01\n\n### Added\n- old (#1)\n`;
const pinsJson = (leanUpdate = `v${VERSION}`, leanTeam = `v${VERSION}`) => JSON.stringify({
  pins: { 'skills-cli': { version: '1.8.1' }, 'lean-update': { version: leanUpdate }, 'lean-team': { version: leanTeam } },
}, null, 2);

// Only the files the script reads. A clean tree: folded changelog, no fragments, every version and tag at v<version>.
function fixture({ changelog = finish('### Added\n- new (#758)'), changes = ['README.md'], lockVersion = VERSION, lockRootVersion = lockVersion, pins = pinsJson(), manualTag = `lean-agents#v${VERSION}` } = {}) {
  return {
    'CHANGELOG.md': changelog,
    'changes/README.md': '# Changelog fragments\n',
    ...Object.fromEntries(changes.filter((f) => f !== 'README.md').map((f) => [`changes/${f}`, '### Added\n- new (#758)\n'])),
    'package.json': JSON.stringify({ name: 'x', version: VERSION }, null, 2),
    'package-lock.json': JSON.stringify({ name: 'x', version: lockVersion, packages: { '': { name: 'x', version: lockRootVersion } } }, null, 2),
    [MANUAL_INSTALL]: `| lean-update | npx skills@1.8.1 add estebanmr99/${manualTag} --skill lean-update -a claude-code -g -y |\n`,
    'core/pins.json': pins,
  };
}

function write(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

// The tag check reads no files: answer "tag absent" so a fixture only exercises its own check.
function runFixture(files, gitIn = () => ({ status: 1, out: '' })) {
  const root = write(files);
  try {
    const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
    return checkAll({
      version: VERSION,
      pkg: JSON.parse(read('package.json')),
      lock: JSON.parse(read('package-lock.json')),
      changelog: read('CHANGELOG.md'),
      fragments: fs.readdirSync(path.join(root, 'changes')),
      pins: JSON.parse(read('core/pins.json')).pins,
      files: [{ rel: MANUAL_INSTALL, text: read(MANUAL_INSTALL) }],
      gitIn,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const failed = (result) => result.filter((r) => !r.ok).map((r) => r.name);
const reason = (result, name) => result.find((r) => r.name === name).reason;
const tagResult = (gitIn) => runFixture(fixture(), gitIn).find((r) => r.name === 'tag');

// The throwaway repos read no config from the machine: a temp HOME, an empty global config file and no system config.
// The commit identity is passed per command, so it cannot reach a tracked file.
function gitEnv(root) {
  const global = path.join(root, '.gitconfig');
  fs.writeFileSync(global, '');
  return { ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' };
}
const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

test('a folded release state passes every check', () => {
  const result = runFixture(fixture());
  assert.deepEqual(failed(result), [], JSON.stringify(result));
});

test('a leftover changelog fragment fails', () => {
  const result = runFixture(fixture({ changes: ['README.md', '758.md'] }));
  assert.deepEqual(failed(result), ['changes/']);
  assert.match(reason(result, 'changes/'), /758\.md/);
});

test('a stale version in the root of the lockfile fails', () => {
  const result = runFixture(fixture({ lockVersion: '2.4.0', lockRootVersion: VERSION }));
  assert.deepEqual(failed(result), ['package-lock.json']);
  assert.match(reason(result, 'package-lock.json'), /^version is 2\.4\.0/);
});

test('a stale version in packages[""] of the lockfile fails', () => {
  const result = runFixture(fixture({ lockRootVersion: '2.4.0' }));
  assert.deepEqual(failed(result), ['package-lock.json']);
  assert.match(reason(result, 'package-lock.json'), /^packages\[""\]\.version is 2\.4\.0/);
});

test('a stale pin fails on its own key: only lean-team behind', () => {
  const result = runFixture(fixture({ pins: pinsJson(`v${VERSION}`, 'v2.4.0') }));
  assert.deepEqual(failed(result), ['pins']);
  assert.match(reason(result, 'pins'), /lean-team is v2\.4\.0/);
  assert.doesNotMatch(reason(result, 'pins'), /lean-update is/);
});

test('a pre-release tag is not the pin', () => {
  assert.deepEqual(failed(runFixture(fixture({ pins: pinsJson(`v${VERSION}-rc.1`) }))), ['pins']);
  assert.deepEqual(failed(runFixture(fixture({ manualTag: `lean-agents#v${VERSION}-rc.1` }))), ['manual install tag']);
});

test('every lean-agents# tag in the manual install must be v<version>', () => {
  const files = fixture();
  files[MANUAL_INSTALL] += 'Repeat: `npx skills add estebanmr99/lean-agents#v2.4.0 --skill lean-team`\n';
  const result = runFixture(files);
  assert.deepEqual(failed(result), ['manual install tag']);
  assert.match(reason(result, 'manual install tag'), /docs\/manual-install\.md has v2\.4\.0/);
});

test('a manual install without any lean-agents# tag fails', () => {
  const result = runFixture(fixture({ manualTag: '<version>' }));
  assert.deepEqual(failed(result), ['manual install tag']);
  assert.match(reason(result, 'manual install tag'), /no lean-agents#v<x\.y\.z> in docs\/manual-install\.md/);
});

test('lines under ## [Unreleased] and a missing version section fail', () => {
  assert.deepEqual(failed(runFixture(fixture({ changelog: finish('### Added\n- new (#758)').replace('## [Unreleased]\n', '## [Unreleased]\n- not folded (#1)\n') }))), ['CHANGELOG.md']);
  assert.deepEqual(failed(runFixture(fixture({ changelog: finish('### Added\n- new (#758)').replace(`## [${VERSION}]`, '## [9.9.9]') }))), ['CHANGELOG.md']);
});

test('the tag check answers from git exit codes: absent skips, no origin/main fails, a git error is not a skip', () => {
  assert.deepEqual(tagResult(() => ({ status: 1, out: '' })), { name: 'tag', ok: true, note: `tag v${VERSION} does not exist yet, skipped` });
  const noOrigin = (args) => (args.at(-1).startsWith('refs/tags') ? { status: 0, out: 'abc' } : { status: 1, out: '' });
  assert.deepEqual(tagResult(noOrigin), { name: 'tag', ok: false, reason: 'origin/main not found' });
  assert.deepEqual(tagResult(() => ({ status: -1, error: 'git crashed' })), { name: 'tag', ok: false, reason: 'git crashed' });
});

// A real repository: a tag on a side branch is off refs/remotes/origin/main, which is a fixed ref pointing at main.
test('a real tag off origin/main fails; a fixed origin/main passes', () => {
  const root = write(fixture());
  try {
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.copyFileSync(SCRIPT, path.join(root, 'scripts', 'release-check.mjs'));
    const env = gitEnv(root);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env }).trim();
    // `git init` on a folder that already has files leaves no commit, so the first one also creates `main`.
    const commit = (name) => {
      fs.writeFileSync(path.join(root, name), '');
      git('add', '-A');
      git(...IDENTITY, 'commit', '-q', '-m', name);
    };
    const run = () => spawnSync(process.execPath, [path.join(root, 'scripts', 'release-check.mjs'), VERSION], { cwd: root, encoding: 'utf8', env });
    git('init', '-q', '-b', 'main');
    commit('first.txt');
    git('switch', '-q', '-c', 'side');
    commit('side.txt');
    git('tag', `v${VERSION}`);
    git('switch', '-q', 'main');
    commit('main.txt');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const offMain = run();
    assert.equal(offMain.status, 1, offMain.stdout);
    assert.match(offMain.stdout, /^FAIL tag: v2\.5\.0 is not an ancestor of origin\/main$/m);
    git('update-ref', 'refs/remotes/origin/main', `refs/tags/v${VERSION}`);
    const onMain = run();
    assert.equal(onMain.status, 0, onMain.stdout);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The script runs in the repo it is copied into: a real clone with a v* tag, exercised offline end to end.
test('the script exits 0 on a real folded clone and 1 after a version bump is missed', () => {
  const root = write(fixture());
  try {
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.copyFileSync(SCRIPT, path.join(root, 'scripts', 'release-check.mjs'));
    const env = gitEnv(root);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env });
    const commit = (message) => {
      git('add', '-A');
      git(...IDENTITY, 'commit', '-q', '-m', message);
    };
    const run = () => spawnSync(process.execPath, [path.join(root, 'scripts', 'release-check.mjs'), VERSION], { cwd: root, encoding: 'utf8', env });
    git('init', '-q', '-b', 'main');
    commit('fixture');
    git('tag', `v${VERSION}`);
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const clean = run();
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.equal(clean.stdout.trim().split('\n').every((l) => l.startsWith('ok   ')), true, clean.stdout);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'x', version: '2.4.0' }));
    commit('bump missed');
    const stale = run();
    assert.equal(stale.status, 1, stale.stdout);
    assert.match(stale.stdout, /^FAIL package\.json: version is 2\.4\.0, expected 2\.5\.0$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// 2: outside a git repo every check still prints; the tag check fails instead of throwing.
test('outside a git repo the CLI exits 1 and still prints every check', () => {
  const root = write(fixture());
  try {
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.copyFileSync(SCRIPT, path.join(root, 'scripts', 'release-check.mjs'));
    const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'release-check.mjs'), VERSION], { cwd: root, encoding: 'utf8', env: gitEnv(root) });
    assert.equal(run.status, 1, run.stdout);
    assert.equal(run.stderr, '', run.stderr);
    const lines = run.stdout.trim().split('\n');
    assert.equal(lines.length, 7, run.stdout);
    assert.match(lines.find((l) => l.startsWith('FAIL tag: ')), /^FAIL tag: git show-ref --verify --quiet refs\/tags\/v2\.5\.0: /);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// 5: a tag that ends a sentence keeps its closing punctuation out of the comparison.
test('a prose sentence that ends in a tag still passes', () => {
  const files = fixture();
  files[MANUAL_INSTALL] += `See (lean-agents#v${VERSION}).\n`;
  assert.deepEqual(failed(runFixture(files)), []);
});
