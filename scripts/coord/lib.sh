#!/bin/bash
# shellcheck disable=SC2034
# Shared paths for the coordinator scripts. Source it, do not run it.
COMMON=$(git rev-parse --path-format=absolute --git-common-dir) || exit 2
case $COMMON in
  */.git) ROOT=${COMMON%/.git} ;;
  *) echo "coord: not a git worktree ($COMMON)" >&2; exit 2 ;;
esac
COORD=${LEAN_COORD_DIR:-$COMMON/lean-coord}
LOGS=$COORD/logs
REPO=${LEAN_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}