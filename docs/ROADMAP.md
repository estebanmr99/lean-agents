# Roadmap

What comes next, in order. Each step is one build session in `docs/SPEC.md` section 14 and one PR. A step is done when its CI job with real binaries is green and its issues are closed.

Latest release: [`v2.8.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.8.0) (2026-12-15, hermetic test runs that cannot reach the host Node, Windows CI hermetic too, harness pins and ownership next to an organization's system install, Serena without its dashboard, every pin refreshed, `--uninstall` keeps an MCP entry you replaced). Earlier: [`v2.7.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.7.0) (2026-12-11, Playwright as the pinned CLI + skill with the MCP server opt-in as `playwright-mcp`, signed-in browser for Claude Code and Antigravity through `playwright-cli attach`, lean-owned `rtk` and `context-mode`, the `clean-slate` skill, fixes from the 2.6.0 install). Earlier: [`v2.6.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.6.0) (2026-12-09, team MCP servers and skills from one `custom.json`, the lean-team method (proof-first review agent, one review per diff, 3-round cap), a new README look, README claims backed by evidence). Earlier: [`v2.5.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.5.0) (2026-12-09, backlog close-out: every pin moved to its 2026-12-08 release, Orca's own skills with `--terminal orca`, VS Code Copilot harness MCP file, harness-level web-tool deny when outbound is off, parallel sessions for any agent, 2.4.0 audit leftovers). Earlier: [`v2.4.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.4.0) (2026-12-08, whole-repo audit fixes: atomic `state.json`, no subagent web tools when outbound is off, SHA256-pinned CI installers, tighter skills, `npm run check`). Earlier: [`v2.3.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.3.0) (2026-12-08, 2.2.1 Windows trial fixes, `--remove-agents`, `--doctor --no-mcp`, one OpenCode preset), [`v2.2.1`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.2.1) (2026-12-06, real-PC fixes: nvm-windows npm copies move to native installers, one Antigravity IDE doctor row, stale failed step no longer fails `--doctor`). Development is paused: only regression fixes, pin bumps and VERIFY resolutions. Earlier: [`v2.2.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.2.0) (2026-12-05, fresh-PC trial fixes, one lean Node with native Claude Code and OpenCode installers, summary page back), [`v2.1.1`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.1.1) (2026-12-05, fixes from the first real-PC trial of 2.1.0: `--update`, `--uninstall`, `--doctor`, app installs; Antigravity IDE opt-in), [`v2.1.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.1.0) (2026-12-05, "the kit": restored tools and `/lean-update`, harness tracking, methodology, `lean-team` skill), [`v2.0.5`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.0.5) (2026-11-29, `--doctor` Cursor duplicates, Windows long-path display, `--update` inside OpenCode), [`v2.0.4`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.0.4) (2026-11-29, Windows version probes quote `.cmd` shim arguments like every other command), [`v2.0.3`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.0.3) (2026-11-29, ships the unpublished v2.0.2: `--preset rules-ab`, canonical fail-closed boundary checks, release build on macOS with npm signature and dependency audit), [`v2.0.1`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.0.1) (2026-11-29, Windows spawns no longer trust the current folder or a relative `ComSpec`/`SystemRoot`; release builds verify npm signatures and audit shipped dependencies), [`v2.0.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v2.0.0) (2026-11-28, breaking: macOS and Windows only, OpenCode 2.x only, pruned adapters and tools; published token-savings benchmark), [`v1.4.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.4.0) (2026-11-28, `--remove-tools`, `/lean-update` command in OpenCode, OpenCode steps deferred inside a session, pinned marketplace sha check, Windows current-folder spawn fixes, `--doctor` stub and service fixes), [`v1.3.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.3.0) (2026-11-27, an agent updates an existing install end to end, also inside OpenCode; Claude plugin pin moves, managed Warp/Orca updates, OpenCode 2 `cli.json` and MCP OAuth fixes, Context Mode `--agent`, `e2e-update` CI proof), [`v1.2.5`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.2.5) (2026-11-27, Windows home-path shortening, shorter `core/AGENTS.md`, changelog fragments, shared release gate, CI download retries), [`v1.2.4`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.2.4) (2026-11-27, `--adopt` lists every nvm global, `--doctor` stale-hash fix, context-mode plugin pin, multi-agent benchmark harness), [`v1.2.3`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.2.3) (2026-11-26, `--preflight`, quiet output, safer `--update`, no shell-mode child processes), [`v1.2.2`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.2.2) (2026-11-26), [`v1.2.1`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.2.1) (2026-11-25), [`v1.2.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.2.0) (2026-11-24), [`v1.1.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.1.0) (2026-11-23), [`v1.0.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v1.0.0) (2026-11-20), [`v0.8.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v0.8.0) (2026-11-12), [`v0.7.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v0.7.0) and [`v0.6.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v0.6.0) (2026-11-06, which raised the minimum Node to 22.20), and [`v0.5.0`](https://github.com/estebanmr99/lean-agents/releases/tag/v0.5.0) (2026-11-04).

## Done in 0.6.0: fixes from real installs (planned as 0.5.1)

Found while installing on two Windows 11 work PCs behind a corporate proxy.

| Session | Issues | What changes |
| --- | --- | --- |
| 16 — Fixes and docs | [#20](https://github.com/estebanmr99/lean-agents/issues/20), [#27](https://github.com/estebanmr99/lean-agents/issues/27), [#31](https://github.com/estebanmr99/lean-agents/issues/31), [#32](https://github.com/estebanmr99/lean-agents/issues/32), [#39](https://github.com/estebanmr99/lean-agents/issues/39) | GSD no longer crashes with Cursor or VS Code Copilot; the test suite passes on Windows hosts with a proxy; privacy table, `tests/README.md` and compatibility rows fixed; OpenCode 2 on Windows found from PowerShell; Context Mode v2 install for Copilot CLI and Antigravity |
| 17 — Windows: Cursor CLI and Orca | [#21](https://github.com/estebanmr99/lean-agents/issues/21), [#22](https://github.com/estebanmr99/lean-agents/issues/22), [#23](https://github.com/estebanmr99/lean-agents/issues/23), [#25](https://github.com/estebanmr99/lean-agents/issues/25), [#26](https://github.com/estebanmr99/lean-agents/issues/26), [#28](https://github.com/estebanmr99/lean-agents/issues/28), [#29](https://github.com/estebanmr99/lean-agents/issues/29) | `orca-cli` skill for Cursor and VS Code Copilot; Cursor CLI works from Git Bash and behind a proxy; Orca status hooks work behind a proxy; `--doctor` reports Orca's own hooks; a "Still needed from you" list after install |

## Done in 0.6.0: install less, pin what runs, bring your setup

| Session | Issues | What changes |
| --- | --- | --- |
| 18 — Pick only what you need, pin versions | [#30](https://github.com/estebanmr99/lean-agents/issues/30), [#33](https://github.com/estebanmr99/lean-agents/issues/33), [#40](https://github.com/estebanmr99/lean-agents/issues/40) | `--no-core` skips RTK and Context Mode; MCP servers and skills use pinned versions, bumped by a skill with your approval; `--doctor` reports drift; a daily check opens one issue per tool when a new version ships |
| 21 — Lean CI | [#42](https://github.com/estebanmr99/lean-agents/issues/42) | PRs use pinned versions and skip real-binary jobs on docs-only changes; every job has a timeout; a trimmed matrix; a daily run with the latest versions opens one issue when it breaks; the required checks and the `gh api` command are documented |
| 19 — Migrate from another harness | [#34](https://github.com/estebanmr99/lean-agents/issues/34) | `--migrate <from|auto>` copies rules, agents, skills, MCP servers and prompts from VS Code Copilot, Claude Code, Cursor, OpenCode or Copilot CLI to the agents you pick; never overwrites, never copies secret values, reports hooks instead of converting them |
| 20 — Install with an agent | [#35](https://github.com/estebanmr99/lean-agents/issues/35), [#36](https://github.com/estebanmr99/lean-agents/issues/36), [#37](https://github.com/estebanmr99/lean-agents/issues/37) | A guide and copy-paste prompt so your agent installs only what you ask; `--json` for `--dry-run` and `--doctor`; opt-in, redacted issue drafts after a failure; `gh` preselected with `--no-gh` |

## 0.7.0: trust what runs, then ship to npm

Scope and order from the architecture checkpoint `docs/checkpoints/0.7.0.md`, accepted by the owner on 2026-11-06.

| Session | Issues | What changes |
| --- | --- | --- |
| 45 — Agent-first updates (done) | [#45](https://github.com/estebanmr99/lean-agents/issues/45) | `lean-update` skill, `--update` prints old -> new, daily pin-bump PR |
| 58 — 1-minute README (done) | [#58](https://github.com/estebanmr99/lean-agents/issues/58) | Short README EN and ES with a support matrix, enforced in CI |
| 59 — Architecture checkpoint | [#59](https://github.com/estebanmr99/lean-agents/issues/59) | One keep / change / spike per question; this scope |
| 69 — CI trust | [#69](https://github.com/estebanmr99/lean-agents/issues/69), [#70](https://github.com/estebanmr99/lean-agents/issues/70), [#56](https://github.com/estebanmr99/lean-agents/issues/56) | Actions pinned by SHA, least-privilege tokens, macOS jobs fixed or trimmed, one update channel, `ci-latest` green |
| 68 — File safety and redaction | [#68](https://github.com/estebanmr99/lean-agents/issues/68), [#67](https://github.com/estebanmr99/lean-agents/issues/67), [#74](https://github.com/estebanmr99/lean-agents/issues/74), [#72](https://github.com/estebanmr99/lean-agents/issues/72) | No symlink or out-of-home writes, more token formats redacted, child env allowlist, doctor obeys the network preset |
| 71 — Contributor and governance docs | [#71](https://github.com/estebanmr99/lean-agents/issues/71), [#73](https://github.com/estebanmr99/lean-agents/issues/73) | Dev setup, adapter path, `SECURITY.md`, PR template, `CODEOWNERS` |
| 79 — OpenCode 1.x safety and Orca | [#79](https://github.com/estebanmr99/lean-agents/issues/79), [#78](https://github.com/estebanmr99/lean-agents/issues/78) | Never cross OpenCode 1.x to 2.x, warn about session loss; Orca status icons on OpenCode 1.19 |
| 107 — Context Mode MCP starts with server | [#107](https://github.com/estebanmr99/lean-agents/issues/107) | `core/mcp.json` registers Context Mode with the server subcommand |
| 108 — One update channel (done) | [#108](https://github.com/estebanmr99/lean-agents/issues/108) | The pin-bump PR from `ci-latest` is the only update channel; `version-watch` workflow removed |
| 93 — migrate owned-file check | [#93](https://github.com/estebanmr99/lean-agents/issues/93) | Owned-file check matches the mark only where it belongs |
| 64 — Pin and verify downloaded code | [#64](https://github.com/estebanmr99/lean-agents/issues/64), [#66](https://github.com/estebanmr99/lean-agents/issues/66), [#75](https://github.com/estebanmr99/lean-agents/issues/75) | Serena, Context Mode, ponytail, Warp and the Bun installer pinned and checked |
| 50 — Pin bumps | [#50](https://github.com/estebanmr99/lean-agents/issues/50), [#51](https://github.com/estebanmr99/lean-agents/issues/51), [#52](https://github.com/estebanmr99/lean-agents/issues/52) | orca-cli, gsd-core, playwright-mcp |
| 44 — Context Mode on Node < 24.15 | [#44](https://github.com/estebanmr99/lean-agents/issues/44), [#104](https://github.com/estebanmr99/lean-agents/issues/104) (points 1 to 3) | Install Node 24 via nvm, or skip Context Mode; engines check, `node` field per pin, nvm Node with absolute registration |
| 65 — How you get it | [#65](https://github.com/estebanmr99/lean-agents/issues/65), [#46](https://github.com/estebanmr99/lean-agents/issues/46) | Bootstraps default to the release tag; `npx lean-agents` from npm |
| Archive done sessions | — | Finished session blocks move out of `docs/SPEC.md` |

## 0.8.0 (done)

- [#80](https://github.com/estebanmr99/lean-agents/issues/80) part 1: optional agent install and uninstall, `--migrate` to and from Antigravity, `--upgrade-agent opencode` dry run and the `lean-migrate` skill.
- [#60](https://github.com/estebanmr99/lean-agents/issues/60): the multi-agent coordinator workflow as an opt-in playbook.
- [#104](https://github.com/estebanmr99/lean-agents/issues/104) points 4 and 5: Node runtime per tool in `--doctor`.
- [#106](https://github.com/estebanmr99/lean-agents/issues/106), [#132](https://github.com/estebanmr99/lean-agents/issues/132): adopt a hand-built machine (inventory, back up, one Node, undo, keep OpenCode 1.x sessions).
- [#124](https://github.com/estebanmr99/lean-agents/issues/124), [#123](https://github.com/estebanmr99/lean-agents/issues/123), [#130](https://github.com/estebanmr99/lean-agents/issues/130), [#78](https://github.com/estebanmr99/lean-agents/issues/78) (Windows shim).

## 0.9.0 (folded into 1.0.0)

No 0.9.0 release was cut: its scope (the guided OpenCode 1.x to 2.x upgrade, [#80](https://github.com/estebanmr99/lean-agents/issues/80) part 2, and the 0.8.0 audit fixes) shipped in 1.0.0.

## On hold

| Session | Issues | What changes |
| --- | --- | --- |
| 9 — Showcase | — | Logo, one short GIF per use case (dry run, uninstall, all-off preset, team mode), "who it is for" in the README |

## 1.0.0

Details in `CHANGELOG.md` and `audit-1.0.0.md`. Closed: the 0.8.0 audit issues ([#155](https://github.com/estebanmr99/lean-agents/issues/155) to [#169](https://github.com/estebanmr99/lean-agents/issues/169) except [#160](https://github.com/estebanmr99/lean-agents/issues/160)), [#181](https://github.com/estebanmr99/lean-agents/issues/181) and the review follow-ups. Code and docs are merged for these; they stay open for proof only the owner can give (see the audit, "Owner-only gates"):

- [#80](https://github.com/estebanmr99/lean-agents/issues/80) part 2: guided OpenCode 1.x to 2.x upgrade with `opencode1` side by side, permanent session backup, undo and rollback. Open: the work-PC trial ([#145](https://github.com/estebanmr99/lean-agents/issues/145)).
- [#179](https://github.com/estebanmr99/lean-agents/issues/179): fresh machine, `--everything` from a clean Mac or Windows PC, nightly CI. Open: fresh Mac and PC runs by the owner.
- [#180](https://github.com/estebanmr99/lean-agents/issues/180): install with the VS Code Copilot chat agent. Open: a logged-in run (`docs/vscode-agent-checklist.md`).
- [#182](https://github.com/estebanmr99/lean-agents/issues/182): release train: update plan, agent CLI upgrades inside a major, `--update --undo`, self-updaters off.
- [#160](https://github.com/estebanmr99/lean-agents/issues/160): npm publish through trusted publishing only. Open until the tag run proves it.

## 1.1.0 (released 2026-11-23)

Details in `CHANGELOG.md` and `audit-1.1.0.md`.

## 1.2.0 (released 2026-11-24)

Details in `CHANGELOG.md` and `audit-1.2.0.md`.

- [#407](https://github.com/estebanmr99/lean-agents/issues/407): own Code Mode MCP proxy core, PR 1 of 5 (groundwork: the installer does not use it yet).
- Codex CLI spike ([#432](https://github.com/estebanmr99/lean-agents/issues/432)): verdict go; manual CI workflow.
- CI guard: a PR that lowers the test count fails unless its body says why ([#443](https://github.com/estebanmr99/lean-agents/issues/443)).
- Repo cleanup and archive: finished audits, checkpoints and sessions stay in `docs/archive/`.
- Community basics: [Code of Conduct](../CODE_OF_CONDUCT.md) ([#429](https://github.com/estebanmr99/lean-agents/issues/429)); the social preview image is an owner step ([#442](https://github.com/estebanmr99/lean-agents/issues/442)).

## 1.2.3 (done)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/3), all closed: [#495](https://github.com/estebanmr99/lean-agents/issues/495), [#488](https://github.com/estebanmr99/lean-agents/issues/488), [#475](https://github.com/estebanmr99/lean-agents/issues/475), [#493](https://github.com/estebanmr99/lean-agents/issues/493), [#476](https://github.com/estebanmr99/lean-agents/issues/476), [#477](https://github.com/estebanmr99/lean-agents/issues/477). Audit: `docs/audit-1.2.3.md`. Also ships what is already on main: `--preflight`, quiet output with a per-run log, and `--update` asking nothing mid-run.

## 1.2.4 (done)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/4), all closed: [#492](https://github.com/estebanmr99/lean-agents/issues/492), [#490](https://github.com/estebanmr99/lean-agents/issues/490), [#460](https://github.com/estebanmr99/lean-agents/issues/460), [#486](https://github.com/estebanmr99/lean-agents/issues/486). The npm-globals part of [#465](https://github.com/estebanmr99/lean-agents/issues/465) shipped; the rest moved to 1.2.6; [#465](https://github.com/estebanmr99/lean-agents/issues/465) moved to 1.3.0.

## 1.2.5 (done)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/6), all closed: [#516](https://github.com/estebanmr99/lean-agents/issues/516), [#532](https://github.com/estebanmr99/lean-agents/issues/532), [#515](https://github.com/estebanmr99/lean-agents/issues/515), [#505](https://github.com/estebanmr99/lean-agents/issues/505), [#506](https://github.com/estebanmr99/lean-agents/issues/506). Audit: `docs/audit-1.2.5.md`. [#507](https://github.com/estebanmr99/lean-agents/issues/507) and [#508](https://github.com/estebanmr99/lean-agents/issues/508) moved to 1.2.6; [#465](https://github.com/estebanmr99/lean-agents/issues/465) moved to 1.3.0.

## 1.3.0 (done, planned as 1.2.6)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/7), all closed: [#546](https://github.com/estebanmr99/lean-agents/issues/546), [#548](https://github.com/estebanmr99/lean-agents/issues/548), [#547](https://github.com/estebanmr99/lean-agents/issues/547), [#555](https://github.com/estebanmr99/lean-agents/issues/555), [#556](https://github.com/estebanmr99/lean-agents/issues/556), [#558](https://github.com/estebanmr99/lean-agents/issues/558), [#561](https://github.com/estebanmr99/lean-agents/issues/561), [#562](https://github.com/estebanmr99/lean-agents/issues/562), [#527](https://github.com/estebanmr99/lean-agents/issues/527), [#518](https://github.com/estebanmr99/lean-agents/issues/518). Theme: an agent or `/lean-update` updates an existing install end to end with no manual step. Features made it a minor release (SemVer). Audit: `docs/audit-1.3.0.md`.

## 1.4.0 (done)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/8), closed: [#575](https://github.com/estebanmr99/lean-agents/issues/575), [#573](https://github.com/estebanmr99/lean-agents/issues/573), [#523](https://github.com/estebanmr99/lean-agents/issues/523), [#525](https://github.com/estebanmr99/lean-agents/issues/525), [#526](https://github.com/estebanmr99/lean-agents/issues/526), [#576](https://github.com/estebanmr99/lean-agents/issues/576), [#580](https://github.com/estebanmr99/lean-agents/issues/580), [#586](https://github.com/estebanmr99/lean-agents/issues/586), [#587](https://github.com/estebanmr99/lean-agents/issues/587), [#590](https://github.com/estebanmr99/lean-agents/issues/590), [#591](https://github.com/estebanmr99/lean-agents/issues/591), [#592](https://github.com/estebanmr99/lean-agents/issues/592), [#593](https://github.com/estebanmr99/lean-agents/issues/593). Theme: one command controls everything (`--remove-tools`, `/lean-update`, no manual step inside OpenCode, security fixes). Moved to 1.5.0: [#572](https://github.com/estebanmr99/lean-agents/issues/572) (remainder), [#597](https://github.com/estebanmr99/lean-agents/issues/597), [#579](https://github.com/estebanmr99/lean-agents/issues/579), [#557](https://github.com/estebanmr99/lean-agents/issues/557); [#589](https://github.com/estebanmr99/lean-agents/issues/589) to Backlog. Audit: `docs/audit-1.4.0.md`.

## 2.0.0–2.0.5 (done)

- **2.0.0** (2026-11-28): scope pruned to macOS, Windows and OpenCode 2.x; measured token-savings benchmark on OpenCode 2.2.7.
- **2.0.1** (2026-11-29): Windows no longer resolves tools from the current folder or an untrusted `ComSpec`/`SystemRoot` (#640).
- **2.0.2**: never published; re-shipped as 2.0.3.
- **2.0.3** (2026-11-29): `--preset rules-ab` compares compressed and plain-English rules; `npm test` leaves no temp directories.
- **2.0.4** (2026-11-29): Windows version probes quote `.cmd` shim arguments.
- **2.0.5** (2026-11-29): `--doctor` flags Cursor duplicates; Windows long paths show the home as `~`.

## 2.1.0 "the kit" (2026-12-05)

- Opt-in tools restored: DCP (OpenCode 2 only), Ponytail, i-have-adhd, Codeburn, `/lean-update` and `--install-terminal`.
- Harness tracking; experimental `--install-harness` installs only missing harnesses and records them as lean-owned (`--update` touches only those). Check-first methodology; experimental EGM.
- The shared `lean-team` skill with a reversible role roster that uses Orca agent ids.
- Release record: branch `session-527-kit`; npm publish: on the [npm package page](https://www.npmjs.com/package/lean-agents).

## Done in 2.4.0: audit and fixes

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/15): [#748](https://github.com/estebanmr99/lean-agents/issues/748) (whole-repo audit, then fixes), [#749](https://github.com/estebanmr99/lean-agents/issues/749), [#750](https://github.com/estebanmr99/lean-agents/issues/750), [#752](https://github.com/estebanmr99/lean-agents/issues/752), [#753](https://github.com/estebanmr99/lean-agents/issues/753). Released in PR [#768](https://github.com/estebanmr99/lean-agents/pull/768).

## Done in 2.5.0: backlog close-out

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/16): [#728](https://github.com/estebanmr99/lean-agents/issues/728), [#754](https://github.com/estebanmr99/lean-agents/issues/754), [#755](https://github.com/estebanmr99/lean-agents/issues/755), [#756](https://github.com/estebanmr99/lean-agents/issues/756), [#757](https://github.com/estebanmr99/lean-agents/issues/757), [#758](https://github.com/estebanmr99/lean-agents/issues/758), [#759](https://github.com/estebanmr99/lean-agents/issues/759), [#765](https://github.com/estebanmr99/lean-agents/issues/765), [#769](https://github.com/estebanmr99/lean-agents/issues/769), [#781](https://github.com/estebanmr99/lean-agents/issues/781), [#782](https://github.com/estebanmr99/lean-agents/issues/782), [#784](https://github.com/estebanmr99/lean-agents/issues/784), [#792](https://github.com/estebanmr99/lean-agents/issues/792). Released in PR [#809](https://github.com/estebanmr99/lean-agents/pull/809). Custom MCP servers ([#730](https://github.com/estebanmr99/lean-agents/issues/730)) moved to 2.6.0.

## Done in 2.6.0: custom MCP, skills and presentation

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/17): [#730](https://github.com/estebanmr99/lean-agents/issues/730), [#796](https://github.com/estebanmr99/lean-agents/issues/796), [#805](https://github.com/estebanmr99/lean-agents/issues/805), [#807](https://github.com/estebanmr99/lean-agents/issues/807), [#812](https://github.com/estebanmr99/lean-agents/issues/812), [#813](https://github.com/estebanmr99/lean-agents/issues/813), [#814](https://github.com/estebanmr99/lean-agents/issues/814), [#815](https://github.com/estebanmr99/lean-agents/issues/815), [#816](https://github.com/estebanmr99/lean-agents/issues/816), [#817](https://github.com/estebanmr99/lean-agents/issues/817). Released 2026-12-09 (PR #834).

## Done in 2.7.0: CLI + skill first, fixes

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/18): [#494](https://github.com/estebanmr99/lean-agents/issues/494), [#734](https://github.com/estebanmr99/lean-agents/issues/734), [#777](https://github.com/estebanmr99/lean-agents/issues/777), [#811](https://github.com/estebanmr99/lean-agents/issues/811), [#821](https://github.com/estebanmr99/lean-agents/issues/821), [#828](https://github.com/estebanmr99/lean-agents/issues/828), [#832](https://github.com/estebanmr99/lean-agents/issues/832), [#836](https://github.com/estebanmr99/lean-agents/issues/836), [#837](https://github.com/estebanmr99/lean-agents/issues/837), [#839](https://github.com/estebanmr99/lean-agents/issues/839), [#840](https://github.com/estebanmr99/lean-agents/issues/840), [#842](https://github.com/estebanmr99/lean-agents/issues/842), [#843](https://github.com/estebanmr99/lean-agents/issues/843), [#860](https://github.com/estebanmr99/lean-agents/issues/860). Moved to 2.8.0: [#785](https://github.com/estebanmr99/lean-agents/issues/785), [#830](https://github.com/estebanmr99/lean-agents/issues/830), [#846](https://github.com/estebanmr99/lean-agents/issues/846).

## Done in 2.8.0: hermetic tests, harness pins, fixes

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/19): [#846](https://github.com/estebanmr99/lean-agents/issues/846), [#851](https://github.com/estebanmr99/lean-agents/issues/851), [#868](https://github.com/estebanmr99/lean-agents/issues/868), [#869](https://github.com/estebanmr99/lean-agents/issues/869), [#870](https://github.com/estebanmr99/lean-agents/issues/870), [#871](https://github.com/estebanmr99/lean-agents/issues/871), [#872](https://github.com/estebanmr99/lean-agents/issues/872), [#873](https://github.com/estebanmr99/lean-agents/issues/873), [#877](https://github.com/estebanmr99/lean-agents/issues/877), [#878](https://github.com/estebanmr99/lean-agents/issues/878), [#879](https://github.com/estebanmr99/lean-agents/issues/879).

## 2.9.0

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/20): [#848](https://github.com/estebanmr99/lean-agents/issues/848), [#863](https://github.com/estebanmr99/lean-agents/issues/863), [#865](https://github.com/estebanmr99/lean-agents/issues/865), [#874](https://github.com/estebanmr99/lean-agents/issues/874), [#876](https://github.com/estebanmr99/lean-agents/issues/876), [#891](https://github.com/estebanmr99/lean-agents/issues/891), [#893](https://github.com/estebanmr99/lean-agents/issues/893).

## Research (no release date)

[Milestone](https://github.com/estebanmr99/lean-agents/milestone/5): [#494](https://github.com/estebanmr99/lean-agents/issues/494), [#422](https://github.com/estebanmr99/lean-agents/issues/422), [#420](https://github.com/estebanmr99/lean-agents/issues/420), [#190](https://github.com/estebanmr99/lean-agents/issues/190).

## After 2.1.0: development paused

- **Allowed:** regression fixes found in CI or real use, pin bumps, VERIFY resolutions.
- **Not allowed:** new agents or tools, architecture changes, Oh My OpenAgent, Graphify.
- New ideas become backlog issues, not sessions.

## After 1.0.0

- [#103](https://github.com/estebanmr99/lean-agents/issues/103): harness benchmark and personal vs enterprise recommendation (needs an inference budget).
- Close the **VERIFY** items in `docs/compatibility.md` that need a logged-in app (Antigravity rule and skill loading, Copilot `model` format, VS Code reading Copilot CLI hooks).
- Open issues and why they do not gate 1.0: `audit-1.0.0.md`.

## Promotion

Order matters: fix what a new visitor would hit first, then show it, then post.

1. **Windows behind a proxy:** works end to end (done in 0.6.0). Most first-time users will try exactly that path.
2. **After session 9:** the README shows each use case in a GIF, so a visitor sees it working in 10 seconds.
3. **Directories and lists (low effort, lasting):** open PRs to curated lists for Claude Code, OpenCode and MCP; keep the GitHub topics current.
4. **One write-up from real experience:** "Setting up coding agents on a corporate Windows PC behind a proxy". Issues #22, #25 and #28 are the material. Post it on dev.to or a blog and link the repo.
5. **Measure:** check stars and `gh api repos/estebanmr99/lean-agents/traffic/views` a week after each step, and keep what worked.
