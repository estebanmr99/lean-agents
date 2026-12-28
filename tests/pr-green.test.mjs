import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, report, GH_FIELDS } from '../scripts/pr-green.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' });
const win32 = process.platform === 'win32' && 'needs a shell gh shim; on Windows gh is gh.exe';
const check = (name, bucket) => ({ name, bucket, state: bucket.toUpperCase() });

test('pr-green: no checks fails', () => {
  assert.equal(judge([]).ok, false);
});

test('pr-green: a pending check fails and is named', () => {
  const v = judge([check('build', 'pass'), check('e2e', 'pending')]);
  assert.equal(v.ok, false);
  assert.match(report(v, 2).join('\n'), /not green: e2e \(pending\)/);
});

test('pr-green: a failed check fails and is named', () => {
  const v = judge([check('build', 'pass'), check('windows', 'fail')]);
  assert.equal(v.ok, false);
  assert.match(report(v, 2).join('\n'), /not green: windows \(fail\)/);
});

test('pr-green: a cancelled check fails and is named', () => {
  const v = judge([check('build', 'cancel')]);
  assert.equal(v.ok, false);
  assert.match(report(v, 1).join('\n'), /not green: build \(cancel\)/);
});

test('pr-green: all passing is ok', () => {
  const v = judge([check('build', 'pass'), check('windows', 'pass')]);
  assert.equal(v.ok, true);
  assert.deepEqual(report(v, 2), ['2 check(s) green']);
});

test('pr-green: pass with skipping is ok and warns', () => {
  const v = judge([check('build', 'pass'), check('macos', 'skipping')]);
  assert.equal(v.ok, true);
  assert.deepEqual(report(v, 2), ['::warning::skipped: macos', '2 check(s) green, 1 skipped']);
});

test('pr-green: an unknown bucket fails closed', () => {
  assert.equal(judge([check('build', 'weird')]).ok, false);
});

test('pr-green: only fields listed by gh pr checks are requested', () => {
  assert.equal(GH_FIELDS, 'name,bucket,state,link,workflow');
});

// #836: a cancelled job that never got a runner is reported apart from real failures.
const job = (name, runner_name, steps) => ({ ...check(name, 'cancel'), link: 'https://example.invalid/runs/1/job/76', runner_name, steps });

test('pr-green: a cancelled job with no runner and no steps is reported separately', () => {
  const v = judge([check('build', 'pass'), job('render', '', [])]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.failures, []);
  assert.deepEqual(v.noRunner, [{ name: 'render', link: 'https://example.invalid/runs/1/job/76' }]);
  assert.deepEqual(report(v, 2), ['not green: render cancelled, no runner (steps=0) https://example.invalid/runs/1/job/76']);
});

test('pr-green: a cancelled job that ran steps is a normal failure', () => {
  const v = judge([job('render', 'GitHub Actions 1', [{ name: 'Set up job' }])]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.noRunner, []);
  assert.deepEqual(report(v, 1), ['not green: render (cancel)']);
  // Unknown job details (not an Actions job) keep the plain cancelled wording.
  const unknown = judge([{ ...check('render', 'cancel'), link: 'https://example.invalid/runs/1/job/76', runner_name: null, steps: null }]);
  assert.deepEqual(report(unknown, 1), ['not green: render (cancel)']);
});

test('pr-green: a green set with job details still exits 0', { skip: win32 }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-green-jobs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'gh.cjs');
  fs.writeFileSync(
    script,
    "const fs = require('node:fs');\n" +
      'const out = (s) => fs.writeSync(1, s);\n' +
      'const args = process.argv.slice(2).join(" ");\n' +
      "fs.appendFileSync(process.env.FAKE_LOG, args + '\\n');\n" +
      'if (args.includes("pr checks")) out(process.env.FAKE_JSON);\n' +
      'else if (args.includes("repo view")) out("owner/repo\\n");\n' +
      'else if (args.includes("actions/jobs")) out(process.env.FAKE_JOB);\n' +
      'process.exit(0);\n',
  );
  const shim = path.join(dir, 'gh');
  fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  fs.chmodSync(shim, 0o755);
  const log = path.join(dir, 'calls');
  const run = (json, job = '{}') =>
    spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), '1'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, FAKE_LOG: log, FAKE_JSON: json, FAKE_JOB: job },
    });

  const green = run(json([linked('build', 'pass'), linked('macos', 'skipping')]));
  assert.equal(green.status, 0);
  assert.match(green.stdout, /2 check\(s\) green, 1 skipped/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /actions\/jobs|repo view/);

  const queued = run(json([linked('build', 'pass'), job('render', '', [])]), JSON.stringify({ runner_name: '', steps: [] }));
  assert.equal(queued.status, 1);
  assert.match(queued.stdout, /not green: render cancelled, no runner \(steps=0\) https:\/\/example\.invalid\/runs\/1\/job\/76$/m);
  assert.doesNotMatch(queued.stdout, /\(cancel\)/);
  assert.doesNotMatch(queued.stdout, /failed check:/);
  assert.match(fs.readFileSync(log, 'utf8'), /actions\/jobs\/76\.json/);

  const jobFails = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), '1'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, FAKE_LOG: log, FAKE_JSON: json([job('render', '', [])]), FAKE_JOB: 'not json' },
  });
  assert.equal(jobFails.status, 1);
  assert.match(jobFails.stdout, /not green: render \(cancel\)/);

  // gh api exiting 0 with something that is not a job object keeps the plain cancel wording (#836).
  for (const detail of ['[]', '{}', '{"runner_name":null,"steps":null}']) {
    const notAJob = run(json([linked('build', 'pass'), job('render', null, null)]), detail);
    assert.equal(notAJob.status, 1, detail);
    assert.match(notAJob.stdout, /not green: render \(cancel\)/, detail);
    assert.doesNotMatch(notAJob.stdout, /no runner/, detail);
  }
});

// #869: a run cancelled before its matrix expanded (no runner, no steps) is ignored when the latest newer
// run of the same workflow on the head passed all of its checks. Run 100 and 101 are stale, 102 is the latest.
const wf = { workflow: 'CI' };
const attempt = (run, name, bucket, runner_name = '', steps = []) => ({
  ...check(name, bucket),
  ...wf,
  link: `https://example.invalid/runs/${run}/job/${run}1`,
  runner_name,
  steps,
});

test('pr-green: a no-runner cancel from an older run is ignored when a newer run passed', () => {
  const v = judge([
    attempt(100, 'real-macos-part', 'cancel'),
    attempt(100, 'real-windows-part', 'cancel'),
    attempt(101, 'real-macos-part (opencode)', 'pass'),
    attempt(101, 'real-windows-part (opencode)', 'pass'),
    attempt(101, 'real-macos', 'pass'),
  ]);
  assert.equal(v.ok, true);
  assert.deepEqual(v.noRunner, []);
  assert.deepEqual(v.failures, []);
  assert.deepEqual(v.superseded, ['real-macos-part', 'real-windows-part']);
  assert.deepEqual(report(v, 5), [
    '::warning::superseded: real-macos-part (a newer run of the same workflow passed)',
    '::warning::superseded: real-windows-part (a newer run of the same workflow passed)',
    '5 check(s) green',
  ]);
});

test('pr-green: a no-runner cancel is ignored when only the latest newer run counts', () => {
  // #869 repro: runs 100 and 101 both cancelled no-runner; run 102 passed every check. Run 101 is
  // itself stale (all cancel), so only run 102's checks may decide.
  const v = judge([
    attempt(100, 'real-macos-part', 'cancel'),
    attempt(101, 'real-macos-part', 'cancel'),
    attempt(102, 'real-macos-part (opencode)', 'pass'),
    attempt(102, 'real-macos', 'pass'),
  ]);
  assert.equal(v.ok, true);
  assert.deepEqual(v.noRunner, []);
  assert.deepEqual(v.superseded, ['real-macos-part', 'real-macos-part']);
  assert.deepEqual(report(v, 4), [
    '::warning::superseded: real-macos-part (a newer run of the same workflow passed)',
    '::warning::superseded: real-macos-part (a newer run of the same workflow passed)',
    '4 check(s) green',
  ]);
});

test('pr-green: a no-runner cancel stays when the latest newer run has a pending check', () => {
  const v = judge([
    attempt(100, 'real-macos-part', 'cancel'),
    attempt(101, 'real-macos-part (opencode)', 'pass'),
    attempt(102, 'real-macos-part (opencode)', 'pending'),
  ]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.superseded, []);
  assert.match(report(v, 3).join('\n'), /not green: real-macos-part cancelled, no runner \(steps=0\)/);
});

test('pr-green: a no-runner cancel without a newer run still fails', () => {
  const v = judge([attempt(100, 'real-macos-part', 'cancel'), attempt(100, 'real-macos', 'pass')]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.superseded, []);
  assert.deepEqual(report(v, 2), ['not green: real-macos-part cancelled, no runner (steps=0) https://example.invalid/runs/100/job/1001']);
});

test('pr-green: a no-runner cancel next to a newer run with a failure still fails', () => {
  const v = judge([
    attempt(100, 'real-macos-part', 'cancel'),
    attempt(101, 'real-macos-part (opencode)', 'pass'),
    attempt(101, 'real-macos', 'fail'),
  ]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.superseded, []);
  assert.match(report(v, 3).join('\n'), /not green: real-macos-part cancelled, no runner \(steps=0\)/);
});

test('pr-green: a cancelled check that ran steps is not superseded', () => {
  const v = judge([
    attempt(100, 'real-macos-part', 'cancel', 'GitHub Actions 1', [{ name: 'Set up job' }]),
    attempt(101, 'real-macos-part (opencode)', 'pass'),
  ]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.superseded, []);
  assert.deepEqual(report(v, 2), ['not green: real-macos-part (cancel)']);
});

test('pr-green: a newer run of another workflow does not supersede', () => {
  const v = judge([
    attempt(100, 'real-macos-part', 'cancel'),
    { ...attempt(101, 'codeql', 'pass'), workflow: 'CodeQL' },
  ]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.superseded, []);
});

test('pr-green: usage errors exit 2', () => {
  const r = cli([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node scripts\/pr-green\.mjs <pr> \[--wait\]/);
  assert.equal(cli(['1', '2']).status, 2);
  assert.equal(cli(['--wait', '1', '2']).status, 2);
});

// A fake gh first on PATH: <dir>/gh.mjs prints FAKE_JSON and exits FAKE_STATUS.
function withFakeGh(t, json, status) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-green-gh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'gh.mjs');
  fs.writeFileSync(script, 'process.stdout.write(process.env.FAKE_JSON); process.exit(Number(process.env.FAKE_STATUS));\n');
  // A shell shim: spawnSync finds it on POSIX only (on Windows gh is gh.exe, never gh.cmd).
  const shim = path.join(dir, 'gh');
  fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  fs.chmodSync(shim, 0o755);
  const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH, FAKE_JSON: json, FAKE_STATUS: String(status) };
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), '1'], { cwd: ROOT, encoding: 'utf8', env });
}

test('pr-green CLI: pending JSON with gh exit 8 still judges and exits 1', { skip: win32 }, (t) => {
  const r = withFakeGh(t, JSON.stringify([check('build', 'pass'), check('e2e', 'pending')]), 8);
  assert.doesNotMatch(r.stderr, /gh pr checks failed/);
  assert.match(r.stdout, /not green: e2e \(pending\)/);
  assert.equal(r.status, 1);
});

test('pr-green CLI: failing JSON with gh exit 0 exits 1', { skip: win32 }, (t) => {
  const r = withFakeGh(t, JSON.stringify([check('windows', 'fail')]), 0);
  assert.match(r.stdout, /not green: windows \(fail\)/);
  assert.equal(r.status, 1);
});

test('pr-green CLI: null JSON with gh exit 0 exits 2', { skip: win32 }, (t) => {
  const r = withFakeGh(t, 'null', 0);
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stderr, /TypeError/);
  assert.equal(r.status, 2);
});

test('pr-green CLI: an object instead of an array exits 2', { skip: win32 }, (t) => {
  const r = withFakeGh(t, '{"message":"Not Found"}', 0);
  assert.doesNotMatch(r.stderr, /TypeError/);
  assert.equal(r.status, 2);
});

test('pr-green CLI: green JSON with gh exit 0 exits 0', { skip: win32 }, (t) => {
  const r = withFakeGh(t, JSON.stringify([check('build', 'pass'), check('macos', 'skipping')]), 0);
  assert.match(r.stdout, /::warning::skipped: macos/);
  assert.equal(r.status, 0);
});

// A fake gh that returns FAKE_JSONS[n] on call n (clamped to the last) and records each call.
function withSequencedGh(t, polls, args = ['1', '--wait']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-green-wait-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'gh.cjs');
  fs.writeFileSync(
    script,
    "const fs = require('node:fs');\n" +
      "const log = process.env.FAKE_LOG;\n" +
      'const n = fs.existsSync(log) ? Number(fs.readFileSync(log, "utf8")) : 0;\n' +
      'fs.writeFileSync(log, String(n + 1));\n' +
      'const polls = JSON.parse(process.env.FAKE_JSONS);\n' +
      'process.stdout.write(polls[Math.min(n, polls.length - 1)]);\n' +
      'process.exit(n < polls.length - 1 ? 8 : 0);\n',
  );
  const shim = path.join(dir, 'gh');
  fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  fs.chmodSync(shim, 0o755);
  const log = path.join(dir, 'calls');
  const env = {
    ...process.env,
    PATH: dir + path.delimiter + process.env.PATH,
    FAKE_JSONS: JSON.stringify(polls),
    FAKE_LOG: log,
    PR_GREEN_INTERVAL_MS: '10',
  };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', env, timeout: 30_000 });
  return { ...r, calls: fs.existsSync(log) ? Number(fs.readFileSync(log, 'utf8')) : 0 };
}

// A fake gh that answers each subcommand: pr checks -> FAKE_JSONS[n], repo view -> slug, api -> FAKE_JOB.
function withJobGh(t, polls) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-green-wait-job-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'gh.cjs');
  fs.writeFileSync(
    script,
    "const fs = require('node:fs');\n" +
      'const out = (s) => fs.writeSync(1, s);\n' +
      'const args = process.argv.slice(2).join(" ");\n' +
      "fs.appendFileSync(process.env.FAKE_LOG, args + '\\n');\n" +
      'if (args.includes("pr checks")) {\n' +
      '  const log = process.env.FAKE_LOG + ".n";\n' +
      '  const n = fs.existsSync(log) ? Number(fs.readFileSync(log, "utf8")) : 0;\n' +
      '  fs.writeFileSync(log, String(n + 1));\n' +
      '  const polls = JSON.parse(process.env.FAKE_JSONS);\n' +
      '  out(polls[Math.min(n, polls.length - 1)]);\n' +
      '  process.exit(n < polls.length - 1 ? 8 : 0);\n' +
      '}\n' +
      'if (args.includes("repo view")) out("owner/repo\\n");\n' +
      'else if (args.includes("actions/jobs")) out(process.env.FAKE_JOB);\n' +
      'process.exit(0);\n',
  );
  const shim = path.join(dir, 'gh');
  fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  fs.chmodSync(shim, 0o755);
  const log = path.join(dir, 'calls');
  const env = {
    ...process.env,
    PATH: dir + path.delimiter + process.env.PATH,
    FAKE_JSONS: JSON.stringify(polls),
    FAKE_JOB: JSON.stringify({ runner_name: '', steps: [] }),
    FAKE_LOG: log,
    PR_GREEN_INTERVAL_MS: '10',
  };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pr-green.mjs'), '1', '--wait'], { cwd: ROOT, encoding: 'utf8', env, timeout: 30_000 });
  return { ...r, calls: fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('pr checks')).length };
}

const link = (name) => `https://example.invalid/runs/${name}`;
const linked = (name, bucket) => ({ ...check(name, bucket), link: link(name) });
const json = (checks) => JSON.stringify(checks);

test('pr-green --wait: all green exits 0 after one poll', { skip: win32 }, (t) => {
  const r = withSequencedGh(t, [json([linked('build', 'pass'), linked('windows', 'pass')])]);
  assert.equal(r.status, 0);
  assert.equal(r.calls, 1);
  assert.match(r.stdout, /2 check\(s\) green/);
});

test('pr-green --wait: pending then one failure exits 1, names the check and its URL, stops polling', { skip: win32 }, (t) => {
  const r = withSequencedGh(t, [
    json([linked('build', 'pending'), linked('e2e', 'pending')]),
    json([linked('build', 'pass'), linked('e2e', 'fail')]),
    json([linked('build', 'pass'), linked('e2e', 'pass')]),
  ]);
  assert.equal(r.status, 1);
  assert.equal(r.calls, 2);
  assert.match(r.stdout, /failed check: e2e https:\/\/example\.invalid\/runs\/e2e/);
  assert.doesNotMatch(r.stdout, /check\(s\) green/);
});

test('pr-green --wait: cancelled and timed-out checks exit 1 at once', { skip: win32 }, (t) => {
  // A cancelled check without a /job/ link is a plain failure: one poll, no job lookup.
  const cancelled = withJobGh(t, [json([linked('build', 'cancel')])]);
  assert.equal(cancelled.status, 1);
  assert.equal(cancelled.calls, 1);
  assert.match(cancelled.stdout, /failed check: build/);
  const timedOut = withSequencedGh(t, [json([linked('build', 'pass'), linked('e2e', 'timed_out')])]);
  assert.equal(timedOut.status, 1);
  assert.match(timedOut.stdout, /failed check: e2e https:\/\/example\.invalid\/runs\/e2e/);
});

test('pr-green --wait: a cancelled job with no runner exits 1 at once', { skip: win32 }, (t) => {
  const posted = { ...linked('render', 'cancel'), link: 'https://example.invalid/runs/1/job/76' };
  const r = withJobGh(t, [json([posted])]);
  assert.equal(r.status, 1);
  assert.equal(r.calls, 1);
  assert.match(r.stdout, /not green: render cancelled, no runner \(steps=0\) https:\/\/example\.invalid\/runs\/1\/job\/76/);
});

test('pr-green: a superseded no-runner cancel exits 0 through gh, without a job lookup', { skip: win32 }, (t) => {
  const posted = attempt(100, 'real-macos-part', 'cancel');
  const r = withJobGh(t, [json([posted, attempt(101, 'real-macos-part (opencode)', 'pass'), attempt(101, 'real-macos', 'pass')])]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /::warning::superseded: real-macos-part/);
  assert.match(r.stdout, /3 check\(s\) green/);
  assert.doesNotMatch(r.stdout, /no runner/);
});

test('pr-green --wait: pending then green exits 0 after more than one poll', { skip: win32 }, (t) => {
  const r = withSequencedGh(t, [
    json([linked('build', 'pending')]),
    json([linked('build', 'pending')]),
    json([linked('build', 'pass'), linked('macos', 'skipping')]),
  ]);
  assert.equal(r.status, 0);
  assert.equal(r.calls, 3);
  assert.match(r.stdout, /2 check\(s\) green, 1 skipped/);
});

test('pr-green without --wait: a pending check still exits 1 on the first poll', { skip: win32 }, (t) => {
  const r = withSequencedGh(t, [json([linked('e2e', 'pending')]), json([linked('e2e', 'pass')])], ['1']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not green: e2e \(pending\)/);
  assert.equal(r.calls, 1);
});

