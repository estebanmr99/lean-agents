// Decides whether every CI check of a pull request is green:
//   node scripts/pr-green.mjs <pr>
// Exit 0 when there is at least one check and all pass (skipping counts, with a warning);
// 1 when a check fails, is pending or is cancelled; 2 on usage errors or when gh fails.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// `gh pr checks --json` accepts these fields (gh 2.103.0).
export const GH_FIELDS = 'name,bucket,state';

// Returns { ok, failures: [{ name, bucket }], skipped: [name] }.
export function judge(checks) {
  const failures = checks.filter((c) => c.bucket !== 'pass' && c.bucket !== 'skipping').map((c) => ({ name: c.name, bucket: c.bucket }));
  const skipped = checks.filter((c) => c.bucket === 'skipping').map((c) => c.name);
  return { ok: checks.length > 0 && failures.length === 0, failures, skipped };
}

export function report({ ok, failures, skipped }, total) {
  const lines = [];
  if (!total) lines.push('no checks found for this pull request');
  for (const f of failures) lines.push(`not green: ${f.name} (${f.bucket})`);
  for (const name of skipped) lines.push(`::warning::skipped: ${name}`);
  if (ok) lines.push(`${total} check(s) green${skipped.length ? `, ${skipped.length} skipped` : ''}`);
  return lines;
}

function main(argv) {
  const pr = argv[0];
  if (!pr || argv.length > 1) {
    console.error('usage: node scripts/pr-green.mjs <pr>');
    return 2;
  }
  const r = spawnSync('gh', ['pr', 'checks', pr, '--json', GH_FIELDS], { encoding: 'utf8' });
  if (r.error) {
    console.error(`gh pr checks failed: ${r.error.message}`);
    return 2;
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
    return 2;
  }
  const verdict = judge(checks);
  for (const line of report(verdict, checks.length)) console.log(line);
  return verdict.ok ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
