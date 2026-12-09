// Decides whether every CI check of a pull request is green:
//   node scripts/pr-green.mjs <pr> [--wait]
// Exit 0 when there is at least one check and all pass (skipping counts, with a warning);
// 1 when a check fails, is pending or is cancelled; 2 on usage errors or when gh fails.
// --wait polls every 30 s (PR_GREEN_INTERVAL_MS for tests) and exits 1 on the first failed,
// cancelled or timed-out check, printing its name and URL.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Whether a command line is this script; pathToFileURL throws on argv[0] values such as '-'.
function isEntry(file) {
  try {
    return pathToFileURL(path.resolve(file)).href === import.meta.url;
  } catch {
    return false;
  }
}

// `gh pr checks --json` accepts these fields (gh 2.103.0).
export const GH_FIELDS = 'name,bucket,state,link';

export const WAIT_INTERVAL_MS = 30_000;

// Returns { ok, pending, failures: [{ name, bucket, link }], skipped: [name] }.
export function judge(checks) {
  const failures = checks
    .filter((c) => c.bucket !== 'pass' && c.bucket !== 'skipping' && c.bucket !== 'pending')
    .map((c) => ({ name: c.name, bucket: c.bucket, link: c.link }));
  const pending = checks.filter((c) => c.bucket === 'pending').map((c) => ({ name: c.name, bucket: c.bucket, link: c.link }));
  const skipped = checks.filter((c) => c.bucket === 'skipping').map((c) => c.name);
  return { ok: checks.length > 0 && failures.length === 0 && pending.length === 0, pending, failures, skipped };
}

export function report({ ok, pending, failures, skipped }, total) {
  const lines = [];
  if (!total) lines.push('no checks found for this pull request');
  for (const f of [...failures, ...pending]) lines.push(`not green: ${f.name} (${f.bucket})`);
  for (const name of skipped) lines.push(`::warning::skipped: ${name}`);
  if (ok) lines.push(`${total} check(s) green${skipped.length ? `, ${skipped.length} skipped` : ''}`);
  return lines;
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
  return checks;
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
    if (verdict.failures.length > 0) {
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
