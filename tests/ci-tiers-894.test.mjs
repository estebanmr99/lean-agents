// #894: a docs-only PR, to main too, skips the real-* jobs; platform code, the version bump and pins still run them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
const posix = process.platform !== 'win32';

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

// Runs the platform-paths `case` from ci.yml on a list of changed files, the way the job does.
function platformFor(files) {
  const pattern = CI.match(/case "\$f" in\n\s*(.*?\)) platform=true ;;/)[1];
  const script = `platform=false\nfor f in "$@"; do\n  case "$f" in\n    ${pattern} platform=true ;;\n  esac\ndone\necho "$platform"`;
  const r = spawnSync('bash', ['-c', script, 'x', ...files], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() === 'true';
}

test('#894: platform-paths is false for docs only, true for platform code and a release PR', { skip: !posix }, () => {
  assert.equal(platformFor(['docs/SPEC.md', 'docs/ROADMAP.md']), false, 'the 2.8.0 record PR');
  assert.equal(platformFor(['README.md', 'README.es.md', 'changes/894.md']), false);
  assert.equal(platformFor(['docs/SPEC.md', 'scripts/lib/system.mjs']), true);
  assert.equal(platformFor(['scripts/lib/adapters/claude.mjs']), true);
  // The release PR: version bump, CHANGELOG, pins.
  assert.equal(platformFor(['CHANGELOG.md', 'package.json', 'package-lock.json']), true);
  assert.equal(platformFor(['core/pins.json']), true);
  assert.equal(platformFor(['.github/workflows/ci.yml']), true);
});
