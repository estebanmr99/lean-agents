#!/bin/bash
# Local PR gate: run the checks on a clean clone of the PR head, never in the worker worktree.
# usage: gate.sh <worktree> <pr> <worker-log>
# Exit: 0 ok, 2 usage/bad input, 3 HEAD vs PR head mismatch, 4 worker has not exited.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
. "$HERE/lib.sh"

if [ "$#" -lt 3 ]; then
  echo "usage: gate.sh <worktree> <pr> <worker-log>" >&2
  exit 2
fi
W=$1; PR=$2; WLOG=$3
case $PR in ''|*[!0-9]*) echo "pr must be a number" >&2; exit 2 ;; esac
grep -q '^WORKER_EXIT=' "$WLOG" 2>/dev/null \
  || { echo "REFUSE: no WORKER_EXIT= line in '$WLOG' (gate only after the worker exits)" >&2; exit 4; }

HEAD=$(git -C "$W" rev-parse HEAD)
PRHEAD=$(gh pr view "$PR" --repo "$REPO" --json headRefOid -q .headRefOid)
[ "$HEAD" = "$PRHEAD" ] || { echo "REFUSE: worktree HEAD $HEAD != PR head $PRHEAD" >&2; exit 3; }

N22=${LEAN_NODE22_BIN:-}
if [ -z "$N22" ]; then
  N22=$(for d in "$HOME"/.nvm/versions/node/v22.*/bin; do
    [ -d "$d" ] || continue
    v=${d%/bin}; v=${v##*/}
    printf '%s %s\n' "$v" "$d"
  done | sort -t. -k2,2n -k3,3n | tail -1 | cut -d' ' -f2)
fi
[ -n "$N22" ] || { echo "no Node 22: set LEAN_NODE22_BIN or install under ~/.nvm/versions/node/v22.*" >&2; exit 2; }

mkdir -p "$LOGS"
OUT=$LOGS/gate-$PR.txt
C=$(mktemp -d "${TMPDIR:-/tmp}/lean-gate-$PR.XXXXXX")
trap 'rm -rf -- "$C"' EXIT
{
  echo "date: $(date -u +%FT%TZ) pr #$PR head $PRHEAD (clean clone $C)"
  if git clone -q --no-local "$ROOT" "$C/src" && git -C "$C/src" fetch -q origin "pull/$PR/head" 2>/dev/null; then :; else
    git -C "$C/src" fetch -q "https://github.com/$REPO" "pull/$PR/head"
  fi
  git -C "$C/src" checkout -q --detach "$PRHEAD" || { echo "REFUSE: cannot check out $PRHEAD"; exit 3; }
  cd "$C/src" || exit 3
  [ -f "$ROOT/.private-denylist" ] && cp "$ROOT/.private-denylist" .
  run() { env -i PATH="$1:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin" HOME="$C/home-$2" NVM_DIR="$C/no-nvm" TMPDIR="$C/tmp" "${@:3}"; }
  mkdir -p "$C/tmp" "$C/home-default" "$C/home-n22" "$C/home-private"
  run "$(dirname "$(command -v node)")" default npm ci --ignore-scripts --no-audit --no-fund > "$LOGS/gate-$PR-ci.log" 2>&1; echo "npm_ci=$?"
  run "$(dirname "$(command -v node)")" default npm test > "$LOGS/gate-$PR-default.log" 2>&1; echo "node_default=$?"
  run "$N22" n22 npm test > "$LOGS/gate-$PR-n22.log" 2>&1; echo "node22=$?"
  run "$(dirname "$(command -v node)")" private bash scripts/check-private.sh > "$LOGS/gate-$PR-priv.log" 2>&1; echo "private=$?"
  for v in default n22; do echo "$v: $(grep -E '^(#|ℹ) (tests|pass|fail)' "$LOGS/gate-$PR-$v.log" | tr '\n' ' ')"; done
} > "$OUT" 2>&1
cat "$OUT"
! grep -qE '^(npm_ci|node_default|node22|private)=[^0]' "$OUT"