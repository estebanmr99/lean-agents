// Decides whether every CI check of a pull request is green:
//   node scripts/pr-green.mjs <pr> [--wait]
// Exit 0 when there is at least one check and all pass (skipping counts, with a warning);
// 1 when a check fails, is pending or is cancelled; 2 on usage errors or when gh fails.
// --wait polls every 30 s (PR_GREEN_INTERVAL_MS for tests) and exits 1 on the first failed,
// cancelled or timed-out check, printing its name and URL.
// A cancelled job that never got a runner (empty runner name, no steps) is listed separately
// as "cancelled, no runner (steps=0)" with its URL; it still makes the run non-green, unless a
// newer run of the same workflow passed all of its checks (#869).
// Read-only: it never re-runs anything.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Whether a command line is this script; pathToFileURL throws on argv[0] values such as '-'.
// realpath: macOS reports /private/var for argv[0] but /var inside import.meta.url.
function isEntry(file) {
  try {
    const href = pathToFileURL(path.resolve(file)).href;
    return href === import.meta.url || pathToFileURL(fs.realpathSync(path.resolve(file))).href === import.meta.url;
  } catch {
    return false;
  }
}

// `gh pr checks --json` accepts these fields (gh 2.103.0).
export const GH_FIELDS = 'name,bucket,state,link,workflow';

export const WAIT_INTERVAL_MS = 30_000;

// A cancelled job that never reached a runner: no runner name and no steps (#836).
// Since #869 such a job is ignored when a newer run of its workflow passed all of its checks (see superseded).
export function noRunner(c) {
  return (
    c.bucket === 'cancel' &&
    c.runner_name === '' &&
    Array.isArray(c.steps) &&
    c.steps.length === 0 &&
    !/\/runs\/\d+$/.test(String(c.link ?? '')) // a bare run URL cannot be looked up as a job
  );
}

// A superseded no-runner check: cancelled before it started, in a run that a newer run of the same
// workflow on the head replaced, and every check of the latest of those newer runs passed (#869).
export function superseded(c, checks) {
  if (!noRunner(c) || !c.workflow) return false;
  const id = (d) => Number(String(d.link ?? '').match(/\/runs\/(\d+)\//)?.[1]) || NaN;
  const newer = checks.filter((d) => d !== c && d.workflow === c.workflow && id(d) > id(c));
  if (newer.length === 0) return false;
  // Only the latest newer run decides: an older newer run cannot vouch for the head.
  const latest = Math.max(...newer.map(id));
  const run = newer.filter((d) => id(d) === latest);
  return run.every((d) => d.bucket === 'pass' || d.bucket === 'skipping');
}

// Returns { ok, pending: [...], failures: [{ name, bucket, link }], noRunner: [{ name, link }], skipped: [name], superseded: [name] }.
export function judge(checks) {
  const cancelled = (c) => c.bucket !== 'pass' && c.bucket !== 'skipping' && c.bucket !== 'pending';
  const failures = checks
    .filter((c) => cancelled(c) && !noRunner(c))
    .map((c) => ({ name: c.name, bucket: c.bucket, link: c.link }));
  const noRunnerChecks = checks.filter(noRunner);
  const stale = noRunnerChecks.filter((c) => superseded(c, checks));
  const pending = checks.filter((c) => c.bucket === 'pending').map((c) => ({ name: c.name, bucket: c.bucket, link: c.link }));
  const skipped = checks.filter((c) => c.bucket === 'skipping').map((c) => c.name);
  return {
    ok: checks.length > 0 && failures.length === 0 && noRunnerChecks.length === stale.length && pending.length === 0,
    pending,
    failures,
    noRunner: noRunnerChecks.filter((c) => !stale.includes(c)).map((c) => ({ name: c.name, link: c.link })),
    skipped,
    superseded: stale.map((c) => c.name),
  };
}

export function report({ ok, pending, failures, noRunner, skipped, superseded }, total) {
  const lines = [];
  if (!total) lines.push('no checks found for this pull request');
  for (const f of [...failures, ...pending]) lines.push(`not green: ${f.name} (${f.bucket})`);
  for (const f of noRunner) lines.push(`not green: ${f.name} cancelled, no runner (steps=0) ${f.link ?? ''}`.trimEnd());
  for (const name of superseded) lines.push(`::warning::superseded: ${name} (a newer run of the same workflow passed)`);
  for (const name of skipped) lines.push(`::warning::skipped: ${name}`);
  if (ok) lines.push(`${total} check(s) green${skipped.length ? `, ${skipped.length} skipped` : ''}`);
  return lines;
}

// Adds runner_name and steps from the Actions job that backs a cancelled check: the check run id
// equals the job id. Fields are null when the job cannot be read (not an Actions job, or gh fails).
function withJobDetails(checks) {
  if (!checks.some((c) => c.bucket === 'cancel')) return checks;
  const repo = spawnSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' });
  const slug = repo.status === 0 ? String(repo.stdout).trim() : '';
  if (!slug) return checks;
  return checks.map((c) => {
    if (c.bucket !== 'cancel') return c;
    const id = String(c.link ?? '').match(/\/job\/(\d+)/)?.[1];
    const job = id && spawnSync('gh', ['api', `repos/${slug}/actions/jobs/${id}.json`], { encoding: 'utf8' });
    let detail = null;
    try {
      detail = job ? JSON.parse(job.stdout) : null;
    } catch {
      detail = null;
    }
    // Only a job object with a steps list carries runner facts; [] or {} from gh does not.
    const isJob = detail && typeof detail === 'object' && !Array.isArray(detail) && Array.isArray(detail.steps);
    if (!job || job.status !== 0 || !isJob) return { ...c, runner_name: null, steps: null };
    return { ...c, runner_name: detail.runner_name ?? '', steps: Array.isArray(detail.steps) ? detail.steps : [] };
  });
}

// Returns the checks array, or null when gh failed (already reported on stderr).
function fetchChecks(pr) {
  const r = spawnSync('gh', ['pr', 'checks', pr, '--json', GH_FIELDS], { encoding: 'utf8' });
  if (r.error) {
    console.error(`gh pr checks failed: ${r.error.message}`);
    return null;
  }
  let checks;
  try {
    checks = JSON.parse(r.stdout);
  } catch {
    checks = null;
  }
  // gh exits 8 while checks are pending, so the JSON decides; no array means gh really failed.
  if (!Array.isArray(checks)) {
    console.error(`gh pr checks failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim() || 'no JSON array'}`);
    return null;
  }
  return withJobDetails(checks);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(argv) {
  const wait = argv.includes('--wait');
  const [pr, ...rest] = argv.filter((a) => a !== '--wait');
  if (!pr || rest.length > 0) {
    console.error('usage: node scripts/pr-green.mjs <pr> [--wait]');
    return 2;
  }
  const interval = Number(process.env.PR_GREEN_INTERVAL_MS) || WAIT_INTERVAL_MS;
  for (;;) {
    const checks = fetchChecks(pr);
    if (!checks) return 2;
    const verdict = judge(checks);
    for (const line of report(verdict, checks.length)) console.log(line);
    if (verdict.ok) return 0;
    if (verdict.failures.length > 0 || verdict.noRunner.length > 0) {
      for (const f of verdict.failures) console.log(`failed check: ${f.name} ${f.link ?? ''}`.trimEnd());
      return 1;
    }
    // Without --wait a pending check is a final answer; with it, poll until a verdict.
    if (!wait || checks.length === 0) return 1;
    await sleep(interval);
  }
}

if (process.argv[1] && isEntry(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
