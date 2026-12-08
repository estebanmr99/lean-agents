# Protect `main` with required checks

CI never changes repository settings. The maintainer runs this once (needs admin rights on the repo).
`tests/branch-protection.test.mjs` fails if the check names below are not job names in `.github/workflows/ci.yml` or `secret-scan.yml`:

```bash
# The slug comes from the checkout's remote, so the commands work on a fork too.
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
gh api -X PUT "repos/$REPO/branches/main/protection" --input - <<'JSON'
{
  "required_status_checks": {
    "strict": false,
    "checks": [
      { "context": "lint" },
      { "context": "scan" },
      { "context": "test (macos-latest)" },
      { "context": "test (windows-latest)" },
      { "context": "real-macos" },
      { "context": "real-windows" },
      { "context": "release-build" }
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null
}
JSON
```

To read the live list: `gh api repos/<owner>/<repo>/branches/main/protection/required_status_checks -q .contexts` (checked 2026-12-08).

- `scan` is the job of the **Secret scan** workflow (GitHub names a check after its job).
- A conditional job that GitHub skips (`if:` false) counts as passing for its required check, so a skipped `real-*` job does not block a PR. (VERIFY against the current GitHub docs.)
- Add a check here only after the job has been stable for a week.
- Undo: `gh api -X DELETE "repos/$REPO/branches/main/protection"` (with the same `REPO=` from above).

## Require review from Code Owners (owner action)

`.github/CODEOWNERS` names `@estebanmr99` for every path. Nothing enforces it until you turn it on. This repo does not change the setting; you do it.

1. Open the repo's **Settings > Rules > Rulesets** (or **Branches > Branch protection rule** for `main`). (VERIFY the menu names against the current GitHub UI.)
2. Tick **Require a pull request before merging**, then **Require review from Code Owners**.
3. Save. Do not tick **Do not allow bypassing** unless you have a second reviewer.

The same switch in the API is `required_pull_request_reviews.require_code_owner_reviews`. The JSON above sets `required_pull_request_reviews` to `null`. For the API route, replace it with `"required_pull_request_reviews": {"require_code_owner_reviews": true}`.

Caveat: GitHub does not let a PR author approve their own PR. With one owner, a code-owner review blocks every PR unless you add a second reviewer or allow admin bypass. Decide that before you turn it on.

To check the file: `gh api "repos/$REPO/codeowners/errors"` (with the same `REPO=` from above) should return an empty list.
