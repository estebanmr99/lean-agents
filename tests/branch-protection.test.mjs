// docs/branch-protection.md must list the live required checks (#748 item 5), each one a check name a job emits.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// PowerShell 7 (pwsh) runs the ci-downloads.json helper test; without it that test skips with the reason (#767).
const noPwsh = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0']).error ? 'pwsh not on PATH' : false;

// Job keys are the two-space keys under `jobs:`; a `strategy.matrix` on the job expands `<name>` as GitHub does:
// `${{ matrix.os }}` becomes `test (macos-latest)`; a name without the interpolation gets GitHub's ` (<value>)` suffix.
export function jobCheckNames(text) {
  const out = [];
  // Only the `jobs:` section: trigger keys (`push:`, `pull_request:`) are two-space keys too, but not jobs.
  const start = text.search(/^jobs:\s*$/m);
  if (start < 0) return out;
  const lines = text.slice(start + 6).split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (/^\S/.test(lines[i])) break;
    const key = lines[i].match(/^ {2}([A-Za-z0-9_-]+):\s*$/)?.[1];
    if (!key) continue;
    // The job's own keys: 4 spaces, blank lines and comments included; the next 2-space key ends it.
    const head = [];
    for (let j = i + 1; j < lines.length && !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[j]); j++) head.push(lines[j]);
    const name = head.join('\n').match(/^ {4}name: (.+)$/m)?.[1] ?? key;
    const matrix = head.join('\n').match(/^ {4}strategy:\n(?: {4,}[^\n]*\n)*? {6}matrix:\n {8}([A-Za-z0-9_]+): \[([^\]]+)\]/m);
    if (matrix) for (const v of matrix[2].split(',').map((s) => s.trim())) out.push(name.includes(`\${{ matrix.${matrix[1].trim()} }}`) ? name.replaceAll(`\${{ matrix.${matrix[1].trim()} }}`, v) : `${name} (${v})`);
    else out.push(name);
  }
  return out;
}

const doc = fs.readFileSync(path.join(ROOT, 'docs', 'branch-protection.md'), 'utf8');

test('jobCheckNames reads job keys, names and matrix values', () => {
  const names = jobCheckNames('jobs:\n  real-claude:\n    runs-on: macos-latest\n    steps: []\n');
  assert.deepEqual(names, ['real-claude']);
  assert.ok(!names.includes('lint'));
});

test('jobCheckNames keeps a matrix name without interpolation, the GitHub suffix, and ignores blanks and comments', () => {
  const text = 'jobs:\n  build:\n    # a comment\n\n    name: package\n    strategy:\n      matrix:\n        os: [linux, mac]\n  other:\n    runs-on: x\n';
  assert.deepEqual(jobCheckNames(text), ['package (linux)', 'package (mac)', 'other']);
  const interp = 'jobs:\n  test:\n    name: test (${{ matrix.os }})\n    strategy:\n      matrix:\n        os: [macos-latest]\n';
  assert.deepEqual(jobCheckNames(interp), ['test (macos-latest)']);
});

test('jobCheckNames reads only the jobs: section, so trigger keys are not jobs', () => {
  const text = 'name: CI\non:\n  push:\n    branches: [main]\n  pull_request:\njobs:\n  lint:\n    runs-on: ubuntu-latest\n';
  assert.deepEqual(jobCheckNames(text), ['lint']);
});

test('branch-protection.md lists exactly the live required checks', () => {
  const block = doc.match(/```bash\n([\s\S]*?)```/);
  assert.ok(block, 'no bash block');
  const json = JSON.parse(block[1].replace(/^gh api[^\n]*<<'JSON'\n/, '').replace(/\n*JSON\n?$/, ''));
  const contexts = json.required_status_checks.checks.map((c) => c.context);
  // A copy of the live list, read from the repo's branch protection on 2026-12-08; not read live by the test.
  assert.deepEqual(contexts.slice().sort(), ['lint', 'real-macos', 'real-windows', 'release-build', 'scan', 'test (macos-latest)', 'test (windows-latest)']);
});

test('branch-protection.md: every required check is a job name in ci.yml or secret-scan.yml', () => {
  const block = doc.match(/```bash\n([\s\S]*?)```/);
  const json = JSON.parse(block[1].replace(/^gh api[^\n]*<<'JSON'\n/, '').replace(/\n*JSON\n?$/, ''));
  const emitted = ['ci.yml', 'secret-scan.yml'].flatMap((wf) => jobCheckNames(fs.readFileSync(path.join(ROOT, '.github', 'workflows', wf), 'utf8')));
  for (const { context } of json.required_status_checks.checks) assert.ok(emitted.includes(context), `${context} is not a job name (have: ${emitted.join(', ')})`);
});

test('branch-protection.md has no stale check list or filters', () => {
  assert.doesNotMatch(doc, /test \(ubuntu-latest, 22\)|"real-claude"|"real-opencode"|changes` in `\.github\/workflows\/ci\.yml`|check-name guard/);
});

test('Assert-FileSha256: a matching hash passes, a mismatch and a missing file fail (the ci-downloads.json entries)', { skip: process.env.CI ? false : noPwsh }, () => {
  assert.ok(!noPwsh, 'pwsh not found on PATH');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-sha-'));
  try {
    const file = path.join(dir, 'rtk.zip');
    fs.writeFileSync(file, 'not the real zip');
    const dl = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'ci-downloads.json'), 'utf8'));
    const good = createHash('sha256').update('not the real zip').digest('hex');
    // Only one pwsh start: the probe and the three assertions run in one process.
    const ps = [
      `. '${path.join(ROOT, 'tests', 'Invoke-RetryDownload.ps1').replace(/'/g, "''")}'`,
      `Assert-FileSha256 '${file}' '${good.toUpperCase()}'; "match-ok"`,
      `try { Assert-FileSha256 '${file}' '${dl['rtk-windows-x64'].sha256}'; "pin-ok" } catch { "pin-fail" }`,
      `try { Assert-FileSha256 '${path.join(dir, 'missing.zip')}' '${good}'; "missing-ok" } catch { "missing-fail" }`,
      `try { Assert-FileSha256 '${dir}' '${good}'; "folder-ok" } catch { "folder-fail" }`,
      `try { Assert-FileSha256 '${file}' ''; "nullpin-ok" } catch { "nullpin-fail" }`,
    ].join('; ');
    // One pwsh start for the three assertions (after the module's PATH probe). A missing helper must stop the run.
    const r = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${ps}`], { encoding: 'utf8' });
    assert.ok(!r.error, 'pwsh not found on PATH');
    // Get-FileHash prints uppercase hex; ci-downloads.json stores the lowercase pin, so both compare case-insensitively.
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '', r.stderr);
    assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['match-ok', 'pin-fail', 'missing-fail', 'folder-fail', 'nullpin-fail']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
