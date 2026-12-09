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
  assert.equal(GH_FIELDS, 'name,bucket,state,link');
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
  const cancelled = withSequencedGh(t, [json([linked('build', 'cancel')])]);
  assert.equal(cancelled.status, 1);
  assert.equal(cancelled.calls, 1);
  assert.match(cancelled.stdout, /failed check: build/);
  const timedOut = withSequencedGh(t, [json([linked('build', 'pass'), linked('e2e', 'timed_out')])]);
  assert.equal(timedOut.status, 1);
  assert.match(timedOut.stdout, /failed check: e2e https:\/\/example\.invalid\/runs\/e2e/);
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

