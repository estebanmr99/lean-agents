#!/usr/bin/env bash
# Installs Caveman, lean-team and the playwright-cli skill (#876) with the real Skills CLI into a throwaway HOME, then uninstalls.
# ~/.gemini/antigravity-cli stays in place on purpose: `skills remove -a opencode` then keeps
# ~/.agents/skills, because it thinks another agent still uses it. Used by CI; safe locally.
# Usage: tests/real-skills-undo.sh <agents>, for example claude,opencode-v2,vscode-copilot,cursor. --no-core keeps rtk and
# context-mode out, so the Skills CLI is the only real installer it runs, plus `npm install -g @playwright/cli` at its pin
# when no playwright-cli is on PATH, into an npm prefix inside the throwaway HOME.
set -euo pipefail

# `! cmd` never stops a set -e script, so negative checks go through this.
refute() { if "$@"; then echo "must not succeed: $*" >&2; exit 1; fi; }

agents="${1:?usage: real-skills-undo.sh <agents>}"

HOME="$(mktemp -d)"
export HOME
export XDG_CONFIG_HOME="$HOME/.config"
unset XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME
export NPM_CONFIG_PREFIX="$HOME/.npm-global" npm_config_prefix="$HOME/.npm-global" npm_config_cache="$HOME/.npm-cache"
repo="$(cd "$(dirname "$0")/.." && pwd)"
skills="$HOME/.agents/skills"

mkdir -p "$HOME/.gemini/antigravity-cli"
node "$repo/scripts/lean.mjs" --home "$HOME" --yes --no-core --agents "$agents" --tools caveman,lean-team,playwright \
  --privacy standard --lang en </dev/null 2>&1 | tee "$HOME/install.txt"
refute grep -qE '^ *! ' "$HOME/install.txt"

case ",$agents," in *,claude,*) test -f "$HOME/.claude/skills/lean-team/SKILL.md" && test -f "$HOME/.claude/skills/playwright-cli/SKILL.md" ;; esac
case ",$agents," in *,opencode-v*|*,vscode-copilot,*|*,cursor,*) test -f "$skills/lean-team/SKILL.md" && test -f "$skills/playwright-cli/SKILL.md" ;; esac
# #900: ultracave and megacave (the targets of `/caveman ultra` and `/caveman wenyan`) come with Caveman.
for name in caveman caveman-compress caveman-stats ultracave megacave; do
  case ",$agents," in *,claude,*) test -f "$HOME/.claude/skills/$name/SKILL.md" ;; esac
  case ",$agents," in *,opencode-v*|*,vscode-copilot,*|*,cursor,*) test -f "$skills/$name/SKILL.md" ;; esac
done
# lean-update comes with --agents alone (#832: its undo is per agent too).
test -f "$HOME/.claude/skills/lean-update/SKILL.md"

# --remove-tools drops a lean skill for every agent too (#832), even with the antigravity dir present, so nothing stays
# in the shared folder for a later --uninstall to orphan.
node "$repo/scripts/lean.mjs" --home "$HOME" --remove-tools lean-team --yes </dev/null 2>&1 | tee "$HOME/remove-tools.txt"
refute grep -qE '^ *! ' "$HOME/remove-tools.txt"
refute test -e "$skills/lean-team"
refute test -e "$HOME/.claude/skills/lean-team"

node "$repo/scripts/lean.mjs" --home "$HOME" --uninstall --yes </dev/null 2>&1 | tee "$HOME/uninstall.txt"
refute grep -qE '^ *! ' "$HOME/uninstall.txt"

# lean-update comes with the same install; --uninstall removes every copy, even with the antigravity dir present (the CLI
# keeps a folder another skill agent still uses when the undo names an agent, so --uninstall must not).
# #876: playwright-cli goes one agent at a time (-a), Claude Code's first, so no copy is left in any of these folders.
for name in caveman caveman-compress caveman-stats ultracave megacave playwright-cli; do
  refute test -e "$skills/$name"
  refute test -e "$HOME/.claude/skills/$name"
  refute test -e "$HOME/.copilot/skills/$name"
  refute test -e "$HOME/.cursor/skills/$name"
  refute test -e "$XDG_CONFIG_HOME/opencode/skills/$name"
done
refute test -e "$HOME/.claude/skills/lean-update"
test -z "$(ls -A "$skills" 2>/dev/null)"
refute grep -qs caveman "$HOME/.agents/.skill-lock.json"
refute grep -qs playwright-cli "$HOME/.agents/.skill-lock.json"
echo "real-skills-undo: $agents OK"
