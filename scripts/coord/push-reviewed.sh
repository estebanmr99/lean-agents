#!/bin/bash
# Push a worker branch only after the coordinator reviewed its workflow diff.
# usage: push-reviewed.sh <worktree> <sha>
# Exit: 0 pushed, 2 usage, 3 HEAD mismatch, 4 workflow diff not reviewed yet.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
. "$HERE/lib.sh"

if [ "$#" -ne 2 ]; then
  echo "usage: push-reviewed.sh <worktree> <sha>" >&2
  exit 2
fi
W=$1; SHA=$2
HEAD=$(git -C "$W" rev-parse HEAD) || { echo "REFUSE: not a git worktree: $W" >&2; exit 3; }
[ "$HEAD" = "$SHA" ] || { echo "REFUSE: worktree HEAD $HEAD != $SHA" >&2; exit 3; }
BRANCH=$(git -C "$W" symbolic-ref --short HEAD 2>/dev/null) \
  || { echo "REFUSE: worktree HEAD is detached" >&2; exit 3; }
printf '%s\n' "$BRANCH" | grep -qE '^session-[0-9]+-[A-Za-z0-9._-]+$' \
  || { echo "REFUSE: branch '$BRANCH' is not a session branch" >&2; exit 3; }

mkdir -p "$LOGS"
SHORT=$(git -C "$W" rev-parse --short "$SHA")
DIFF=$LOGS/workflow-diff-$SHORT.txt
if [ ! -f "$DIFF" ]; then
  git -C "$W" diff "origin/main...$SHA" -- .github/workflows > "$DIFF"
  echo "REFUSE: read $DIFF, append 'reviewed: $SHA', rerun" >&2
  exit 4
fi
grep -qxF "reviewed: $SHA" "$DIFF" \
  || { echo "REFUSE: $DIFF has no 'reviewed: $SHA' line" >&2; exit 4; }

# Push the reviewed commit to its own branch, never whatever HEAD points at.
git -C "$W" push origin "$SHA:refs/heads/$BRANCH"