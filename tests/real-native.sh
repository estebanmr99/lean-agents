#!/usr/bin/env bash
# Native Claude Code + pinned OpenCode 2 zip + Node switch on macOS (#707), in a throwaway HOME. Used by CI; safe locally.
set -euo pipefail

HOME="$(mktemp -d)"
export HOME
export XDG_CONFIG_HOME="$HOME/.config"
unset XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME
refute() { if "$@"; then echo "must not succeed: $*" >&2; exit 1; fi; }
repo="$(cd "$(dirname "$0")/.." && pwd)"
lean() { node "$repo/scripts/lean.mjs" --home "$HOME" "$@" </dev/null 2>&1 | tee -a "$HOME/lean.txt"; }

export LEAN_AGENTS_SKILL_SOURCE="$repo"
# The runner's own claude/opencode (job setup) would count as yours and be skipped.
saved_path="$PATH"
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -vE '/\.local/bin/?$|/\.opencode/bin/?$' | paste -sd: -)"
claude_pin="$(node -p "require('$repo/core/pins.json').pins['claude-code'].version")"
oc_pin="$(node -p "require('$repo/core/pins.json').pins['opencode-v2'].version")"
lean --yes --install-harness claude,opencode-v2
"$HOME/.local/bin/claude" --version | grep -q "$claude_pin"
"$HOME/.opencode/bin/opencode" --version | grep -q "$oc_pin"
refute npm ls -g @anthropic-ai/claude-code >/dev/null 2>&1
echo "ok    native claude ($claude_pin) and zip opencode ($oc_pin) installed without npm"

cur_node="$(node -v)"
alt_bin=""
for d in "${NVM_DIR:-/dev/null}"/versions/node/*/bin "${RUNNER_TOOL_CACHE:-/dev/null}"/node/*/*/bin; do
  [ -x "$d/node" ] || continue
  v="$("$d/node" -v 2>/dev/null || true)"
  if [ -n "$v" ] && [ "$v" != "$cur_node" ] && node -e 'const [a,b]=process.argv[1].replace(/^v/,"").split(".").map(Number); process.exit(a>22||(a===22&&b>=20)?0:1)' "$v"; then alt_bin="$d"; break; fi
done
if [ -n "$alt_bin" ]; then
  # A new shell would have the installers' folders on PATH (rc block).
  PATH="$alt_bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH" node "$repo/scripts/lean.mjs" --home "$HOME" --update --yes </dev/null > "$HOME/update2.txt" 2>&1
  # A planned step may print "already there, skipped"; any install line that is not one is a reinstall. The plan names the
  # Node it installs on when a tool Node is picked; with no tool Node the argv carries that Node. Either way only the
  # alternate Node counts: PATH also carries the runner's setup-node copy, and that is not the switch.
  picked="$(sed -n 's/^  Node for context-mode: \([^ ]*\).*/\1/p' "$HOME/update2.txt")"
  reinstall="$(awk -v alt="$alt_bin" -v pick="${picked:-}" '
    /^[ -]*install (claude|opencode-v2|context-mode)/ && !/already there, skipped/ {
      line = $0
      getline nxt
      if (line ~ /on Node /) { if (!pick || line ~ ("on Node " pick)) next }
      else if (nxt ~ "\\$ " alt "/node ") next
      print line
    }' "$HOME/update2.txt")"
  if [ -n "$reinstall" ]; then
    printf '%s\n' "$reinstall" >&2
    cat "$HOME/update2.txt" >&2; echo "FAIL  Node switch planned a new install" >&2; exit 1
  fi
  echo "ok    Node switch ($cur_node -> $("$alt_bin/node" -v)): tools on Node ${picked:-in argv}, no new install"
else
  echo "SKIP  node-switch: only one Node >= 22.20.0 installed"
fi
lean --uninstall --yes >/dev/null 2>&1 || true
PATH="$saved_path"
unset LEAN_AGENTS_SKILL_SOURCE
rm -rf "$HOME"

echo "real-native: OK"
