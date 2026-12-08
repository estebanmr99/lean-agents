# Why two macOS jobs were cancelled near 15 minutes (issue #769)

Date: 2026-12-08. Investigation only; `gh run view`/`gh api` on the runs below, no reruns.

## Verdict

Both jobs were **cancelled while still queued for a `macos-latest` runner**. Neither job ran a
single step, so nothing in the repo (GIF render, tests, timeouts, scripts) can explain it.
The cause is outside the repo: macOS runner provisioning in GitHub Actions held the jobs
long enough for GitHub to give up on them (~15 min queue, no runner ever assigned).

## Evidence

| run | job | start | cancel | queued before cancel |
| --- | --- | --- | --- | --- |
| 48035525342 att.1 (PR #768, `assets.yml`) | `render` | 10:02:22Z | 10:17:23Z | 15m 01s |
| 48039117468 att.1 (main, `ci.yml`) | `test (macos-latest)` | 10:23:01Z | 10:38:23Z | 15m 22s |

- `gh api .../attempts/1/jobs`: both have `"steps": []`, `"runner_id": 0`, `"runner_name": ""`.
  The job never reached a runner; it has no steps to fail.
- `gh api .../attempts/1/logs`: run 48035525342 returns an **empty zip (22 bytes)**; the ci
  attempt-1 zip has no `test (macos-latest)` entry at all. No log line exists to inspect.
- `render` has `timeout-minutes: 20`, so its cancel came 5 min before its own limit.
  `test (macos-latest)` has no `timeout-minutes`, so no job limit fired either.
- `ci.yml` uses `concurrency: group: ci-${{ github.ref }}`, and run 48039117468 is a `push`
  to `main`, where `cancel-in-progress` is `false`. It is also the only `CI` run on refs/heads/main
  between 10:00Z and 10:45Z, so no group cancellation exists.
- No `sleep`/`SECONDS`/step timeout in `scripts/` or `tests/` runs for 15 min: the `test` job
  itself takes 30-90 s; `render` takes ~2m 45s.
- Same job, attempt 2: `test (macos-latest)` was queued 16m 52s (10:23:01Z to 10:39:53Z),
  then finished in 63s. `render` attempt 2 was queued 16m 15s, then ran in 3m 05s.
  Both passed. The only difference between attempts is how long the runner took to appear.
- Green `CI` runs on `main` (12 runs, 2026-12-05 to 2026-12-08): `test (macos-latest)`
  takes 30 s to 90 s once started. Slowest green run end to end: 11m 36s (48064089170).
- `assets.yml` green `render` runs: 2m 45s (48035525342), 3m 04s (48033212871),
  3m 16s (48030752220). `render` is also the last job in that workflow, so it cannot be
  holding a cancellation either way.
- `gh api repos/.../actions/permissions/...` cannot show the macOS runner limit; GitHub's
  hosted macOS pool was simply full at 10:02Z and 10:23Z, and overloaded again at 12:52Z
  (last main run queued 3 min).

Conclusion: a GitHub-hosted macOS capacity problem, not a workflow or script problem.
A `concurrency` change cannot help (nothing cancelled either run), and raising the job
timeout would only make a long queue report a timeout instead of a cancellation.

## Fix

Only explicit job timeouts, sized from measured green runs (+50%):
`test` (30-90 s green) → `timeout-minutes: 15`; `render` (2m 45s-3m 16s green, plus slow
`scheduled` queue time in CI runs) keeps its 20 min. These bounds make a slow run fail with
a clear timeout instead of running unattended. They do not prevent the queue cancel above.

## Follow-up (outside the repo)

If the ~15 min queued cancels recur, consider running on larger or self-hosted macOS
runners or a `macos-15` pin; that is a repository setting, not a workflow edit.
