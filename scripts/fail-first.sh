#!/usr/bin/env bash
# Prove that test files fail on a base commit (issue #644).
#
#   bash scripts/fail-first.sh <base-sha> <test-file>...
#
# The rule is "at least one changed test file fails on base": exit 0 when at
# least one does; exit 1 when every one passes on base.
#
# A test that does not compile on base (for example an import error) counts as
# a failure on base, the same as an assertion failure.
#
# Adding the `no-fail-first` label does not re-run the CI job; push again or
# re-run the job after labelling.
#
# Test-only: FAIL_FIRST_NPM replaces the `npm ci` command so tests can skip the
# install (`FAIL_FIRST_NPM=:`).
set -eu

usage() {
  echo "usage: fail-first.sh <base-sha> <test-file>..." >&2
  exit 2
}

[ "$#" -ge 2 ] || usage
base=$1
shift

ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)

git -C "$ROOT" cat-file -e "$base^{commit}" 2>/dev/null || usage

for file in "$@"; do
  case "$file" in
    tests/*.test.mjs) ;;
    *) usage ;;
  esac
  case "$file" in
    *..*) usage ;;
  esac
  git -C "$ROOT" cat-file -e "HEAD:$file" 2>/dev/null || usage
done

SCRATCH=$(mktemp -d)
WORKTREE="$SCRATCH/base"
# Single quotes: $WORKTREE and $SCRATCH are expanded when the trap runs.
trap 'git -C "$ROOT" worktree remove --force "$WORKTREE" || true; rm -rf "$SCRATCH"' EXIT

git -C "$ROOT" worktree add --detach "$WORKTREE" "$base" >/dev/null

# shellcheck disable=SC2086 # FAIL_FIRST_NPM is a command line, split on purpose.
( cd "$WORKTREE" && ${FAIL_FIRST_NPM-npm ci --ignore-scripts --no-audit --no-fund} )

for file in "$@"; do
  mkdir -p "$WORKTREE/$(dirname "$file")"
  git -C "$ROOT" show "HEAD:$file" > "$WORKTREE/$file"
done

status=1
for file in "$@"; do
  if ( cd "$WORKTREE" && node --test "$file" ); then
    echo "PASSES-ON-BASE $file"
  else
    echo "FAILS-ON-BASE $file"
    status=0
  fi
done
exit "$status"