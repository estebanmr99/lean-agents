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

// Runs the platform-paths `case` block from ci.yml on a list of changed files, the way the job does.
function platformFor(files) {
  const block = CI.match(/\n(\s*case "\$f" in\n[\s\S]*?\n\s*esac)\n/)[1];
  const script = `platform=false\nfor f in "$@"; do\n${block}\ndone\necho "$platform"`;
  const r = spawnSync('bash', ['-c', script, 'x', ...files], { encoding: 'utf8', env: ENV });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() === 'true';
}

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
