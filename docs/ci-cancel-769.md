# Why two macOS jobs were cancelled near 15 minutes (issue #769)

Date: 2026-12-08. Investigation only; `gh run view`/`gh api` on the runs below, no reruns.
The cause of the cancels is not confirmed (see Verdict).

## Verdict

Both jobs were cancelled while still waiting for a `macos-latest` runner. Neither ran a
single step, so nothing in the repo (GIF render, tests, step timeouts, scripts) explains it.
The check-run annotations on both attempt-1 jobs say the job "was not acquired by Runner of
type hosted even after multiple attempts" and carry a capacity warning for macOS arm64
runners. That points at GitHub-hosted macOS capacity, but GitHub does not state a queue
limit, so the exact reason for the ~15 min cut is not confirmed.

## Evidence

| run | job | queued from | cancelled | queued before cancel |
| --- | --- | --- | --- | --- |
| 48035525342 att.1 (PR #768, `assets.yml`) | `render` | 10:02:22Z | 10:17:23Z | 15m 01s |
| 48039117468 att.1 (main, `ci.yml`) | `test (macos-latest)` | 10:23:01Z | 10:38:23Z | 15m 22s |

- `gh api .../attempts/1/jobs`: both have `"steps": []`, `"runner_id": 0`, `"runner_name": ""`.
  The job never reached a runner; it has no steps to fail.
- `gh api repos/.../check-runs/<job_id>/annotations` (job 147371183597 `render`, job
  147383461025 `test (macos-latest)`), identical on both:
  - failure: "The job was not acquired by Runner of type hosted even after multiple attempts"
  - notice: "Due to capacity constraints, jobs targeting macOS arm64 runners may experience
    longer queue times."
- `gh api .../attempts/1/logs`: run 48035525342 returns an empty zip (22 bytes); the ci
  attempt-1 zip has no `test (macos-latest)` entry at all. No step log exists to inspect.
- `render` has `timeout-minutes: 20`; the cancel came 5 min before that limit.
  `test (macos-latest)` had no `timeout-minutes` at the time; no job limit fired either.
- `timeout-minutes` counts execution after a runner picks the job, never queue time, so no
  job timeout could have caused or prevented either cancel.
- `ci.yml` uses `concurrency: group: ci-${{ github.ref }}` with
  `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`. Run 48039117468 is a
  `push` to `main`, where cancel-in-progress is false, and it is the only `CI` run on
  `refs/heads/main` between 10:00Z and 10:45Z, so no group cancellation exists.
- `assets.yml` has no `concurrency:` block at all; its `render` job cannot be cancelled by a
  newer run of that workflow.
- No `sleep`/`SECONDS`/step timeout in `scripts/` or `tests/` runs for 15 min.

## Reruns and green durations

Rerun attempt-2 queue times are measured from the attempt's own start:

| run | attempt 2 created | job started | queued | job duration |
| --- | --- | --- | --- | --- |
| 48035525342 `render` | 10:18:33Z | 10:18:36Z | 3s | 3m 05s (10:18:36Z to 10:21:41Z) |
| 48039117468 `test (macos-latest)` | 10:39:49Z | 10:39:53Z | 4s | 1m 03s (10:39:53Z to 10:40:56Z) |

Both reruns passed, with no queue. The attempt-1 cancels did not recur on the reruns.

Ten green `CI` runs on `main` (2026-12-05 to 2026-12-08), `test` job duration from
`started_at` to `completed_at`:

- `test (macos-latest)`: 27s to 1m 29s (slowest 1m 29s, run 48064089170).
- `test (windows-latest)`: 1m 20s to 3m 13s (slowest 3m 13s, run 48064089170).

The earlier "11m 36s" figure for run 48064089170 is the **whole run** (12:52:16Z to
13:03:52Z), not a single job.

`assets.yml` green `render` runs on that workflow: 3m 05s (48035525342, attempt 2),
3m 04s (48033212871), 3m 16s (48030752220).

## Fix

Only explicit job timeouts. `test` runs two OSes in one matrix, so its limit covers both:
1.5 x the slowest green job across both OSes (3m 13s on windows-latest) is 4m 50s,
rounded up to the next 5 minutes is 5; **15 minutes** matches the other macOS jobs and
leaves room for a slow `npm test` on either runner. `render` keeps its 20 minutes
(green 3m 16s).
These bounds make a hung run fail with a clear timeout; they do not affect queue waits.

## Follow-up

If the ~15 min queued cancels recur, a `runs-on` pin to a specific macOS image is a
workflow edit. Larger or self-hosted macOS runners are repository/org settings, not a
workflow edit. Whether either avoids the macOS arm64 capacity warning is **VERIFY**.
