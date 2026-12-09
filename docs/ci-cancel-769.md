# Why two macOS jobs were cancelled near 15 minutes (issue #769)

Date: 2026-12-08. Evidence from `gh run view`/`gh api` on the runs below; this investigation triggered no reruns.
The cause of the cancels is not confirmed.

## Verdict

Both jobs were cancelled while still waiting for a `macos-latest` runner, with no step run
and no job timeout involved, so the cause is outside the repo. The check-run annotations
point at GitHub-hosted macOS capacity, but the exact reason for the ~15 min cut is unknown.

## Evidence

- 48035525342 att.1 (PR #768, `assets.yml`) `render`: queued 10:02:22Z, cancelled 10:17:23Z (15m 01s).
- 48039117468 att.1 (main, `ci.yml`) `test (macos-latest)`: queued 10:23:01Z, cancelled 10:38:23Z (15m 22s).
- `gh api .../attempts/1/jobs`: both have `"steps": []`, `"runner_id": 0`, `"runner_name": ""`,
  so the jobs never reached a runner and no step log exists. The attempt-1 log zips are empty
  (22 bytes for `render`; the ci zip has no `test (macos-latest)` entry).
- `gh api repos/.../check-runs/<job_id>/annotations` (jobs 147371183597 `render`,
  147383461025 `test (macos-latest)`), identical on both:
  - failure: "The job was not acquired by Runner of type hosted even after multiple attempts"
  - notice: "Due to capacity constraints, jobs targeting macOS arm64 runners may experience
    longer queue times."
- `render` has `timeout-minutes: 20`, so its cancel came 5 min before that limit;
  `test (macos-latest)` had no `timeout-minutes` at the time. `timeout-minutes` counts
  execution after a runner picks the job, never queue time, so neither could be involved.
- `ci.yml`: `concurrency: group: ci-${{ github.ref }}`, `cancel-in-progress: ${{ github.event_name
  == 'pull_request' }}`. Run 48039117468 is a `push` to `main` (cancel-in-progress false) and
  the only `CI` run on `refs/heads/main` between 10:00Z and 10:45Z, so no group cancellation.
- `assets.yml` has no `concurrency:` block, so no run can cancel its `render` job.
- No `sleep`/`SECONDS`/step timeout in `scripts/` or `tests/` runs for 15 min.

## Reruns and green durations

Rerun queue times are measured from each attempt's own start:

- 48035525342 `render` att.2: created 10:18:33Z, started 10:18:36Z (3s queued), ran 3m 05s.
- 48039117468 `test (macos-latest)` att.2: created 10:39:49Z, started 10:39:53Z (4s queued),
  ran 1m 03s (10:39:53Z to 10:40:56Z).

Both reruns passed. Ten green `CI` runs on `main` (2026-12-05 to 2026-12-08), `test` job
`started_at` to `completed_at`: macos-latest 27s to 1m 29s; windows-latest 1m 20s to
3m 13s (slowest, run 48064089170). `render` on `assets.yml`: 3m 05s (48035525342 att.2),
3m 04s (48033212871), 3m 16s (48030752220).

## Fix

Only explicit job timeouts; no `concurrency` change, because no concurrency group cancelled either run.
`test` runs both OSes in one matrix, so the limit covers both: 15 minutes is almost 5x the
slowest green test job (3m 13s), headroom for slow runners. `render` keeps its 20 minutes
(green 3m 16s). These bounds turn a hung run into a clear timeout; they do not affect
queue waits.
