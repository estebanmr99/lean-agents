#!/usr/bin/env bash
# #777 real-binary proof for `playwright`: the pinned @playwright/cli plus the playwright-cli skill through the Skills CLI,
# for Claude Code, OpenCode 2 and Antigravity, in throwaway HOMEs. Needs node, npm and network. Used by CI; safe locally.
#  1. install: CLI at the pin, skill of each agent, no Playwright MCP entry.
#  2. --doctor: CLI and skill rows ok.
#  3. --remove-tools playwright: the skills are gone, the CLI too (lean installed it).
#  4. --uninstall: a second install is undone whole.
# Everything this script makes (HOMEs, npm prefix, caches, socket dir) is removed on exit, including on failure.
set -euo pipefail

tmp="$(mktemp -d)"
# Every HOME this script makes lives under $tmp (mktemp honours TMPDIR), so the one trap below removes them all.
export TMPDIR="$tmp"
HOME="$(mktemp -d)"
export HOME
# A macOS worker's TMPDIR is long, and the Playwright socket path cap is about 103 bytes: give it a short folder of its own.
export PWTEST_SOCKETS_DIR="/tmp/pwsck-$$"
trap 'rm -rf "$tmp" "$PWTEST_SOCKETS_DIR"' EXIT
# npm installs the CLI here, not into the user's global prefix, and that prefix is what PATH finds first.
NPM_CONFIG_PREFIX="$tmp/npm-prefix"
npm_config_cache="$tmp/npm-cache"
export NPM_CONFIG_PREFIX npm_config_cache
export PATH="$NPM_CONFIG_PREFIX/bin:$PATH"
export XDG_CONFIG_HOME="$HOME/.config"
unset XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME
repo="$(cd "$(dirname "$0")/.." && pwd)"
pin="$(node -p "require('$repo/core/pins.json').pins['playwright-cli'].version")"
test -n "$pin"
agents=claude,opencode-v2,antigravity
lean() { node "$repo/scripts/lean.mjs" --home "$HOME" "$@" </dev/null 2>&1 | tee -a "$HOME/lean.txt"; }
fresh_home() {
  HOME="$(mktemp -d "$tmp/home.XXXXXX")"
  export HOME
  export XDG_CONFIG_HOME="$HOME/.config"
}

# 1. Install: CLI at the pin, one skill per agent (the Skills CLI's own `-g` folders), and no Playwright server where lean 2.6.0
# wrote one.
lean --yes --agents "$agents" --tools playwright --privacy standard --lang en
grep -q 'playwright-cli skill for claude-code' "$HOME/lean.txt"
if grep -q 'playwright-cli skill.*FAILED' "$HOME/lean.txt"; then echo "a skill step failed" >&2; exit 1; fi
playwright-cli --version
test -f "$HOME/.claude/skills/playwright-cli/SKILL.md"
test -f "$HOME/.agents/skills/playwright-cli/SKILL.md" # OpenCode's `-a opencode -g`: the shared folder it reads
test -f "$HOME/.gemini/config/skills/playwright-cli/SKILL.md"
node -e '
const fs = require("fs"), c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (c.mcp && c.mcp.servers && c.mcp.servers.playwright) { console.error("Playwright MCP entry written"); process.exit(1); }
' "$XDG_CONFIG_HOME/opencode/opencode.jsonc"

# 2. --doctor reads the CLI against the pin and finds each skill.
node "$repo/scripts/lean.mjs" --home "$HOME" --doctor --json </dev/null 2>/dev/null > "$HOME/doctor.json" || true
node -e '
const rows = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").replace(/^[^{]*/, "")).rows;
const bad = rows.filter((r) => /^playwright-cli/.test(r.item) && r.status === "error");
if (bad.length) { console.error(bad); process.exit(1); }
' "$HOME/doctor.json"

# 3. --remove-tools takes the skills and the CLI lean installed.
lean --yes --remove-tools playwright
! test -f "$HOME/.claude/skills/playwright-cli/SKILL.md" || { echo "skill left after --remove-tools" >&2; exit 1; }
! test -f "$HOME/.agents/skills/playwright-cli/SKILL.md" || { echo "OpenCode skill left after --remove-tools" >&2; exit 1; }
! test -f "$HOME/.gemini/config/skills/playwright-cli/SKILL.md" || { echo "Antigravity skill left after --remove-tools" >&2; exit 1; }
hash -r # bash caches the path of playwright-cli --version above; forget it so command -v looks at PATH again
! command -v playwright-cli >/dev/null || { echo "CLI left after --remove-tools: $(command -v playwright-cli)" >&2; exit 1; }

# 4. --uninstall undoes a fresh install whole.
fresh_home
lean --yes --agents claude,opencode-v2 --tools playwright --privacy standard --lang en
lean --yes --uninstall
! test -f "$HOME/.claude/skills/playwright-cli/SKILL.md" || { echo "skill left after --uninstall" >&2; exit 1; }
! test -f "$HOME/.agents/skills/playwright-cli/SKILL.md" || { echo "OpenCode skill left after --uninstall" >&2; exit 1; }
hash -r
! command -v playwright-cli >/dev/null || { echo "CLI left after --uninstall: $(command -v playwright-cli)" >&2; exit 1; }
echo "real-playwright-cli: OK"
