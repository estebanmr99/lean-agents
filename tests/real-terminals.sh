#!/usr/bin/env bash
# Installs the Warp and Orca agent integrations with the real agent CLIs into a throwaway HOME,
# checks what the agents resolved, then uninstalls. The terminal apps are never installed here:
# --terminal only adds the integrations (the app installs run in tests/real-terminals.ps1 on Windows).
# Used by CI; safe locally because HOME is a temp directory.
# Usage: tests/real-terminals.sh <claude|opencode-v2>
set -euo pipefail

# `! cmd` never stops a set -e script, so negative checks go through this.
refute() { if "$@"; then echo "must not succeed: $*" >&2; exit 1; fi; }

HOME="$(mktemp -d)"
export HOME
export XDG_CONFIG_HOME="$HOME/.config"
unset XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME
repo="$(cd "$(dirname "$0")/.." && pwd)"
target="${1:?usage: real-terminals.sh <claude|opencode-v2>}"
if [ "$target" = opencode-v2 ]; then trap 'opencode service stop >/dev/null 2>&1 || true' EXIT; fi

node "$repo/scripts/lean.mjs" --home "$HOME" --yes --agents "$target" --no-tools --terminal both \
  --privacy standard --lang en --profile github-copilot </dev/null 2>&1 | tee "$HOME/install.txt"
# The runner has no Orca app, so its CLI is missing and Orca's skills are skipped with one warning (#728); any other warning fails.
grep -q '^! Orca skills skipped: the .orca. CLI was not found' "$HOME/install.txt"
if grep -E '^ *! ' "$HOME/install.txt" | grep -qv 'Orca skills skipped'; then echo "unexpected warning in install output" >&2; exit 1; fi

case "$target" in
  claude)
    claude plugin list 2>&1 | tee "$HOME/plugins.txt"
    grep -q 'warp@claude-code-warp' "$HOME/plugins.txt"
    ;;
  *)
    opencode debug config > "$HOME/resolved.txt" 2>&1
    grep -q '@warp-dot-dev/opencode-warp' "$HOME/resolved.txt"
    ;;
esac

node "$repo/scripts/lean.mjs" --home "$HOME" --uninstall --yes </dev/null 2>&1 | tee "$HOME/uninstall.txt"
refute grep -qE '^ *! ' "$HOME/uninstall.txt"

case "$target" in
  claude)
    claude plugin list 2>&1 | tee "$HOME/plugins-after.txt"
    refute grep -q 'warp@claude-code-warp' "$HOME/plugins-after.txt"
    refute test -e "$HOME/.claude/skills/orca-cli"
    ;;
  *)
    # The file is the proof: OpenCode's own output can still mention a plugin it cached in HOME.
    if test -e "$XDG_CONFIG_HOME/opencode/opencode.jsonc"; then refute grep -q '@warp-dot-dev/opencode-warp' "$XDG_CONFIG_HOME/opencode/opencode.jsonc"; fi
    refute test -e "$HOME/.agents/skills/orca-cli"
    ;;
esac
echo "real-terminals: $target OK"
