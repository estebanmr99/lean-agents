#!/usr/bin/env bash
# Real-binary proof for the tools restored after #663 and for /lean-update, in throwaway HOMEs:
#  1. lean-update: the real Skills CLI installs skills/lean-update from this checkout for claude and opencode-v2,
#     the OpenCode command file lands, --uninstall removes all of it.
#  2. DCP + Ponytail on OpenCode 2: the real `opencode debug config` resolves both plugins once, with no load error;
#     --remove-tools takes them out again and --uninstall restores the original opencode.jsonc byte for byte.
#  3. Codeburn: the pinned CLI runs.
# Needs opencode on PATH. Used by CI; safe locally.
set -euo pipefail

HOME="$(mktemp -d)"
export HOME
export XDG_CONFIG_HOME="$HOME/.config"
unset XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME
refute() { if "$@"; then echo "must not succeed: $*" >&2; exit 1; fi; }
command -v opencode >/dev/null || { echo "opencode not on PATH" >&2; exit 1; }
repo="$(cd "$(dirname "$0")/.." && pwd)"
trap 'opencode service stop >/dev/null 2>&1 || true' EXIT

fresh_home() {
  HOME="$(mktemp -d)"
  export HOME
  export XDG_CONFIG_HOME="$HOME/.config"
  unset XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME
}
lean() { node "$repo/scripts/lean.mjs" --home "$HOME" "$@" </dev/null 2>&1 | tee -a "$HOME/lean.txt"; }

# 1. lean-update from the checkout (the pinned tag does not exist before the release).
export LEAN_AGENTS_SKILL_SOURCE="$repo"
lean --yes --agents claude,opencode-v2 --tools caveman --privacy standard --lang en
refute grep -q 'lean-update skill failed' "$HOME/lean.txt"
test -f "$HOME/.claude/skills/lean-update/SKILL.md"
test -f "$HOME/.agents/skills/lean-update/SKILL.md"
grep -q 'managed by lean-agents' "$XDG_CONFIG_HOME/opencode/commands/lean-update.md"
# stdout only: stderr notes after the JSON would break the parse.
node "$repo/scripts/lean.mjs" --home "$HOME" --doctor --json </dev/null 2>/dev/null > "$HOME/doctor.json" || true
# shellcheck disable=SC2016 # node script: $ and backticks are JavaScript.
node -e '
const rows = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").replace(/^[^{]*/, "")).rows;
for (const a of ["claude", "opencode-v2"]) {
  const r = rows.find((x) => x.item === `lean-update command (${a})`);
  if (!r || r.status !== "ok") { console.log(`FAIL  doctor lean-update (${a}): ${JSON.stringify(r)}`); process.exit(1); }
  console.log(`ok    doctor lean-update (${a})`);
}' "$HOME/doctor.json"
lean --uninstall --yes
refute test -e "$HOME/.claude/skills/lean-update"
refute test -e "$HOME/.agents/skills/lean-update"
refute test -e "$XDG_CONFIG_HOME/opencode/commands/lean-update.md"
unset LEAN_AGENTS_SKILL_SOURCE
echo "ok    lean-update install, doctor and undo"

# 2. DCP + Ponytail on OpenCode 2, over a user config that must come back unchanged.
opencode service stop >/dev/null 2>&1 || true
fresh_home
mkdir -p "$XDG_CONFIG_HOME/opencode"
printf '{\n  // user comment\n  "share": "manual"\n}\n' > "$XDG_CONFIG_HOME/opencode/opencode.jsonc"
cp "$XDG_CONFIG_HOME/opencode/opencode.jsonc" "$HOME/original.jsonc"
lean --yes --no-exec --agents opencode-v2 --tools dcp,ponytail --privacy standard --lang en --profile anthropic-api

check_plugins() { # $1 = expected count per plugin (1 or 0)
  opencode debug config > "$HOME/resolved.txt" 2>"$HOME/stderr.txt" || { cat "$HOME/resolved.txt" "$HOME/stderr.txt"; exit 1; }
  if LC_ALL=C grep -E -i 'LoadError|failed to load plugin' "$HOME/stderr.txt" "$HOME/resolved.txt"; then
    echo "FAIL  OpenCode logged a plugin load error" >&2; exit 1
  fi
  node --input-type=module - "$HOME/resolved.txt" "$repo" "$1" <<'JS'
import fs from 'node:fs';
const { resolvedOpenCodeConfig } = await import(`${process.argv[3]}/scripts/lib/doctor.mjs`);
const { PINS } = await import(`${process.argv[3]}/scripts/lib/pins.mjs`);
const cfg = resolvedOpenCodeConfig(fs.readFileSync(process.argv[2], 'utf8'));
const plugins = (cfg.plugins ?? cfg.plugin ?? []).map(String);
let failed = false;
for (const key of ['opencode-dcp', 'ponytail']) {
  const n = plugins.filter((p) => p.startsWith(`${PINS[key].source}@`) || p === PINS[key].source).length;
  const ok = n === Number(process.argv[4]);
  console.log(`${ok ? 'ok    ' : 'FAIL  '} ${key} registered ${n} time(s), expected ${process.argv[4]}`);
  if (!ok) failed = true;
}
if (failed) { console.log('plugins:', JSON.stringify(plugins)); process.exit(1); }
JS
  opencode service stop >/dev/null 2>&1 || true
}
check_plugins 1
lean --remove-tools dcp,ponytail --yes --no-exec
check_plugins 0
lean --uninstall --yes --no-exec
cmp "$HOME/original.jsonc" "$XDG_CONFIG_HOME/opencode/opencode.jsonc"
echo "ok    DCP + Ponytail resolve once in OpenCode 2, --remove-tools and --uninstall restore the user config"

# 3. Codeburn: the pinned package runs.
npx -y "$(node -e "import('$repo/scripts/lib/pins.mjs').then((m) => console.log(m.npmSpec('codeburn')))")" --help >/dev/null
echo "ok    Codeburn CLI runs"

# 4. --install-harness configures the requested agents even with no lean state.
fresh_home
lean --yes --no-exec --install-harness claude,opencode-v2
refute grep -q 'plan for no agents' "$HOME/lean.txt"
test -f "$HOME/.claude/CLAUDE.md"
test -f "$XDG_CONFIG_HOME/opencode/opencode.jsonc"
rm -rf "$HOME"
echo "ok    --install-harness configures claude and opencode-v2"

# 5. Native claude + pinned opencode-v2 zip + Node switch (#707).
fresh_home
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
  # A planned step may print "already there, skipped"; any other install line is a reinstall.
  if grep -E 'install claude|install opencode-v2|install context-mode' "$HOME/update2.txt" | grep -v 'already there, skipped' | grep -q .; then
    cat "$HOME/update2.txt" >&2; echo "FAIL  Node switch planned a new install" >&2; exit 1
  fi
  echo "ok    Node switch ($cur_node -> $("$alt_bin/node" -v)) ran no new install"
else
  echo "SKIP  node-switch: only one Node >= 22.20.0 installed"
fi
lean --uninstall --yes >/dev/null 2>&1 || true
PATH="$saved_path"
unset LEAN_AGENTS_SKILL_SOURCE
rm -rf "$HOME"

echo "real-restored: OK"
