# Skills

Original skills shipped by lean-agents, in the Agent Skills format (one folder per skill under `skills/`):

- `clean-slate`: removes lean-agents and the config it wrote, in five gated phases (read-only inventory, ask per group, backup, remove, re-check), reading `--doctor --json`. The engine has no `--clean-slate` flag: it ships with `setup-doctor` for every agent.
- `lean-team`: the orchestrator skill. It takes a roster of worker, auditor, security and PO roles, dispatches each as a fresh-context worker, and asks for command-and-result proof before reporting. Included in `--all-tools`.
- `lean-update`: updates a lean-agents install (with or without the script): table of installed vs pinned, backup, ask first, optional issue draft. The engine installs it for every agent.
- `parallel-sessions`: runs one agent per task in its own git worktree and merges them one at a time (helper: `scripts/parallel.mjs`).
- `setup-doctor`: checks an install with `--doctor` and proposes exact fixes.
- `token-audit`: reads your usage (via Codeburn) and suggests config changes.
- `update-models`: keeps your tier-to-model mapping and the pinned tool versions current.

`release-train` is a dev-only skill for cutting a lean-agents release. It lives in `.claude/skills/release-train` and is not shipped.

The installer adds the ones each tool needs (`lean-update`, `setup-doctor` and `clean-slate` for every agent, `lean-team` with `--tools lean-team`).
