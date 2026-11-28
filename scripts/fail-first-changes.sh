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

git -C "$ROOT" diff --name-only --no-renames --diff-filter=AM "$base...$head" -- 'tests/*.test.mjs' |
  while IFS= read -r file; do
    printf 'tests: %s\n' "$file"
  done

if git -C "$ROOT" diff --name-only --no-renames --diff-filter=ACMRD "$base...$head" -- scripts/ tools/ bin/ install.sh install.ps1 | grep -q .; then
  echo "code: yes"
else
  echo "code: no"
fi