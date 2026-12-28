// #894: a docs-only PR, to main too, skips the real-* jobs; platform code, the version bump and pins still run them.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
// The `case` runs in bash (Git Bash on Windows, through the hermetic PATH).
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const ENV = hermeticEnv(root);
const hasBash = spawnSync('bash', ['-c', 'true'], { env: ENV }).status === 0;

// The `if:` of a top-level job, read from the workflow text.
function jobIf(job) {
  const block = CI.split(/\n(?=  [a-z][a-z0-9-]*:\n)/).find((b) => b.startsWith(`  ${job}:\n`));
  assert.ok(block, `job ${job} exists`);
  return block.match(/^    if: (.*)$/m)?.[1];
}

test('#894: no real-* job runs just because the PR targets main', () => {
  for (const job of ['real-macos-part', 'real-macos', 'real-windows-part', 'real-windows']) {
    const cond = jobIf(job);
    assert.ok(cond, `${job} has an if`);
    assert.doesNotMatch(cond, /base_ref/, job);
    assert.match(cond, /ci:full/, job);
    assert.match(cond, /needs\.platform\.outputs\.platform == 'true'/, job);
  }
});

// Runs the whole platform-paths step from ci.yml under `bash -e` (as Actions does), with `git` stubbed: it lists
// `files`, or fails when `files` is null. Returns the `platform` the step writes to $GITHUB_OUTPUT.
function platformFor(files, event = 'pull_request') {
  const body = CI.match(/\n\s*id: diff\n\s*run: \|\n((?: {10}.*\n)+)/)[1].replace(/^ {10}/gm, '')
    .replaceAll('${{ github.event_name }}', event).replaceAll('${{ github.base_ref }}', 'main');
  const git = files === null ? 'git() { echo "fatal: bad revision" >&2; return 128; }'
    : 'git() { [ ${#FILES[@]} -eq 0 ] || printf \'%s\\n\' "${FILES[@]}"; }';
  const out = path.join(root, 'out.txt');
  fs.writeFileSync(out, '');
  const r = spawnSync('bash', ['-e', '-c', `FILES=("$@")\n${git}\n${body}`, 'x', ...(files ?? [])],
    { encoding: 'utf8', env: { ...ENV, GITHUB_OUTPUT: out, RUNNER_TEMP: root } });
  assert.equal(r.status, 0, r.stderr);
  const m = fs.readFileSync(out, 'utf8').match(/^platform=(true|false)$/m);
  assert.ok(m, `the step writes platform: ${fs.readFileSync(out, 'utf8')}`);
  return m[1] === 'true';
}

test('#894: platform-paths fails closed: a failed git diff, or a push, runs the real-* jobs', { skip: !hasBash }, () => {
  assert.equal(platformFor(null), true, 'git diff failed');
  assert.equal(platformFor([]), false, 'an empty diff that succeeded');
  assert.equal(platformFor(['docs/a.md'], 'push'), true, 'not a PR');
});

test('#894: platform-paths is false only for docs, true for any other file', { skip: !hasBash }, () => {
  assert.equal(platformFor(['docs/SPEC.md', 'docs/ROADMAP.md']), false, 'the 2.8.0 record PR');
  for (const f of ['docs/a.md', 'README.md', 'README.es.md', 'changes/1.md']) assert.equal(platformFor([f]), false, f);
  // Fail-safe: any non-docs file runs the real-* jobs, listed or not.
  for (const f of ['scripts/lean.mjs', 'scripts/lib/fsops.mjs', 'scripts/lib/render.mjs', 'core/mcp.json', 'tests/x.test.mjs',
    'skills/x/SKILL.md', '.github/workflows/assets.yml', 'scripts/lib/system.mjs', 'scripts/lib/adapters/claude.mjs']) {
    assert.equal(platformFor([f]), true, f);
  }
  assert.equal(platformFor(['docs/SPEC.md', 'README.md', 'changes/894.md', 'scripts/lean.mjs']), true, 'docs plus one code file');
  // The release PR: version bump, CHANGELOG, pins.
  assert.equal(platformFor(['CHANGELOG.md', 'package.json', 'package-lock.json']), true);
  assert.equal(platformFor(['core/pins.json']), true);
  assert.equal(platformFor(['.github/workflows/ci.yml']), true);
});
