---
name: clean-slate
description: Remove lean-agents config after inventory, backup, and per-group approval. Use when the user asks for a clean slate, a reset, to start over with lean-agents, or to remove its config.
metadata:
  author: lean-agents
  tags:
    - lean-agents
    - uninstall
    - cleanup
    - reset
---

# clean-slate

Guided and gated. Nothing is removed without an explicit yes for that group, and the engine (`scripts/lean.mjs`) is the only thing that touches lean's own files: you never hand-edit a managed file. The source of truth for what lean owns is `lean-agents --doctor --json`, not this text.

Run the engine the way the user already uses it: `npx -y lean-agents@<version> --doctor --json` (the latest release tag, like `lean-update`: `gh release view --repo estebanmr99/lean-agents --json tagName -q .tagName`), the release bootstrap named in `setup-doctor`, or `node scripts/lean.mjs ...` inside a clone. Inside a clone it is `node scripts/lean.mjs --doctor --json`.

Five phases, in order. Each one ends by waiting for the user's answer. Do not run the next phase, and do not run a remove step, on your own guess.

## Phase 1: read-only inventory

Change nothing. List, and mark every line `lean` or `yours`:

- Lean's own: `lean-agents --doctor --json`. Keep `rows` (every `item`, `status`, `detail`, `owner`) and `owned` (`files` lean created, `edits` its JSON and marked-block changes, and `commands` with their `undo`). A `lean` owner is something `--uninstall` restores or undoes; `yours` is everything else.
- Other copies of the managed CLIs on PATH and in the npm global prefix (rtk, serena/uvx, context-mode, codeburn, gh, jq, uv, claude, opencode, agy, cursor-agent): lean installed one copy, another copy is the user's.
  - macOS: `for b in rtk uv uvx context-mode codeburn gh jq claude opencode agy cursor-agent; do command -v "$b"; done` and `npm prefix -g`.
  - Windows (PowerShell 5.1): `'rtk','uv','uvx','context-mode','codeburn','gh','jq','claude','opencode','agy','cursor-agent' | ForEach-Object { Get-Command $_ -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source }` and `npm prefix -g`.
- Agent config entries lean would write that lean did not write: MCP servers, plugins, skills and rules imports in the agent config files (Claude `~/.claude.json` and `~/.claude/`, OpenCode `~/.config/opencode/`, Antigravity `~/.gemini/`, VS Code and Copilot MCP files). The doctor's `note` and `changed` rows name most of them; read the file only to confirm who wrote an entry. A `managed by lean-agents` mark is `lean`; anything else is `yours`.

## Phase 2: group and ask

Group the findings into four groups and show each with its lines and their owner: binaries, MCP entries, skills and plugins, rules imports. Ask for approval per group, one question per group, and say exactly what would disappear. A yes for one group is not a yes for another. Nothing is removed without an explicit yes for that group.

## Phase 3: back up

Before any change, copy every config file the approved groups touch next to lean's backups: `~/.config/lean-agents/backups/` (Windows: `%USERPROFILE%\.config\lean-agents\backups\`), one copy per file, and print the paths. `--uninstall` also backs up the files it restores; this copy covers the user's files too.

## Phase 4: remove

- Lean-owned items: `lean-agents --uninstall` (everything), or `lean-agents --remove-tools <tool>` / `lean-agents --remove-agents <agent>` for one group. Show the dry run first (`--dry-run --yes`), then run it on a yes.
- User items: show the exact command (for example `npm uninstall -g <pkg>`, or the agent's own `mcp remove`), and run it only after a yes for that line. Never run a user command you have not printed.

Never touch, whatever the answer: sessions, chat history, auth and login files, project files, editors and editor extensions. lean-agents never handles tokens or logins; an uninstall leaves them.

## Phase 5: re-inventory

Run the inventory again, show the diff against phase 1 (gone, kept, yours), and offer a fresh `lean-agents` install (the setup-doctor link or the installer) if the user wants it.

## Error handling

- **Declined gate:** skip any declined group or command untouched, and stop without changing files if no group is approved.
- **Failed step:** stop on the error and report the failed command; for lean-owned items (`--uninstall`, `--remove-tools`, `--remove-agents`), exit `1` keeps failed undo records in `~/.config/lean-agents/state.json` (Windows: `%USERPROFILE%\.config\lean-agents\state.json`) so fixing the cause (or running the printed undo command) and rerunning the same flag finishes them.
- **Partial removal & backup:** run Phase 5 (`--doctor --json`) to see what is gone vs kept, then rerun the failed lean flag to finish or restore config files from `~/.config/lean-agents/backups/` (Windows: `%USERPROFILE%\.config\lean-agents\backups\`).

## Examples

- "Clean slate for lean-agents." → phase 1 inventory, four groups, one question each, backup, then `--uninstall` on a yes.
- "The doctor shows an old rtk I installed." → it is `yours`: show the command that removes it, run it only on a yes, keep lean's copy alone.
