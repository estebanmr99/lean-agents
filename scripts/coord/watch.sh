#!/bin/bash
# Watch worker logs: exit on the first unseen WORKER_EXIT= line, or on a heartbeat timeout.
# usage: watch.sh [timeout-seconds]  (default 3000)
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
. "$HERE/lib.sh"

TIMEOUT=${1:-3000}
case $TIMEOUT in ''|*[!0-9]*) echo "usage: watch.sh [timeout-seconds]" >&2; exit 2 ;; esac
mkdir -p "$LOGS"
touch "$LOGS/.seen"
end=$(( $(date +%s) + TIMEOUT ))
while [ "$(date +%s)" -lt "$end" ]; do
  for f in "$LOGS"/session-*.log "$LOGS"/audit-*.log; do
    [ -f "$f" ] || continue
    if grep -q '^WORKER_EXIT=' "$f" && ! grep -qxF "$f" "$LOGS/.seen"; then
      echo "$f" >> "$LOGS/.seen"
      echo "EXIT $(basename "$f" .log) $(grep '^WORKER_EXIT=' "$f" | tail -1)"
      exit 0
    fi
  done
  sleep 1
done
echo "HEARTBEAT no new exits"
exit 0