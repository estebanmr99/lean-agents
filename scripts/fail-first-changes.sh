#!/usr/bin/env bash
# Classify a base..head diff for the fail-first CI job (#644).
#
#   bash scripts/fail-first-changes.sh <base> <head>
#
# Prints one `tests: <file>` line per added or modified test file (a rename is
# an add, so it shows up here) and one `code: yes|no` line. `core/` is left out
# on purpose: it is rule text and pins, so bot pin bumps must pass.
set -eu

[ "$#" -eq 2 ] || {
  echo "usage: fail-first-changes.sh <base> <head>" >&2
  exit 2
}

ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
base=$1
head=$2

if ! git -C "$ROOT" rev-parse --verify -q "$base^{commit}" >/dev/null || ! git -C "$ROOT" rev-parse --verify -q "$head^{commit}" >/dev/null; then
  echo "fail-first-changes: bad base or head" >&2
  exit 2
fi

tests_raw=$(git -C "$ROOT" diff --name-only --no-renames --diff-filter=AM "$base...$head" -- 'tests/*.test.mjs')
code_raw=$(git -C "$ROOT" diff --name-only --no-renames --diff-filter=ACMRD "$base...$head" -- scripts/ tools/ bin/ install.sh install.ps1)

printf '%s\n' "$tests_raw" |
  while IFS= read -r file; do
    if [ -n "$file" ]; then printf 'tests: %s\n' "$file"; fi
  done

if [ -n "$code_raw" ]; then
  echo "code: yes"
else
  echo "code: no"
fi

