---
name: setup-doctor
description: Check a lean-agents install and propose exact fixes. Use when the user asks if lean-agents works, a tool seems missing, a tool stopped loading after an update, or before a fix or update.
metadata:
  author: lean-agents
  tags:
    - lean-agents
    - diagnostics
    - troubleshooting
    - doctor
---

# setup-doctor

Read only. The engine (`scripts/lean.mjs`) is the only thing that changes files; this skill reads `--doctor` and proposes its own flags.

Run `npx -y lean-agents@<version> --doctor --json` (the latest release tag, like `lean-update`: `gh release view --repo estebanmr99/lean-agents --json tagName -q .tagName`). Without npm, use the bootstrap of that release: `curl -fsSL https://github.com/estebanmr99/lean-agents/releases/download/<tag>/install.sh | bash -s -- --doctor --json` (Windows: `install.ps1`). Inside a clone, `node scripts/lean.mjs --doctor --json`. Add `--no-mcp` when the user wants no MCP server started.

1. Read the JSON: `ok`, `behind` and `rows` (`item`, `status`, `detail`). Keep every row that is not `ok`; say in one sentence what it means and give its fix, quoting the `detail` line.
2. What each status means:
   - `error`: broken now (a missing file, a binary not found, an MCP server that does not load). It makes `ok` false.
   - `missing`: not installed at all (no `state.json`).
   - `changed`: something differs from the install record, such as an edited managed file, an old pin, or a 1.x setting. Fix: `npx -y lean-agents@<version> --update`.
   - `note`: informational (a skipped probe, an app the user owns). Quote it, propose nothing.
   - `skipped`: not checked (`--no-mcp`, network off). Say so.
3. The safe fixes, always the script and never a hand edit:
   - Drift, a reset file, an old pin, a stale 1.x setting: `npx -y lean-agents@<version> --update`. Show `npx -y lean-agents@<version> --update --dry-run --yes --json` first and run `npx -y lean-agents@<version> --update --yes` on a yes.
   - A missing tool: `--add-tools <tool> --dry-run --yes`, then `--add-tools <tool> --yes`.
   - A tool the user does not want: `--remove-tools <tool> --dry-run --yes`, then `--remove-tools <tool> --yes` (never `--uninstall`, which removes everything).
   - Regular use of the `lean-update` skill: its step 3 to 7 covers the dry run, the table, the backup and the read-back.
4. Never edit a file marked `managed by lean-agents` by hand: `--update` rewrites it (and only while the user's own value is unchanged).
5. Ask before running any fix. Report what passed, what you fixed and what is left for the user (log in, install a CLI they own, update their own tool).

## Examples

- "Does lean-agents work?" → run the doctor, quote every `error`, `missing` and `changed` row with one fix each, and list the `note` rows in one line.
- "Serena stopped loading after the update." → an `error` row names its MCP server: run `--update --dry-run --yes --json`, show what it would run, and run `--update --yes` on a yes.
