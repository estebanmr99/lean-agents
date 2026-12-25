---
name: lean-team
description: Coordinate subagents (or Orca) with proof, review, and a 3-round fix cap. Use when the user says "start as orchestrator", "orchestrate this", "coordinate workers", or "use lean-team".
metadata:
  author: lean-agents
  tags:
    - lean-agents
    - orchestration
    - subagents
    - workflow
---

# lean-team

The current session is the orchestrator. Hold project context, define small tasks (goal, allowed paths, done-when check), and get user approval on multi-task plans before edits. Never push, merge, or launch paid external CLIs without user approval.

1. **Roster & dispatch (host subagents first, Orca optional):**
   - If `$XDG_CONFIG_HOME/lean-agents/team.json` or `~/.config/lean-agents/team.json` exists, read `orchestrator`, `worker`, `auditor`, `security`, and `po`. `orchestrator.agent: "any"` stays in this session; if it pins another agent/model, tell the user so they can switch if desired.
   - **Default:** dispatch fresh-context host subagents (`worker` for tasks; `review` subagent for `auditor`/`security`/`po`), honoring `team.json` model hints where the host supports them. Do not run `orca` unless requested.
   - **Orca (only when the user asks for Orca or cross-CLI dispatch):** first resolve the executable as the `orca-cli` skill's "Resolve the CLI for this session" says (`ORCA_CLI_COMMAND` when set, `orca-dev` in a dev checkout, `orca-ide` on Linux outside an Orca terminal, where bare `orca` is the GNOME screen reader, else `orca`) and use it as `<orca>` below; never run bare `orca` before this. Run `<orca> skills get orchestration` and invoke Orca as it directs. Verify `<orca> agent installed` against `team.json` (confirm/save roles unless the user said "use saved roster" and required CLIs exist), then use `<orca> orchestration worker-start`. If Orca is unavailable, fall back to host subagents and say so.
2. **Execute & prove:** Dispatch one fresh-context `worker` per task (disjoint paths when parallel). Each worker must return: changed paths, exact check command, exit code, runner summary line (pass/skip count), and any changed OS/shell/integration path not executed. Never claim a check passed without output; never `git stash` dirty edits for baselines.
3. **Review (1 by default):** After each diff, run one fresh-context review (`review` subagent / `auditor`, preferring a distinct model from `worker` when configured) given **only** the spec, diff, and proof. Add a `security` review **only** for auth, secrets, untrusted input/URLs/paths, permissions, data loss, or install/uninstall paths; run `po` only if requested.
4. **Fix cap (max 3 rounds):** Fix `BLOCKER`s and rerun checks. Require a failing reproduction test or command before fix round 2. After **3** failed fix rounds, stop patching and ask the user to rescope, park, or revert.
5. **Harden & report:** Convert any repeated correction or review-caught regression class into a deterministic test, lint, or API/type constraint instead of prose. Report changed paths, proof, and any `UNVERIFIED:` platform/runtime gaps; never push or merge without user approval.

## Examples

- "Start as orchestrator: split this feature into tasks." -> propose scoped task specs (paths + done-when checks), get approval, dispatch host `worker` subagents, and run one `review` pass per diff.
- "Orchestrate this auth fix with Orca." -> load Orca skill, dispatch `worker`, then run `auditor` and `security` fresh-context reviews before reporting proof.
