# Roadmap

What comes next, in order. Each release is one session in `docs/SPEC.md` section 14 and one release PR. A release is done when its CI jobs with real binaries are green and its issues are closed. Past releases: [`CHANGELOG.md`](../CHANGELOG.md) and [GitHub releases](https://github.com/estebanmr99/lean-agents/releases).

Latest release: [`v2.9.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.9.0) (2026-12-28, Playwright as the CLI + skill only with no MCP server, the Antigravity App instead of the IDE, `--update` that waits on open agents and finishes in the background, Serena from one `uv tool install`). Earlier: [`v2.8.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.8.0) (2026-12-15, hermetic test runs, harness pins next to an organization's system install, Serena without its dashboard).

## Direction

- CLI + skill first; an MCP server only when a tool really needs one.
- New ideas become backlog issues, not sessions. A release holds at most 3 new issues plus regression fixes.
- Never added: Oh My OpenAgent, Graphify. Warp and Orca stay config-only unless the user asks for the app.

## 2.10.0 (next)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/21):

- [#856](https://github.com/estebanmr99/lean-agents/issues/856) `--export-personal` / `--import-personal`: move a personal setup between machines.
- [#780](https://github.com/estebanmr99/lean-agents/issues/780) RTK hook for VS Code Copilot, once the Windows hook is proven.
- [#875](https://github.com/estebanmr99/lean-agents/issues/875) Skills lean installs but does not author: decide pin, upstream note or ignore.

## Research (no release date)

Measure first; build only if the numbers say so. [Milestone](https://github.com/estebanmr99/lean-agents/milestone/5):

- [#778](https://github.com/estebanmr99/lean-agents/issues/778) Context Mode native plugin on OpenCode 2, hooks and skills on VS Code.
- [#779](https://github.com/estebanmr99/lean-agents/issues/779) Serena per-agent contexts and the REPL interface.
- [#785](https://github.com/estebanmr99/lean-agents/issues/785) EGM review quality before any wider support.

## Backlog (owner steps)

- [#830](https://github.com/estebanmr99/lean-agents/issues/830) Logo or hero image, walkthrough video, site refresh.
- [#434](https://github.com/estebanmr99/lean-agents/issues/434) Launch: a write-up from real use, PRs to curated lists, Show HN with the published benchmark; check traffic a week after each step.
