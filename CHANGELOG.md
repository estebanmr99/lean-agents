# Changelog

All notable changes are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]

## [2.9.0] - 2026-12-28

### Added
- `--antigravity-app` (opt-in, with Antigravity) installs the Antigravity App when missing: `brew install --cask antigravity` on macOS (pinned `antigravity-app-cask` 2.43.1, reported, not forced), `winget install --id Google.Antigravity -e --scope user` on Windows, a download link on Linux; `install.ps1 -AntigravityApp` passes it (#898)
- A managed machine (admin-owned `admin_settings.json` present) or an App already installed is never installed over: the run says so and `--doctor` shows the App as ok; the file is checked for existence only (#898)
- `--update` run while Claude Code, Antigravity or Cursor is open (for example from the `lean-update` skill inside one of them) applies everything else and keeps that agent's steps pending; `--update --finish` runs them once it is closed, and `--doctor` names what to close. An OpenCode open in another window now defers its steps the same way instead of refusing the whole run; Claude Code, Antigravity and Cursor steps wait only on Windows, where a running program's files are locked (#915)
- After an `--update` leaves steps for an open agent, a background check runs `--update --finish` once those agents are closed (it gives up after 24 h; `--doctor` shows how it went; `--no-finisher` skips it). It only ever runs `--update --finish`; `--uninstall` stops it, a reused pid is not taken for it, and a finish that changes nothing is retried only when an agent opens or closes or after a growing backoff from 10 min (#916)

### Changed
- Trim `lean-team`, `lean-update`, `setup-doctor`, and `clean-slate` skill descriptions to 200 characters or fewer, add `metadata` (`author` and `tags`), tighten `lean-update` and `setup-doctor` trigger wording, and add failure/recovery guidance to `clean-slate` (#874)
- `--tools playwright` installs the pinned Playwright CLI and `playwright-cli` skill for VS Code Copilot and Cursor too, and writes no Playwright MCP server for them (#876)
- CI: a docs-only pull request to `main` skips the real-macOS and real-Windows jobs; any change outside `docs/`, `changes/` and the top-level `*.md` files (so code, tests, `package.json` and the release PR) and the `ci:full` label still run them (#894)
- BREAKING: the Antigravity IDE is no longer offered. `--antigravity-ide` is accepted but installs nothing and points to `--antigravity-app`; the `agy` CLI is unchanged (#898)
- `--update` offers to uninstall an Antigravity IDE that lean-agents installed earlier (its `state.json` record), only on your yes; `--yes` only prints the command, and an IDE you installed is never touched. `--doctor` shows a present IDE only as a note (#898)
- Serena runs from one pinned `uv tool install` (`~/.local/bin/serena`) instead of `uvx` in every session, and starts with no project: its language servers start when the agent calls `activate_project`, which the rules now ask for once per session. Measured on Windows with a temp HOME, one session went from ~333 MB to 89 MB private memory. `--update` moves the uvx entries lean wrote (2.7 and 2.8) in Claude Code, OpenCode 2, Antigravity, VS Code and Cursor and keeps one you changed; `--uninstall` runs `uv tool uninstall serena-agent` only for a copy lean installed; a team repository (`--project`) keeps the uvx launch (#919)
- `--doctor` reads `serena --version` against the pin instead of the uvx version, and notes how many Serena servers run and their memory (#919)
- Playwright is the Playwright CLI + `playwright-cli` skill only: the `playwright-mcp` tool, its `@playwright/mcp` pin and every Playwright MCP server entry are gone, `--project` repo files included; `--tools playwright-mcp` stops and points to `--tools playwright` (#923)
- `--update` undoes a saved `playwright-mcp` without asking and removes the `playwright` and `playwright-extension` MCP entries earlier releases wrote, while they still hold lean's value; an entry you changed stays and is reported, and Claude Code's server is removed only while `claude mcp get` shows lean's launch (#923)
- `playwright-extension` installs the Playwright CLI + skill (`playwright-cli attach --extension=chrome`) for OpenCode 2 too; VS Code Copilot and Cursor get no extension tool, and the plan prints a note (#923)
- `--project` repo files set up by 2.8 keep their `playwright` / `playwright-extension` MCP servers: lean no longer writes or migrates Playwright entries in repo files; `--project <repo> --uninstall` still removes the ones lean recorded, or remove them by hand (#923)

### Docs
- README (EN, ES) and `docs/compatibility.md`: the App's install ids, managed-machine file paths, and the shared `~/.gemini/config` folders the App and `agy` read, skills included (#898)

### Fixed
- The demo GIF render can leave the short macOS arm64 runner pool: the `DEMO_GIFS_RUNNER` repository variable picks its runner (default `macos-latest`), and a newer push replaces an older render (#769)
- Windows: a batch file that reads its own arguments (`%1`, `%~1`), such as Orca's `orca.cmd`, gets its arguments escaped once; npm cmd-shims keep the double escaping (#848)
- `npm prefix -g` is asked only when lean installs the Playwright CLI, not for a copy already on PATH (#863)
- `--uninstall` removes the `playwright-cli` skill one agent at a time (`-a`), never with one agent-less removal that also reached a copy of yours in another agent's skill folder (#863, #876)
- A failed `playwright-cli` skill removal in `--remove-tools` keeps the per-agent record it saved, so the next try removes only that agent's copy (#863)
- `--update` reinstalls the Playwright CLI and its skill when their pin moves on an install that has only `playwright-extension` (Claude Code, Antigravity) (#865)
- `--remove-agents` no longer runs a `playwright-cli` skill removal that would delete the `~/.agents/skills` copy another agent still uses (#876)
- `--uninstall`, `--remove-tools playwright` and `--remove-agents` no longer delete your own `playwright-cli` skill in `~/.copilot/skills`, `~/.cursor/skills` or `~/.config/opencode/skills`: the Skills CLI removal for VS Code, Cursor or OpenCode also clears that folder, so lean skips it and says so, leaving its own `~/.agents/skills` copy too (#876)
- `--uninstall` and `--remove-tools playwright` no longer run an agent-less `playwright-cli` skill removal, which also deleted a copy of yours in any agent's skill folder (such as `~/.codex/skills`); every undo names its agent, Claude Code's and Antigravity's first so the shared copy still goes. OpenCode's skills folder is found under `XDG_CONFIG_HOME` when it is set (#876)
- A value option followed by another flag, or by nothing, stops with a usage error: `--home --uninstall` no longer writes into a folder named `--uninstall` (#891)
- 2.8.0 review follow-ups: the quiet-output tests pass a caller's env through `hermeticEnv`, the #877 ownership test pins the per-user record, `--update --json` keeps the Serena "kept" line off stdout (now tested), and the Windows hermetic CI step falls back to a Windows-form `COMSPEC` (#893)
- Tests remove every temp folder they make when their file finishes, also when a file runs alone with `node --test`; a test checks that each test file loads the cleanup helper (#895)
- OpenCode 2: the Serena MCP entry sets `"protocol": "legacy"`, so Serena v2.1.0 stays connected after a reconnect; `--update` moves an unchanged entry, and `--doctor` reports the reconnect error from OpenCode's log while an entry has no `protocol` (#896)
- A `claude mcp add` that Claude Code refuses as "not allowed by enterprise policy" is recorded as blocked by your organization's policy, not as a failed step: the run does not fail on it, the later Claude MCP adds of that run are skipped, and `--doctor` says to ask your admin instead of running `--update`. lean-agents never works around the policy (#897)
- The explore agent no longer tells the model to use symbol tools it is not given; it searches with grep and glob first (#899)
- `/caveman ultra` and `/caveman wenyan` work after an install: Caveman now also installs (and undoes) the `ultracave` and `megacave` skills they load (#900)
- The `lean-team` skill resolves the Orca executable the way the `orca-cli` skill does (`ORCA_CLI_COMMAND`, `orca-dev`, `orca-ide` on Linux) before its first Orca command, instead of running bare `orca`, which on Linux can start the GNOME screen reader (#901)

## [2.8.0] - 2026-12-15

### Added
- Shared `tests/helpers/hermetic.mjs` builds a temp PATH, HOME, nvm and npm for every test that runs the engine for real (#868)

### Changed
- CI runs the Windows test job under a hermetic environment (throwaway `USERPROFILE`, only the variables Windows needs), with a fake `.cmd` probe before the suite (#851)
- Every test that references `scripts/lean.mjs` takes its child env from `hermeticEnv` (no per-spawn `--no-exec` exemption), and a static test fails when one builds an env from `process.env` or puts the host Node folder on PATH (#868)
- The hermetic CI run makes `HOME` and the Node/npm prefix read-only, so a test that writes there fails with `EACCES` (#868)
- Harness pins bumped to upstream releases checked on 2026-12-15: `claude-code` 2.1.345 (npm `stable`), `opencode-v2` 2.5.1, `antigravity-cli-win` 1.5.30 and `antigravity-cask` 1.5.31 (with sha256 per arch) (#877)
- `--doctor` names an organization's Claude Code system package in PATH as the user's, with why lean keeps managing `~/.claude`; text and `--json` (#877)
- A lean-owned harness newer than its pin reads `<version>, newer than the pin (<pin>): updated itself`, status `ok`, in `--doctor` (#877)
- Refreshed every non-harness pin in `core/pins.json` to its current upstream (skills 1.11.0, Playwright MCP 0.0.87, Context Mode 2.2.20, codeburn 0.9.29, ponytail 5.4.0, Orca 1.4.310, Warp app 0.2026.12.09.08.19.stable_01, Bun 1.4.5, uv 0.13.15, gh 2.107.0, refreshed installer commits) (#879)
- Pins re-checked and left at the latest stable now carry a `why` line and a fresh `verified` date; a test fails when a refreshed pin has neither (#879)

### Fixed
- `--uninstall` keeps an MCP entry (or any key lean wrote) that you replaced after install, and lists it as "kept your value for <key> in <file>"; entries lean wrote unchanged are still removed (#846)
- `scripts/pr-green.mjs` ignores a cancelled job that never got a runner (steps=0) when a newer run of the same workflow on the PR head passed all of its checks (#869)
- A plain re-run with `--yes` keeps your saved network (off/on), ponytail mode, i-have-adhd choice and OpenCode profile instead of resetting them to defaults; a command-line flag still wins (#870)
- `--network off` no longer drops a requested `copilot-usage`: it stays in the plan and in `state.json`, and one note says it calls api.github.com with your `gh` login (#871)
- Path flags expand a leading `~`: `--custom-file ~/.config/lean-agents/custom.json`, `--project ~/repo` and `--home ~` work in PowerShell, which passes `~` literally (#872)
- Serena starts with `--enable-web-dashboard false`, so no session opens a dashboard, app window or tray icon (on Windows the default is one tray icon per Serena process); `--update` moves a lean-written entry to the new launch and keeps one you changed (#873)
- A lean record keeps its ownership when the same path switches `managed` to `native` (the organization's installer drops the local `managed-settings.json`) or back, case-insensitive on Windows (#878)

## [2.7.0] - 2026-12-11

### Added
- The `clean-slate` skill: a guided reset that inventories what lean-agents owns and what you own, asks for a yes per group, backs up the config files, removes lean's items with `--uninstall` and shows the diff; it never touches sessions, logins or project files. Ships with `setup-doctor` for every agent; there is no `--clean-slate` flag (#734)
- `--doctor --json` now marks every row `lean` or `yours` and adds `owned` (the state.json files, JSON edits and commands with their undo), so a skill can plan a removal from one document (#734)

### Changed
- `playwright` is now the pinned Playwright CLI (`@playwright/cli` 0.1.26) plus its `playwright-cli` skill for Claude Code, OpenCode 2 and Antigravity, instead of the MCP server (#777)
- `playwright-mcp` is the opt-in Playwright MCP server, for VS Code chat and Cursor; the entry is unchanged (#777)
- `--update` removes a Playwright MCP entry lean wrote in 2.6.0 and its state record, and keeps (and reports) one the user changed (#777)
- `--uninstall` and `--remove-tools playwright` remove the skill of each agent and uninstall the CLI only when lean installed it (#777)
- `--doctor` reads `playwright-cli --version` against the pin and checks each terminal agent's skill file (#777)
- `--update` keeps a Claude Code `playwright` server you changed (no `claude mcp remove` runs for it), and a dry run asks Claude Code nothing (#777)
- With both `playwright` and `playwright-mcp` installed, `--remove-tools playwright` leaves the MCP entries and `--remove-tools playwright-mcp` leaves the CLI and skills (#777)
- `--doctor --tools playwright-mcp` checks the `playwright` server in OpenCode 2's resolved config (#777)
- `scripts/verify-pins.mjs` checks the `v0.1.26` tag of the Playwright CLI pin (`tag` in `core/pins.json`) (#777)
- CI runs `npm test` hermetically on Linux and macOS: `env -i` with PATH, a fresh temp HOME, NVM_DIR and `CI=true` on Node 22, and the `pwsh` directory on PATH when the runner has it, so CI-required PowerShell tests skip no more than in a normal run (#811)
- `rtk` and `context-mode` are lean-owned: `rtk` installs from its pinned Homebrew formula (macOS, Linux) or the pinned `rtk-ai.rtk` winget package (Windows), `--uninstall` and `--remove-tools` remove only the copy lean-agents installed itself, an `rtk` already on `PATH` stays, and `--update` reinstalls a lean-installed `rtk` that fell behind the pin (#839)
- `playwright-extension` for Claude Code and Antigravity installs the pinned Playwright CLI + skill and attaches with `playwright-cli attach --extension=chrome` instead of skipping Claude Code; `--doctor`, `--remove-tools` and `--uninstall` treat it as its own tool (#843)

### Docs
- README (EN and ES) gains a short clean slate section pointing at `skills/clean-slate` (#734)
- Safety section: `gh`, `git`, `uv`, `bun` and the tool Node are installed if missing, never removed, version not enforced (#839)

### Fixed
- The setup-doctor tests pass in a hermetic Node 22 run (`env -i` with PATH, HOME and NVM_DIR only): a real-run sandbox stubs `rtk`, `agy` and `gh`, so a host without them no longer fails three tests (#811)
- `tests/retry-ps.test.mjs`: the PowerShell timeout is 90 s for a single start and scales with the number of pwsh starts a parallel case makes (240 s for four), so the parallel case no longer times out on a loaded machine (#821)
- `--doctor` names the leftover open-gsd-core files `open-gsd-core` (the name the tool goes by today) in both its rows, and the OpenCode subagent row reads `OpenCode leftover open-gsd-core agents` (#828)
- No model profile lists the removed OpenCode 1.x or Copilot CLI agents; `github-copilot` lists `vscode-copilot` and says so in its note (#828)
- `install.ps1` says why it downloads Node.js 24 without naming a pruned tool, and `check-stale` no longer allowlists the files cleaned in 2.7.0 (#828)
- `--remove-agents <agent>` undoes the lean-team, lean-update and setup-doctor skills for that agent only (`skills remove -a <agent>`), so the other agents keep their copy (#832)
- `--uninstall` still removes those skills for every agent in one `skills remove <skill> -g -y` per skill, so nothing stays behind in the shared skills folder
- `--remove-tools lean-team` removes the skill for every agent in one `skills remove lean-team -g -y` and drops its records, so `~/.agents/skills/lean-team` no longer stays behind for `--uninstall` to orphan
- `scripts/pr-green.mjs` lists a cancelled job that never got a runner (empty runner name, zero steps) as "cancelled, no runner (steps=0)" with its URL, apart from real failures; the run still exits non-zero (#836)
- A job lookup that is not a job object (`[]`, `{}`, null fields) keeps the plain `not green: <name> (cancel)` wording instead of claiming a missing runner (#836)
- `check-stale` skips a tracked file that was deleted but not staged, instead of failing with ENOENT (#837)
- `--doctor` warns instead of reporting ok when `rtk` or `context-mode` is below its pin: a lean-owned copy names `--update`, any other copy says lean-agents does not own it (#839)
- `--update` never reinstalls, nor undoes, a lean-installed `rtk` or `context-mode` that is still at its pin, and never plans an install over a copy you installed yourself (#839)
- A state.json written by 2.6 or earlier never claims an `rtk` binary, so `--uninstall` leaves it where it is (#839)
- `--remove-tools` removes the tool's MCP entry from every agent config lean wrote (OpenCode 2, Antigravity, VS Code, the Copilot harness file), including state.json written by 2.6.0 (#840)
- `--remove-tools` keeps each other server in those files (a team server such as `jira`, the user's own entry) and says `Removed:` only for a tool whose entries it actually took out; an entry the user replaced is left alone and its tool stays installed (#840)
- `--remove-tools` reverts an edit only while the file still holds the value lean wrote, in every state shape: an entry you replaced is never deleted. When only some of a tool's entries are kept it prints `Kept: <tool> in <file> (changed after lean wrote it)`, keeps the record of the ones it left, and drops the rest, so a second `--remove-tools` after you restore lean's value finishes the job (#840)
- `--remove-tools` prints one `edited <file>` line per shared config it reverted (#840)
- `--remove-tools` no longer wedges when you already deleted a key or config file by hand, when a tool recorded an `arrayRemove` edit (such as `copilot-usage` on a shared `cli.json`), or when `--update` bumped a pin across multiple state entries (only the latest entry in a superseded chain decides, so older values are never written back and untagged non-tool entries are never touched) (#840)
- Windows: `orca` on the PATH is Orca's `orca.cmd`, which only checks its arguments and then runs the `orca.exe` beside it; wording in that batch file broke when lean-agents ran it through `cmd.exe`, so `--update` failed with "The syntax of the command is incorrect." (exit 255). lean-agents now runs that `orca.exe` directly whenever it exists next to the found `orca.cmd` (#842)
- Installed rules name only Context Mode tools the pinned version has (`ctx_batch`, `ctx_index`); EN and ES stay in sync (#860)

## [2.6.0] - 2026-12-09

### Added
- `--custom-file <path>` (or an optional `~/.config/lean-agents/custom.json`, under `$XDG_CONFIG_HOME/lean-agents/` when set) loads team MCP servers — `name`, `command`, `args`, `env` — for every agent; every env value must be a `${VAR}` reference (the shell variable may differ from the key), so a secret stays in your environment and is never written in clear or printed (#730)
- The custom MCP file is validated strictly: malformed JSON, unknown keys, bad `env` names and built-in server names stop the run before anything is written (#730)
- Each custom server is written to every selected agent in that agent's own format: `claude mcp add-json --scope user` (Claude's user servers live in `~/.claude.json`, which lean-agents never edits), OpenCode 2 `mcp.servers` with `{env:VAR}`, Antigravity `mcp_config.json`, VS Code Copilot `mcp.json` with `${env:VAR}` and its harness `mcp-config.json` with `${VAR}`; `--update` refreshes lean-agents' entries, a same-named entry of yours stays, and `--uninstall` removes only lean-agents' entries (#730)
- `--doctor` reports each declared custom server per agent, names only, and says which config file it is missing from (#730)
- `scripts/check-stale.mjs` fails on text about removed features: the retired OpenCode 1.x, Copilot CLI, GSD Core, AutoSkills, `models-refresh`, `opencode-v1`, and planned sessions. A line that says the thing was removed, is legacy or is unsupported passes; CHANGELOG.md, `tests/` and an explicit per-file allowlist are left out. It runs in `npm run check` as `check-stale` (#796)
- `node scripts/lint-workflows.mjs` fails on a job whose `name:` keeps a matrix expression, except the required `test (${{ matrix.os }})` check (#805)
- `node scripts/pr-green.mjs <pr> --wait` polls every 30 s and exits 1 on the first failed, cancelled or timed-out check, printing its name and URL (#812)
- `node scripts/changelog.mjs --check` validates every `changes/*.md` fragment with the fold's own parser and names each bad file (#813)
- `npm run check` runs the changelog check before the tests (#813)
- `custom.json` (or `--custom-file`) takes a `skills` array next to `servers`: `{ "source": "owner/repo#ref", "skill": "<name>" }` installs each skill through the pinned Skills CLI for every selected agent, and `--update`, `--uninstall`, `--remove-agents` and `--doctor` cover them (#816)
- `tests/lean-team-method-817.test.mjs` installs into a temp HOME and asserts those rules in the review agent for all 5 adapters and in the lean-team skill source (#817)

### Changed
- The `real-macos-part` and `real-windows-part` jobs have a static `name:`, so a skipped job's check reads `real-macos-part` instead of the raw `${{ matrix.group }}`; the group still shows in each step's log (#805)
- The `assets.yml` `render` job is named `demo-gifs` (#805)
- Child PRs that touch platform code (`scripts/lib/system.mjs`, `doctor.mjs`, `terminals.mjs`, `adapters/**`, `install.sh`, `install.ps1`, `scripts/*.sh`, `scripts/*.ps1`) run the real macOS and Windows jobs without the `ci:full` label (#814)
- The `review` agent now blocks missing command/exit-code proof, removed or skipped tests and narrowed assertions, and needs a failing scenario per blocker; it reports one `UNVERIFIED:` line for platform behavior the proof does not cover (#817)
- The `lean-team` skill dispatches host subagents by default (Orca only when asked), runs one diff review (security only for auth, secrets, untrusted input, permissions, data loss or install/uninstall), requires a failing repro before fix round 2 and stops after 3 rounds (#817)

### Docs
- SPEC.md (pitch, tool table, privacy table, OpenCode 2 notes), AGENTS.md, manual install, privacy, security review, browser extension, parallel sessions, the `update-models` skill no longer list retired or dropped ones as current (#796)
- New look: theme-safe wordmark banners (`banner-dark.svg`, `banner-light.svg`), sky/indigo accents, flat-square badges, one Mermaid diagram, and both READMEs regrouped, with the reference content (flags, bootstraps, proxy, benchmark, harness tracking, scope, safety) in `<details>` (#807)
- The hero drops the dead `#bootstraps` link; the team-rollout guide, the uninstall GIF and the legacy GSD Core out-of-scope note stay in the new layout (#807)
- Demo GIFs re-rendered in Catppuccin Mocha (#807)
- README.es.md: the proxy bullet matches README.md, and both say lean-agents forwards proxy variables in both letter cases and redacts passwords in output (#807)
- `tests/where-win-814.test.mjs` locks three Windows `where.exe` cases against a stubbed platform: an 8.3 short PATH entry matches the long path, a shim listed before the runnable `.cmd` does not hide it, and a realpath that throws on one spelling still keeps the match; the last one fails when the realpath `try`/`catch` is removed (#814)
- Every ✅ in the README support table names its evidence (`docs/compatibility.md`), enforced by `node scripts/check-claims.mjs` (#815)
- README (EN/ES) says `lean-team` is agent guidance, not enforced gates, and that Orca is optional (#817)

### Fixed
- Pushes to `main`, tags and `workflow_dispatch` always run the real macOS and Windows jobs; the `platform` job reports them as needed on every event but a PR (#814)
- `check-claims.mjs` compares README and README.es.md in both directions, so a row only in README.es.md fails (#815)
- `check-claims.mjs` requires evidence to be a regular file inside `tests/` (`.test.mjs`, `.sh` or `.ps1`), so `tests`, `tests/../README.md` and absolute paths fail (#815)
- The evidence table cites the Windows scripts for Windows rows and drops `ci:real-macos-part` from agents that job does not install (#815)

## [2.5.0] - 2026-12-09

### Added
- The install says which Orca settings to check: agent status hooks, permissions, session-text indexing, prompt cache timer, keep computer awake and tab titles (#728)
- `parallel.mjs start --orca-agent claude|opencode|antigravity` launches that harness through Orca (default `claude`); an empty or unknown value stops before anything is created, and a prompt missing from the worker terminal after three reads only warns (#756)
- `node scripts/release-check.mjs <version>` (`npm run release-check -- <version>`) is the offline release gate: folded `CHANGELOG.md`, empty `changes/`, `<version>` in `package.json` and both `package-lock.json` fields, `v<version>` in every tag pin, and the tag on `origin/main` when it exists; no network, no gh (#758)
- `--outbound off` denies each harness's web tools: Claude Code `permissions.deny` and `disallowedTools` on `debug`, OpenCode 2 `permissions` rules, Antigravity CLI `permissions.deny` (`read_url`, `execute_url`; `search_web` has no documented deny and stays open), and a web-free `debug` agent for VS Code Copilot; Cursor documents no web deny and is a **VERIFY** row (#765)
- The `setup-doctor` skill is rewritten for v2 (runs `npx -y lean-agents@<version> --doctor --json`, explains the `ok`/`error`/`missing`/`changed`/`note`/`skipped` rows and proposes the exact script flag) and installed by default for every selected agent at the release tag, undone by `--uninstall`, like `lean-update` (#781)
- VS Code's Copilot harness gets the same MCP servers as the Local one: `~/.copilot/mcp-config.json` (or `$COPILOT_HOME`) and `.mcp.json` under `--project`, `mcpServers` with `${VAR}`; `--doctor` reads both files and `--uninstall` removes only lean's entries (#782)

### Changed
- The Orca plan is read from the last JSON object Orca prints, so progress lines and a pretty-printed plan both record every copy; a folder Orca wrote is removed only while it is unchanged and inside your home (#728)
- Orca installs its three skills (`orca-cli`, `orchestration`, `orca-computer-use`) with `orca skills install`, so Orca's own "Update skills" keeps them current; `--uninstall` takes back only the copies Orca wrote and nobody changed (#728)
- `--force` moves a copy an earlier Skills CLI install left in `~/.agents/skills` under `~/.agents/.orca-skill-backups` and replaces it; without it, that copy is left alone (#728)
- The skills step needs an `orca` CLI with `orca skills install`; its flags were checked on Orca CLI 1.4.269, and the minimum version is not verified. Orca now gets `--home` as its home folder, a missing `orca` no longer fails the install, and `--uninstall` says where a replaced copy was backed up (#728)
- Group A pins to the 2026-12-08 releases: Claude Code 2.1.332, OpenCode 2.4.6 (all four release zips rehashed), Context Mode 2.2.11 and its Claude plugin `v2.2.11`, rtk v1.3.0 (`min` stays v1.2.0, CI downloads refetched), Antigravity CLI 1.5.26 on Windows and cask 1.5.25 on macOS; codeburn 0.9.28 is already latest. Node floor stays 22.20 (24.15 for Context Mode, unchanged upstream) (#754)
- B1 moves the app and MCP pins to the 2026-12-08 releases: Orca 1.4.299 (SHA256 from the release asset digests), Warp 0.2026.12.02.08.21.stable_02 on Windows (SHA256 of the installer the pinned URL served; macOS follows the Homebrew cask), Antigravity CLI cask 1.5.26 (matches the Windows pin), Playwright MCP 0.0.86 (`engines.node >=20`). The Warp URL serves a different installer per `version=` and each matches its pinned SHA256 (checked 2026-12-08). Antigravity IDE has no pin: lean-agents never installs editors (#754)
- B2 moves the plugin, skill and marketplace pins to the 2026-12-08 releases: Skills CLI 1.10.1, DCP 3.2.2, Caveman v5.1.0, i-have-adhd v0.5.0, Orca skill v1.4.299 (still through the Skills CLI), EGM v0.2.0; Ponytail, Warp OpenCode, Context Mode plugin and the Warp Claude plugin (`#main`) are already latest (#754)
- The CI `test` job has an explicit 15-minute timeout (#769)
- `scripts/release.mjs` refuses a release whose `setup-doctor` pin is not `v<version>`, like `lean-update` (#781)
- Two-tier CI: pull requests run the `real-macos` and `real-windows` jobs only when they target `main` or carry the `ci:full` label; pushes to `main` and `workflow_dispatch` runs always do (#792)
- `lint` and `release-build` run on `ubuntu-latest`, and `pull_request` also runs on `labeled` events (#792)

### Docs
- The direct-write guard test now also counts `fs.openSync` opened for writing (#759)
- `tests/real-bootstrap.sh` and `.ps1` are deleted: the install.sh no-Node path and the install.ps1 dry-run are no longer claimed as CI coverage and stay **VERIFY** (#757)
- `docs/branch-protection.md` reads the repo slug from the checkout instead of hardcoding it (#759)
- Proven **VERIFY** marks narrowed (unproven clauses keep **VERIFY**); frozen historical sections labelled; dead file pointers fixed in `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/ROADMAP.md`, `docs/SPEC.md`, `docs/branch-protection.md` and `docs/compatibility.md`; `skills/README.md` lists every shipped skill (#759)
- The `--project` help line, the `--remove-tools` section of the lean-update skill, the DCP/Codeburn/Ponytail/i-have-adhd pin notes and the `core/tiers.json` comment now match the code (#759)
- The `install.sh` header describes when `NODE_EXTRA_CA_CERTS` reaches curl; a dry run from a temp copy on Windows prints the folder the engine runs from, and release notes say so when a shallow clone has no tags to list tool versions from (#759)
- `docs/compatibility.md` records the web-deny source per harness, plus **VERIFY** rows for Cursor, Antigravity's main session and OpenCode `codesearch` (#765)
- Turning outbound back on keeps the web-deny rules until `--uninstall`, by design, the same as `share: disabled` (#765)
- `docs/ci-cancel-769.md` records why two macOS jobs were cancelled while queued in December 2026 (#769)
- `docs/compatibility.md`: Copilot harness MCP files, their upstream pages (2026-12-08) and what stays VERIFY (#782)
- Removed the top-level `agents/` folder: a placeholder from the first session that listed adapters as "Planned", including OpenCode 1.x and Copilot CLI (removed in 2.0.0). The real adapters live in `scripts/lib/adapters/` (#796)

### Fixed
- OpenCode 2 on Windows: a hand-added backslash `instructions` entry that duplicates the rules path is no longer written back by `--uninstall` after `--update` deduped it (#755)
- Owned `file` actions (`~/.claude/.i-have-adhd-always`, agent and rules files) are created owner-only (`0o600`) instead of the default umask (#759)
- `--remove-tools` keeps a retired tool's `statusLine` edit when you changed it after install (#759)
- `--uninstall` says "left (backup missing)" instead of "left (you edited it)" for an untouched owned file whose backup was deleted (#759)
- The Claude Code worker no longer starts in plan mode: it gets `--permission-mode acceptEdits`, so it can edit and commit without full bypass (#759)
- Workflow lint checks every runnable file on a line, piped or backgrounded (`yes | bash x.sh`, `bash a.sh & ./x.sh`) (#759)
- Workflow lint ends a `setup-node` `with:` block at a sibling `env:` (#759)
- Workflow lint counts scripts under `tests/` as users of a `tests/ci-downloads.json` entry (#759)
- A failed undo during `--update --node` (removing the copy under the old Node) prints its argv and the command's own output with the home path and user name masked, in the terminal, `--verbose` and `--json`, and says `could not remove the old …`; the `--dry-run` plan and its `$` lines are masked the same way, and the closing `Backups:` line is masked while the machine-readable `--json` plan masks home paths only, so a consumer can still run its argv (#759)
- `scripts/check.mjs` fails when every check was skipped (nothing ran is not green), treats Node as always present since its steps run through `process.execPath` (`availableTools`), and its success line names how many checks were skipped (#759)
- `--doctor`'s project Node check now stops at home even when the cwd reaches it through a symlink or realpath (macOS `/var` -> `/private/var`); a `package.json` in home itself, or above it, is not used (#759)
- Windows Bun undo removes the copy in the `--home` directory, never the real home's `~/.bun` (#759)
- A `~` plugin entry is resolved with the engine's home, not `process.env.HOME` (#759)
- `--doctor` no longer reports two `serena` MCP servers pinned to different commits as duplicates; only a version or dist-tag suffix is ignored, a git ref is kept (#759)
- The `lean-team` roster (`team.json`) is written beside `state.json` under `.config/lean-agents` even when `XDG_CONFIG_HOME` points elsewhere, so `--uninstall` removes the same file the installer wrote (#759)
- Windows: the VS Code and ponytail `%APPDATA%` logic now shares one helper that reads the real home captured at import, so `--home` never reaches the real `%APPDATA%` (#759)
- OpenCode: `--doctor` no longer reports a path that does not exist for a stale copilot-usage meter whose target file was deleted (#759)
- The Orca update tests no longer skip on Windows: they run the same POSIX script through `bash` (Git Bash there) (#759)
- The OpenCode undo test stops rewriting `os.homedir()`, which the spawned undo script never saw (#759)
- Tests read the tool Node version from `core/pins.json` instead of copying `24.22.2` into every file (#759)
- `skills-frontmatter` accepts an `## Examples` heading in a CRLF checkout, and `outbound-off-agents` removes its temp homes (#759)
- `real-interactive.py` reads the Context Mode Node floor from the pins instead of a hard-coded copy (#759)
- `fsops-only` counts `openSync` calls that write, so a direct write cannot slip past the fsops rule (#760)
- `--doctor` reports a repo MCP file (`--project`'s `.mcp.json`, VS Code's `.vscode/mcp.json`) running Context Mode on an older Node as a note, not an error: each teammate's own Node runs it. Home-level entries stay errors (#782)
- The Antigravity RTK step is now described as a rules file, matching what `rtk init -g --agent antigravity` writes (#784)

## [2.4.0] - 2026-12-08

### Added
- `tests/docs-752.test.mjs` fails when a README flag is missing from `--help`, when the README EN/ES support tables stop matching, or when a docs pin or anchor goes stale (#752)
- `npm run check` runs the local gate in order and skips shellcheck or the privacy check with a note when the tool is missing (#753)
- `node scripts/pr-green.mjs <pr>` exits 0 only when every CI check of a pull request passes (#753)

### Changed
- Every shipped `SKILL.md` now opens its `description` with what it does and a `Use when ...` line with trigger words, and ends with short `## Examples`; `lean-team` and `lean-update` descriptions are tightened (#749)
- `core/pins.json` notes narrow "not yet green in CI" to what is still unproven for the jobs `ci.yml` runs (#752)

### Docs
- The `coordinate` skill is removed from the repository: its playbook was deleted in 2.0.0 and it never was an engine file action, so the engine is unchanged; a copy written by a 1.x install stays until the user runs `npx skills remove coordinate` (#749)
- The `parallel-sessions` status words and the `lean-update` exit-code and `opencode service stop` wording match what the helper and the engine print; `update-models` uses the real `opencode models` command (#749)
- `skills/README.md` lists the shipped skills and marks `release-train` as dev-only; the `coordinate` skill row is gone from `skills/README.md` (#749)
- Removed the dead Windows bootstrap test script: the Windows bootstrap is now documented as a manual check, not run in CI (#750)
- Docs audit: the team rollout anchors and pinned version and the `lean-update` tag now match the code; `docs/compatibility.md` labels the removed-feature sections as dated historical records and keeps every VERIFY mark on claims no test or CI job proves (`grep -o '\*\*VERIFY\*\*' docs/compatibility.md | wc -l` gives 210 on `origin/main` and 210 on this branch); the READMEs are unchanged (#752)

### Fixed
- CI hardening (#748): every `actions/setup-node` step disables the package-manager cache (zizmor `cache-poisoning`), the Windows RTK zip is checked against its SHA256 and must contain `rtk.exe` (its `tests/ci-downloads.json` version must match `core/pins.json`), `scripts/lint-workflows.mjs` also fails on a download run in the same `run:` block and on `setup-node` without `package-manager-cache: false`, `tests/ci-downloads.json` keeps only the entries CI uses and its rtk entries match their `core/pins.json` pins, and `docs/branch-protection.md` lists the live required checks with a test that keeps them in sync with the jobs (#748)
- `state.json` is now replaced atomically, so a crash or full disk mid-write no longer truncates the undo record (#748)
- a JSON or JSONC settings file that does not parse is skipped and reported instead of being rewritten as `{}` (#748)
- A new test checks every `SKILL.md`: `name` equals its folder, `description` has `Use when` and at most 1024 characters, and the body has an `## Examples` heading (#749)
- The Antigravity and restored-engine tests no longer depend on what the host has installed or running, so they run on every machine instead of skipping (#750)

### Security
- With outbound off, lean-agents grants no web tool to the subagents it writes: Antigravity `research` drops `search_web` and `read_url_content`, and every OpenCode 2 subagent denies `webfetch` and `websearch`. Agents without a tool list keep their harness defaults; the full denial is tracked in https://github.com/estebanmr99/lean-agents/issues/765 (#748)

## [2.3.0] - 2026-12-08

### Added
- `--doctor` now lists separate network trust rows for each CLI (`claude`, `opencode-v2`, `antigravity`, `cursor`) and each known IDE extension service (Antigravity extension PEM setting, Antigravity background server system trust, and VS Code Copilot extension), reporting only set/not set/file exists, redacted failure classes for failed probes, and a reminder that model listing is not an inference check (#565)
- `--remove-agents a,b` undoes the files and commands only those agents use, and drops their records; a run with fewer `--agents` points to it (#719)
- `--doctor --no-mcp` runs no `mcp list`, `opencode debug config` or `npx codeburn`; those rows say skipped (#725)
- `--dry-run --json` lists each JSON file's key edits (`key`, `mode`, `old`, `new`), with home paths shortened and secrets redacted (#725)
- With the OpenCode profile `none`, the install output and the summary page show the step to set a model on each subagent (#725)
- `--doctor` adds a `note` row with the expected pinned command when a lean MCP server entry in Claude Code, OpenCode, Antigravity, Cursor, or VS Code differs from the pinned launch (#729)
- `--doctor` checks for the EGM plugin on Claude Code (`egm@egm` in `~/.claude/plugins/installed_plugins.json`, `missing` when absent) and Antigravity (`~/.gemini/config/plugins/egm/plugin.json`, `note` when absent) when `egm` is active, showing the install command (#731)

### Changed
- **Breaking:** the OpenCode profiles `anthropic-api`, `openai-api`, `opencode-go` and `vertex-gemini` are removed; only `github-copilot` and `none` remain. A removed name, passed or saved, stops with exit code 1 and changes nothing: run `--update --profile none` and set the models yourself, or `--update --profile github-copilot` (#725)
- The **All on** network preset (`--network on`, `--privacy standard`, and the `--yes` default) now leaves agent self-updaters on (no `DISABLE_AUTOUPDATER=1` in Claude Code, no `update: "disable"` in OpenCode 2), matching `--auto-update on`; when a machine that previously had those keys written by lean-agents switches to **All on** / `--network on` / `--auto-update on` (or runs `--update` under **All on**), lean-agents removes its recorded keys via `retireOwned` while keeping any user-set value untouched (#726)
- The managed rules header now names each agent's personal-rules location and drops the upstream `core/AGENTS.md` note (#726)

### Docs
- Documented each agent's personal-rules location, which external-CLI paths are outside lean-agents' backups (`rtk init`, Skills CLI, `claude plugin`, `claude mcp add` → `~/.claude.json`), `DISABLE_AUTOUPDATER` and the restricted vs. **All on** presets, and that `~/.copilot` is shared with VS Code Copilot while `--uninstall` removes only lean-agents' entries in `README.md`, `README.es.md`, `docs/privacy.md`, and `docs/compatibility.md` (#726)
- Document the manual Playwright Extension setup for Claude Code when Claude in Chrome is blocked by policy (#729)
- Document in `docs/compatibility.md` why EGM is gated to Claude Code and Antigravity (#731)

### Fixed
- `--update` keeps a retired file that you edited or that cannot be read, or a folder in its place, and says so instead of deleting it or failing (#622)
- `--update` no longer takes a retired key out of a symlinked `settings.json`: it reports the file so you can edit it by hand (#622)
- `--remove-tools` matches untagged command descriptions on whole hyphenated tool names so `playwright` never matches `playwright-extension`, rewords the no-record warning (`no per-tool record; any files stay until --uninstall`), and prints `Nothing to remove.` with exit 0 in the warn-only case to match the absent-tool path (the old path-hint/cross-drive `path.relative` fallback and `--dry-run` prompt no longer apply after #663) (#629)
- Guard the Windows `dir()` helper in `tests/engine.test.mjs` against an unset `SystemRoot` and assert the Spanish `Seguridad:` rule keeps `secretos`, `irreversible`, and `revisión de seguridad` (`Pide confirmación` left as is; `scripts/release-gate.sh` no longer applies after removal in #663) (#629)
- VS Code: `mcp.json` is no longer written for stable VS Code on a PC that has only Insiders (#718)
- The Orca "Install CLI & Skills" reminder no longer shows once `orca` is on PATH (#718)
- `--doctor` no longer marks a Warp or Orca app you installed yourself as lean-owned, and no longer calls `vscode` missing when VS Code Insiders was installed after the last run (#718)
- `--update` drops records of files that are gone and that no current agent or tool plans, so `--doctor` no longer reports them as missing (#719)
- `--doctor` shows a deleted file that no configured agent uses, or a deleted stale OpenCode `tui.json`, as a note instead of a missing-file error (#719)
- `--remove-tools` no longer crashes when one of the tool's files was already deleted by hand (#719)
- A tool retired in 2.0 no longer claims "removing its settings" unless it had settings; `--remove-tools` accepts it while its records remain (#719)
- `--update` keeps the record of the 1.2.x OpenCode 1 side-by-side install (`opencode1`), `--doctor` lists its leftovers, and `--uninstall` removes the copied binary and its user PATH entry; its data, state and config folders are kept (#720)
- `--doctor` now lists files left behind by GSD, Oh My OpenAgent and Graphify, one row per tool, and never deletes them; a stale OpenCode `plugins/gsd-core.js` is an error because it stops OpenCode from starting (#721)
- `--doctor` notes when a second copy of an agent binary on PATH is shadowed by the one that runs (#722)
- `--doctor` notes a rules import in `~/.claude/CLAUDE.md` outside the lean-agents block, which loads the rules twice; the file is not edited (#722)
- `--doctor` reports one MCP server registered under two names in the same client file as `changed` (#722)
- `--doctor` matches `claude mcp list` by exact server name, so `playwright-extra` no longer counts as `playwright` (#722)
- Warp's Claude Code plugin now has a pin (`warp-claude-plugin` in `core/pins.json`): upstream has no tags, so the marketplace is added from `main` and `--update` re-runs it when that commit moves, moving an existing unpinned `claude-code-warp` marketplace entry in `~/.claude/settings.json` to the pinned ref before install (#723)
- EGM's manual Antigravity install notice now prints the pinned version from `core/pins.json` (#723)
- `--update` no longer re-runs a Claude plugin, `rtk init` or Skills CLI step that succeeded before when its pin did not move; on a seeded Claude Code + OpenCode 2 setup with all tools the `--no-exec` dry run plans 2 commands instead of 11. The steps run again after a lean-agents upgrade, after a failed run, or with a plain re-run without `--update` (#724)
- The summary page no longer lists a tool the run skipped, counts a rewritten file twice, promises cheap subagents where they inherit the main model, or says auto-update is off when you kept it on (#725)

### Security
- A folder variable with a `..` segment (`XDG_*_HOME`, `COPILOT_HOME`, `NVM_DIR`) is ignored under `--home`, a dangling symlink no longer counts as inside the home or project, and Windows `\\?\UNC\` paths are compared as `\\server\share` (#678)
- `--json` output no longer shows the home folder when Windows reports it with the drive letter in a different case, or as a bare folder at the end of a line (#717)

## [2.2.1] - 2026-12-06

### Fixed
- `--update` now moves a lean-installed nvm-windows npm copy of Claude Code or OpenCode (`C:\nvm4w\nodejs\claude.cmd`) to the native installer; 2.2.0 recorded it as source `unknown` and skipped it (#711)
- `--doctor` no longer shows an "antigravity app — not installed" note next to an installed Antigravity IDE when the separate agent app was never used (#712)
- `--doctor` shows a harness step that failed in an earlier run (for example an agy update after agy updated itself) as a note while that harness works, instead of an error on every run (#713)

## [2.2.0] - 2026-12-05

### Added
- Native Claude Code installer (`claude.ai/install.sh` / `install.ps1`) and SHA256-verified OpenCode 2 release zip installer (`~/.opencode/bin/opencode`) with automatic migration from lean-owned npm copies (#707)
- Persistent `leanNode` in `state.json` and `--node <version>` flag so `nvm use` never causes `--update` to reinstall Node tools on another Node (#707)
- `--doctor` `lean Node` row and warnings for old lean-recorded npm copies on other Nodes (#707)
- The how-to-use summary page is back: after each install or update, `summary.html` in the state folder lists what was set up and the main commands, and opens in your browser on a real terminal (never in CI, `--json` or a dry run); `--uninstall` removes it (#181)

### Fixed
- `--install-harness` now adds the requested agents to the configured agent list so rules, plugins, and IDE prerequisites are planned even when no agents are on `PATH` (#704)
- Skip printing the saved-setup note when `state.json` has an empty `agents` list (#704)
- `--doctor` now shows Warp and Orca as `lean` when installed by lean-agents (#705)
- `--doctor` Antigravity IDE and app rows no longer list `~/.gemini/antigravity-cli` and only show their own config directories (#705)
- `--update` and `--doctor` treat a self-updated Antigravity CLI (`agy`) newer than the pin as `ok` without attempting a downgrade or failing (#705)
- `--doctor` now advises deleting the `_npx` cache folder (`%LOCALAPPDATA%\npm-cache\_npx` on Windows, `~/.npm/_npx` on macOS) instead of `npm cache verify` when `npx` reports `ECOMPROMISED` (#706)
- Child process output from Windows PowerShell 5.1 and OEM CP850 locales now decodes accented characters instead of `U+FFFD` replacement characters (#706)
- `--update` leaves a lean-installed Claude Code or OpenCode that updated itself past the pin as it is, and removes an old npm copy only after the native install succeeded (#707)
- A fresh native Claude Code or OpenCode install is found by the later steps of the same run (Context Mode plugin), and Windows PowerShell 5.1 steps no longer fail with `Get-FileHash` not found when lean runs from PowerShell 7 (#707)

## [2.1.1] - 2026-12-05

### Changed
- The Antigravity IDE app is opt-in: pass `--antigravity-ide` (winget `Google.AntigravityIDE`, brew cask `antigravity-ide`) (#701)

### Fixed
- `--uninstall` no longer leaves lean-agents files behind after a rerun or `--update` rewrote them; a file you did not edit is removed, and one you edited is still left alone (#699)
- Undo commands saved by an install from a package folder that has since moved or been removed (for example an npx cache) now run from the current install, so `--uninstall` no longer fails on them (#699)
- Removing a skill that is already gone counts as done, instead of reporting a failure (#699)
- Uninstalling Bun no longer removes its folder from your Windows user PATH if that folder was already there before lean-agents ran (#699)
- `--update` no longer fails with a false "npx is missing" error when an npx-run tool (such as Caveman or Playwright) gets a newer pin; the update exits 0 (#700)
- A tool that `--update` leaves as it is (lean-agents did not install it) keeps its old pin in state, so `--doctor` shows it as behind instead of up to date (#700)
- `--doctor` checks the installed Context Mode package against its pin and warns when it is older, instead of saying the pins match (#700)
- OpenCode MCP entries that an earlier lean-agents run wrote (such as Playwright) are upgraded to the new pinned version; an entry you changed yourself is kept (#700)
- `--update` names a tool that version 2.0 removed (such as `code-mode`) and takes back its Claude Code setting, but only while the value is still the one lean-agents wrote (#700)
- The rtk update advice follows where rtk is installed: winget or Homebrew only when rtk came from them, otherwise the releases page (#700)
- The default Antigravity install no longer picks the agent platform app (`Google.Antigravity`, cask `antigravity`); the IDE is its own opt-in (#701)
- `--doctor` shows VS Code Insiders as its own row, next to VS Code (#701)
- VS Code's version is read from its install's `package.json`, so Windows no longer starts VS Code with `code --version` (#701)
- `--dry-run --json` runs without `--yes` and never opens menus (#701)
- Console output is ASCII only (`ok` / `FAILED` step marks, `, ` separators), so PowerShell 5.1 no longer shows mojibake (#701)

## [2.1.0] - 2026-12-05

### Added
- docs/benchmark.md: a second rules A/B run reproduces the keep-compressed verdict (#404)
- README shows three demo GIFs (dry run, uninstall, team mode) rendered in CI by vhs (#435)
- Ponytail, i-have-adhd, Codeburn and DCP (OpenCode 2 only) are back as opt-in tools with their 1.4.0 pins; `--ponytail-mode` and `--adhd-always` / `--no-adhd-always` return (#663 follow-up)
- `--install-terminal orca|warp|both` installs the Orca or Warp desktop app again (pinned URL + SHA256, user install, no admin); `--update` updates a managed app and offers to adopt a user-installed one (#663 follow-up)
- `/lean-update` is back: the `lean-update` skill is installed for every agent (pinned to this release's tag) and OpenCode 2 gets a `commands/lean-update.md` command file; `--doctor` shows a `lean-update command` row per agent, and `scripts/release.mjs` refuses a release whose `lean-update` pin is not the version being released (#572, #663 follow-up)
- Real-binary CI checks for the restored Warp/Orca integrations (macOS, Windows) and DCP pruning on OpenCode 2 (#663 follow-up)
- Track detected harness versions, paths, sources, and ownership; opt-in installs manage only binaries recorded as lean-owned
- Add check-first methodology and the pinned Claude EGM plugin; Antigravity EGM remains manual until it can be pinned
- Add the shared `lean-team` skill, reversible role roster, OpenCode command and doctor checks

### Changed
- Ponytail, i-have-adhd and EGM are experimental: `--all-tools` leaves them out and the menu labels them; Orca/Warp app installs are optional, so a failed download keeps the rest of the install and `--update` retries it
- `--doctor` reports harness drift against CI-tested pins; `--update` changes only lean-owned harnesses

### Docs
- Document the EGM, lean-team orchestration flow, roster switching and source credits

### Fixed
- `--doctor` reports a Claude marketplace entry repinned to another `source.ref` as edited since install (#634)
- `--remove-tools dcp,ponytail` now removes their entries from the shared `opencode.jsonc` instead of leaving them until `--uninstall` (#663 follow-up)
- i-have-adhd skill frontmatter changes now use fsops backups and guarded undo, preserving pre-existing settings and user edits
- `--uninstall` runs an undo shared by several agents (a global `skills remove`) once, and a failed optional install keeps its old pin so `--doctor` lists it as behind
- Removing a value from a JSONC array keeps the comments around it
- Tests no longer depend on the machine's nvm-windows, proxy variables or `SystemRoot` spelling, so `npm test` passes on a corporate Windows PC

## [2.0.5] - 2026-11-29

### Fixed
- `--doctor` also checks `~/.claude/skills` and `~/.codex/skills` for Cursor duplicates (#508).
- Printed Windows long paths (`\\?\C:\…`) show the home as `~` (#541)
- `--update` inside OpenCode: `OPENCODE=0` no longer counts as inside, deferred steps are redacted in state.json and listed under `pending` in `--json` output; OpenCode-touching steps are found by an explicit flag (OpenCode agent steps, rtk, context-mode) instead of a text match (#611)

## [2.0.4] - 2026-11-29

### Fixed
- Windows version probes quote .cmd shim arguments the same way as every other command (#507)

## [2.0.3] - 2026-11-29

The v2.0.2 tag failed its release build and was never published; 2.0.3 ships the same changes.

### Added
- `--preset rules-ab` compares compressed vs plain-English rules with per-check compliance and a code-computed verdict (#659)

### Fixed
- `npm test` no longer leaves temp directories behind (#589)
- The release build runs on macOS, matching CI and the macOS/Windows scope (#681)
- Benchmark A/B and per-task summaries count prompt tokens (input + cache read + cache write) instead of uncached input only (#675)

### Security
- Boundary checks canonicalize paths and fail closed on realpath errors (#645)
- Release builds verify npm registry signatures and stop on high or critical vulnerabilities in shipped dependencies (#648)

## [2.0.1] - 2026-11-29

### Security
- Windows no longer resolves `git`, `orca`, `cmd.exe` or System tools from the current folder or an untrusted `ComSpec`/`SystemRoot` (#640)

## [2.0.0] - 2026-11-28

### Added
- Published real measured token-savings benchmark on OpenCode v2.2.7 (`openrouter/deepseek/deepseek-v4.1-flash-1017`, 3 repeats, 100% pass rate): **-71.6% input tokens** on 5,000-line log debugging (`task8`, 32,436 → 9,221), **-35.3% total input tokens** across the 4-task `--quick` suite (54,497 → 35,259), and **+1,356 tokens** measured fixed overhead (`task0`). Raw data and chart committed under `docs/benchmarks/2026-11-28-v2/` (#658, #430, #663)
- `--doctor` now flags Windows bare `npx` Context Mode entries, invalid `--agent` IDs, leftover auto-discovered 1.x plugins on disk (`copilot-usage-tui`, `orca-status-tui-shim.js`; `gsd-core.js` and `i-have-adhd.ts` were listed here but not detected, and `gsd-core.js` detection arrived with #721), 1.x-only `plugins/rtk.ts`, missing `model:` frontmatter on managed subagents, and leftover `gsd-*.md` subagents (#663)

### Changed
- **Breaking — Focused macOS & Windows scope:** Official support and CI now target **macOS and Windows** only (Linux moves to unsupported / community-only). CI trimmed to 5 fast jobs (`lint`, `test` on macOS & Windows, `release-build`, `real-macos`, `real-windows`) (#663)
- **Breaking — OpenCode 2.x only:** Removed OpenCode 1.x support, `tui.json` fallback writes, and 1.x→2.x migration tooling (`--migrate`, `--upgrade-agent`) (#663)
- **Breaking — Pruned adapters, tools, and flags:** Removed GitHub Copilot CLI, `tools/code-mode-proxy/`, GSD Core, DCP, Ponytail, `i-have-adhd`, Codeburn, AutoSkills, `--adopt`, `--everything`, `--preflight`, `--summary`, `--feedback-draft`, `--install-agent`/`--uninstall-agent`, and terminal desktop app installers. Active Tier 1 stack: Claude Code, OpenCode 2.x, Orca, RTK, Context Mode, Serena, `copilot-usage`, cheap subagent routing; Tier 2: Antigravity (CLI & IDE), VS Code Copilot, Cursor, config-only Warp (#663)
- Rewrote `README.md` and `README.es.md` to be concise with an explicit **Out of Scope / Won't Support** section (#660, #661, #663)

### Fixed
- **OpenCode 2.0 on Windows (Context Mode):** Resolve `NVM_SYMLINK` / `node.exe` via `fs.realpathSync.native` to the concrete `vX.Y.Z\node.exe` + global `node_modules\context-mode\cli.mjs` and register `[node.exe, cli.mjs, 'server', '--agent', 'opencode']` instead of bare `npx` `.cmd` shims (#663)
- **OpenCode 2.0 on Windows (`copilot-usage`):** Resolve `gh` in `PATH` order so `gh.exe` runs directly via `execFile` (no `cmd.exe` overhead) while `.cmd`/`.bat` shims earlier on `PATH` still execute cleanly; added null guards for OpenCode 2 `context.theme` and `context.ui` (#663)
- **OpenCode 2.0 on Windows (instructions & legacy matching):** Deduplicate Windows backslash/case variants in `instructions` and match legacy Context Mode command shapes case/slash-insensitively on Windows (#663)

## [1.4.0] - 2026-11-28

### Added
- `/lean-update` works as a slash command in OpenCode 1.x and 2.x: lean-agents writes `~/.config/opencode/commands/lean-update.md` (owned file, undone by `--uninstall`, a user file with that name is kept); `--doctor` shows one `lean-update command` row per agent. OpenCode only for now; the other agents are the rest of #572 (#572)
- `--remove-tools a,b` removes single tools (for example `gsd`) without a full uninstall: plan, confirm, their recorded undo commands and file edits, and they leave the saved tools so `--update` does not bring them back (#573)
- `--update` inside an OpenCode session applies the steps that do not touch OpenCode and defers the others (and any file under the OpenCode config folder) until you close OpenCode and run `lean-agents --update` in a terminal; `--doctor` shows a `pending` row (#575)

### Changed
- Spanish rules (`core/AGENTS.es.md`) are a rule-for-rule translation of the trimmed English rules, so Spanish installs load the same short rule set (#539)
- Tests build expected home paths with `tildePath(...)`, and `npm test` fails on a literal `~/` inside an assertion (#544)
- The Windows fresh-machine nightly prints the masked install step log on failure (#557)
- `npm test` replays the redacted 1.3.0 e2e-update artifacts and every question the lean-update skill prescribes, so an evaluator or skill-wording change is caught before a CI dispatch (#586)

### Fixed
- Marketplace plugin tags are checked against the sha recorded in `core/pins.json`, so a moved tag cannot install different code (#523)
- `--adopt` cleanup line is printed only for a global whose folder name matches its package.json name, quotes `--prefix` for the platform's shell, and the printed list strips bidi and zero-width characters (#525)
- `--doctor` shows a user edit inside an ignored marketplace entry; `--update` no longer folds a kept `keepIfChanged` value into the new user hash (#526)
- A local-server test runs the PowerShell download retry on pwsh 7 and Windows PowerShell 5.1: a 503 then a 200 makes two requests, a 404 makes one (#540)
- `scripts/release-gate.sh` validates `<version>` and reads repo files from the checkout root, so a subfolder run finds the audit and a bad version exits 2 (#542)
- The gh opt-in test pins its PATH, so it no longer depends on the machine's gh (#549)
- `--doctor` tells an absent agent CLI, a launcher-only stub (exit 127 or no version) and a runnable CLI apart, and names the `--install-agent` fix (#564). Only agent CLIs get this check; other tools that print no version keep their `ok unknown` row.
- `--remove-tools` reverts files from an earlier install that have no per-tool record but sit under the tool's own folder, and keeps records for files it left because the user edited them; a saved tool with no record at all still warns and stays until `--uninstall` (#573)
- `--remove-tools` no longer attributes every untagged file to a tool when a folder inside the user's home matches its hint (#573)
- e2e-update no longer passes the OpenRouter key to the `opencode run` steps: only the step that starts the OpenCode service, the spend watcher and the budget/redact steps get it, and the agent steps fail if their own env carries it. The remaining same-user exposure (service env, `/proc`) is tracked in #617 (#579)
- e2e-update redaction also removes any `sk-or-` key and fails the step when the key is unset; the evaluator accepts `||` after the cd target; the lean-update skill prescribes the exact summary-page question (#579)
- A failed fresh Orca install no longer leaves a partial `Orca.app.new` (#580)
- `scripts/release-gate.sh <version> <sha>` fails fast when the checkout HEAD is not the gated SHA, and fails on uncommitted or untracked changes in `core/`, `scripts/`, `docs/` or `changes/`. It reads its pins, audit and git state from its own checkout, not the caller's directory, so a release is never gated on stale or foreign files (#587)
- The `orca-app` pin moves forward to 1.4.280 after going backwards in 1.3.0; the release gate now fails when any pin in `core/pins.json` is lower than in the previous release tag, unless the pin carries a `downgrade` note (#590)
- `--update --add-tools copilot-usage` on OpenCode 2 now removes the hand-made meter from `cli.json` and a stale `tui.json`, and no longer loses an edit when two changes hit the same config file (#591)
- `--doctor` (and the summary of `--update`, and `--adopt`) no longer leaves the OpenCode 2 background service running that its own `opencode debug config` probe started; a service you started is still kept (#592)
- `copilot-usage` is OpenCode-only: it no longer writes a Claude Code statusline script or `statusLine` key, and `--update` removes the managed `~/.claude/lean-copilot-usage-statusline.mjs` that 1.3.0 left (an unmarked file with that name is kept), and also takes back our `statusLine` edit when `--update` has another pending `settings.json` change (#593)
- Windows `which()` ignores a match in the current folder unless that folder is on PATH, so a stray `copilot.cmd` or `rtk.exe` in the cwd is no longer run (#630)
- On Windows, a bare command with no PATH match no longer runs a file from the current folder (#636)

## [1.3.0] - 2026-11-27

### Added
- Multi-agent benchmark task12: four independent features plus three hidden seeded bugs, with per-arm seeded-bug counts (#431)
- `--doctor` warns about a stale `tui.json` next to OpenCode 2's `cli.json`, names a local plugin written for the 1.x TUI API by path as not loaded, and marks DCP listed in both `opencode.jsonc` and `cli.json` as a duplicate `/dcp` (#558)
- A hand copy of the #123 Copilot meter (detected by its `lean-agents#123` header, or by the `copilot-usage-tui` folder name when its file is missing or unreadable) is replaced by the managed `copilot-usage` tool on `--update` by default, including `--update --yes` without a TTY; an interactive "no" keeps it. `--add-tools copilot-usage` does the same without the question. The removal is one `arrayRemove` edit, so `--uninstall` puts the entry back (#558)
- Manual `e2e-update` workflow: a real agent updates an install made by an old lean-agents release with no human input, under a key-spend cap, and uploads the redacted transcript and doctor JSON (#561)
- Pure pass/fail evaluator for that run (`tests/e2e-update.mjs`) with unit tests over doctor JSON, the install record, `claude plugin list --json`, the one consent turn and the checkout shim log (#561)
- The workflow has a `source` input: `checkout` (default) packs the branch, puts `lean-agents`/`npx`/`gh` shims first on PATH and copies the branch skill, so the run exercises this commit; `npm` has no shims and proves the published path (#561)
- The shipped lean-update skill honors `LEAN_AGENTS_RELEASE_DIR` (a test-only override; unset for real users, so behavior is unchanged) (#561)

### Changed
- Multi-agent benchmark `--task` input (default task12, task9 still selectable), provider smoke test and seeded-bug column (#431)
- Fixed: the budget headroom check crashed before the first session.
- Bench cost per session now sums OpenCode's own step usage instead of the key spend delta; the key is only the `--max-usd` guard (#527)
- Bench workflows install the pinned OpenCode 2 build with `scripts/ci-install-opencode-v2.sh` (#527)
- `--preflight` prints every version in one format, without a leading `v` (#547)
- The `lean-update` skill pin follows the release; `scripts/release-gate.sh` fails when it lags, with `--pins-only` for an offline check (#547)
- `--update` checks for a terminal before printing the plan and release notes, and a non-interactive dry run ends with `to apply from a non-interactive shell, add --yes` (#548)
- `--update` updates a managed Warp or Orca app to its pin and offers once to adopt a user-installed older app; non-interactive adoption needs `--install-terminal orca|warp|both` (#555)
- On macOS Warp updates with `brew upgrade --cask warp` and follows the Homebrew cask; Orca updates in place where it was found (#555)
- An interactive "no" to adopting an app is remembered and is not asked again; `--install-terminal` overrides it (#555)
- OpenCode 2 TUI edits use `cli.json` once the terminal client has written it; `tui.json(c)` stays the fallback only when `cli.json` is absent, and lean-agents never deletes `tui.json` (#558)
- On OpenCode 2, DCP stays in `opencode.jsonc` only: no TUI entry is added, and every DCP entry the user added to `cli.json` or a stale `tui.json(c)` is removed on `--update` (backed up, undone by `--uninstall`; the client's migration copies `tui.json`). `--doctor` reports that entry (file and fix line) before `--update` edits it (#558)
- The duplicate `/dcp` palette row is **not** fixed by lean-agents: the pinned OpenCode 2.2.7 still prints two rows with DCP only in `opencode.jsonc`. DCP 3.2.0 registers a server command and a separate TUI command, and OpenCode 2.2.7 lists both (**VERIFY**: the split is read from DCP's `lib/v2/tui.tsx` and OpenCode's CLI plugin loading; CI `real-usage-v2` run 46035662013 printed two rows, and the updated gate asserts lean-agents' side: DCP registered exactly once in the config files). Upstream links are in `docs/compatibility.md` (#558)

### Docs
- `.claude/skills/release-train` runs one release per session with the same gated steps (#518)
- README (EN and ES) and `docs/compatibility.md` record the OpenCode 2 `cli.json` migration, the stale `tui.json` warning, the meter replacement and the duplicate `/dcp` cause (#558)
- `docs/compatibility.md` records the `opencode serve --service` / `opencode run --agent build --format json` and Claude `plugin list --json` / `marketplace update` facts the e2e-update job uses, with the proof runs from #546 and #548; `opencode run --continue` is cited from the pinned 2.2.7 command definition. The e2e-update run link is added after the first dispatch, and its result is posted on #546 (#561)
- README (EN and ES) and `docs/compatibility.md` list Context Mode 2.1.7 `AGENT_IDS` and the per-client id (#562)

### Fixed
- A bench case that fails now records its failing check and last error line, redacted and capped at 200 characters (#527)
- `--update` moves a Claude plugin marketplace pin in `~/.claude/settings.json` instead of failing, backs the file up, keeps plugin data, and `--update --undo` restores it (#546)
- A Skills CLI skill refresh no longer blocks on a running OpenCode service; inside an OpenCode session the refusal never tells the agent to stop its own service (#546)
- The RTK OpenCode plugin refresh (`rtk init -g --opencode`) is also files-only: it writes `plugins/rtk.ts` and runs `opencode --version`, so it never blocks inside OpenCode (#546)
- A real OpenCode step inside an OpenCode session still needs a terminal; the refusal is all-or-nothing: one blocked step stops the whole run (#546)
- Follow-ups: #575 defers OpenCode steps while OpenCode runs; #576 verifies the `OPENCODE` env var (#546)
- `--preflight` suggests `choco upgrade` only for a `jq` or `gh` copy under a Chocolatey folder; every other copy keeps the winget/brew/release hint (#547)
- The `lean-update` skill says to pass `--yes` without a TTY, run `opencode service stop` once when a run refuses, and stop at the first failure instead of working around it (#547)
- lean-agents stops the OpenCode 2 background service when its own commands started it, and the refusal now names `opencode service stop` (#548)
- A managed terminal app no longer stays on an old version after `--update` (#555)
- An Orca update no longer leaves a stale `/Applications` copy while installing another one under `~/Applications` (#555)
- An Orca update keeps the old app until the new copy is complete, so a failed download or copy no longer leaves no Orca (#555)
- `--upgrade-agent opencode` translates a remote MCP's `oauth.clientId`/`clientSecret`/`callbackPort`/`redirectUri` to their snake_case names and `enabled` to `disabled`, so OpenCode 2 uses the pre-registered client instead of dynamic client registration (#556)
- `--update` renames those leftover 1.x names in an already-2.x `mcp.servers` entry, keeps a snake_case target that already exists and reports the skipped key; `--uninstall` puts the original keys back (#556)
- `--doctor` warns about each of those 1.x names and names `lean-agents --update` as the fix (#556)
- `e2e-update` evaluator accepts the skill's after-update offers (the summary-page offer and the issue-draft offer) as the last question after the one yes turn, so a run that asks nothing else is not a false negative (#561)
- `e2e-update` consent now takes the final `Update these N tools?` line even when the skill asked `Do you want me to run it?` just before it, and only plain run-it asks may precede it; the `lean-update` skill says to ask no other question in that message (#561)
- The `lean-update` skill asks `Update these N tools?` word for word as its own last line, and the `e2e-update` evaluator accepts that question with the row names on the same line (`Update these 2 skill installs (plus the config fixes above)?`), so the job sends its one yes instead of failing with "unexpected question"; the accepted shape is words plus one optional parenthetical, so `Update these 3 tools and delete ~/.ssh?` is not consent (#561)
- `e2e-update` evaluator also accepts an `--update` run executed from the checkout itself (`cd "$LEAN_AGENTS_RELEASE_DIR" && node scripts/lean.mjs --update`), not only a call through the `lean-agents`/`npx` shims; the workflow passes `--release-dir`, and the failure text is now "no --update call ran the checkout code" (#561)
- `e2e-update` evaluator no longer counts `--update --dry-run` as an update, in the shim log and in a checkout command alike: a dry run only prints the plan (#561)
- `e2e-update` service restart reads `svc_state` into a variable with `|| true`, so a non-zero status or a SIGPIPE no longer aborts under `set -euo pipefail`; the startup-failure branch prints `serve.log` through the redactor (#561)
- `e2e-update` evaluator accepts `cd "$LEAN_AGENTS_RELEASE_DIR"; node scripts/lean.mjs --update` (a semicolon or `&&` after the directory, not only whitespace or the end of the command) (#561)
- `e2e-update` restarts the OpenCode service with `OPENROUTER_API_KEY` before the smoke test: the service started by the old-release install kept that step's env, so `opencode run` reached it without the key (`provider.no-route`). It also records `service-ps.txt`, uploads `timeout.txt`, and prints 400 redacted characters of `smoke.jsonl`/`smoke.err` when the smoke test fails (#561)
- Context Mode MCP entries pass `--agent <id>` (VS Code, OpenCode, Copilot CLI, Claude fallback), so every `ctx_*` call works; Cursor and Antigravity are reported and skipped because 2.1.7 has no id for them, `--update` rewrites old entries (the Claude MCP fallback removes and re-adds its own entry, the Copilot CLI helper replaces an old-shaped one), `--uninstall` restores them, and `--doctor` flags an entry without `--agent`; the Cursor row names the entry to remove instead of the `--update` fix (#562)

### Security
- Bench artifacts no longer upload raw model stdout, and base64 copies of the key are redacted from the written results (#527)

## [1.2.5] - 2026-11-27

### Added
- `scripts/release-gate.sh <version> [sha]` runs the release gate (audit headings, open `audit` issues, green `ci.yml` run) locally, and `release.yml` calls it instead of inline steps (#515).
- Changelog fragments: each PR adds `changes/<issue>.md`; `node scripts/changelog.mjs <version>` folds them into `CHANGELOG.md` in the release PR, so parallel PRs no longer conflict under `## [Unreleased]` (#516).

### Changed
- `core/AGENTS.md` trimmed from 3,016 to 1,599 bytes; every 1.2.4 safety rule kept (#532)

### Docs
- `docs/audit-template.md` with the headings a release audit must have (#515)

### Fixed
- Real-binary CI downloads retry a 5xx three times before failing (#505)
- `--adopt` and `--upgrade-agent` shorten a Windows home path to `~` whatever its letter case, and `tilde()` no longer matches a home inside a longer path (#506)

## [1.2.4] - 2026-11-27

### Added
- `--adopt` (and `--adopt --json`) now lists every global npm package under every Node nvm knows, not only the npm packages lean-agents pins (#465). The active/default Node is marked, and a package is flagged when it exists only under another Node (`not-active`), sits under several Nodes at different versions (`version-differs`) or does not meet its own `engines.node` on the Node it lives under (`engines-unmet`). Cleanup is one `npm uninstall -g <pkg> --prefix <Node dir>` line per package only on a non-active Node: printed, never run, and not part of the `--yes` plan. The `--adopt --json` shape is in `docs/adopt-json.md`. nvm-windows stays **VERIFY**. Not done yet: flagging MCP/hook entries on a non-active Node and listing Node installs outside nvm on PATH.
- Multi-agent benchmark harness (#404): `tests/bench-multiagent.mjs` runs task9 solo or split across 1, 2 or 4 workers plus one reviewer, records per-session tokens and wall time, and reports priced cost and cost versus solo. It has a `--dry-run` plan, a hard USD cap, and a manual-only workflow.

### Fixed
- The Claude Code `context-mode` plugin pin moved from `v2.1.4` to `v2.1.7`, matching the npm CLI that `--update` already installs (#490). A new test fails when the two pins drift apart without a `note` on the plugin pin explaining why.
- The skipped `real-vscode-others` job no longer shows an unexpanded `real-vscode (${{ matrix.os }})` name in the checks list (#460). It has no custom name now, so a skip should show `real-vscode-others` and a real run still shows one job per OS.
- `--doctor` clears a stale `~/.claude/settings.json` hash left by 1.2.1, when the only difference is keys lean-agents' own `claude plugin` commands wrote (`enabledPlugins`, `extraKnownMarketplaces`): `--update` now refreshes the stored hash for tracked JSON files whose command-written key paths it knows, even when the file did not change in that run (#492). A key lean-agents does not write still shows "edited since install".

## [1.2.3] - 2026-11-26

### Changed
- Quieter output (#491): each install or `--update` step prints one line `[n/N] description ✓` (or `✗` with the last 20 lines and the log path); the commands' own output goes to one log per run in `~/.config/lean-agents/logs/` (removed by `--uninstall`), so a child's stderr no longer shows red in PowerShell on a good run. The plan lists only `create`/`modify`/`remove` files plus one `N unchanged` line, release notes show the first sentence of each entry plus the CHANGELOG link, and command lines print the home as `~`. `--verbose` restores the full output; `--json` is unchanged. Child commands get no stdin, so a tool that asks a question takes its default instead of waiting (#489).

### Added
- `--preflight` (and `--preflight --json`) is a read-only check for old or duplicate copies of the agent CLIs and tools on PATH and for a terminal opened before a PATH change (#471). It lists every copy and which one wins, and gives one fix line per finding. Blockers (exit 1): rtk below its minimum version (its steps are skipped), a newer copy hidden behind an older one, a tool this window cannot see yet. Everything else, such as an older copy later on PATH, uv, jq or gh below their verified version, or a CLI behind its pinned version, is a warning. It only runs `--version` (and `reg.exe query` on Windows); `--no-exec` skips both. It also lists the OpenCode MCP server names (your own as `<user-mcp-N>`, so the report can be shared), warns when a pinned npm tool sits under several nvm Nodes or only under an inactive one (#465), and blocks when the disk is too small for the OpenCode 1.x backup or an OpenCode process is running (#488). jq and the other tools get a package-manager fix line.

### Fixed
- `--adopt` no longer marks a skill as `duplicate` when lean-agents installed it and every copy is the same (#477), for example `lean-update` after an install for Claude Code, Cursor and VS Code Copilot, or `orca-cli` with `--terminal orca`. The Skills CLI writes one copy per agent folder on purpose. So `--adopt --yes --confirm-removals` no longer offers to remove those copies. Copies that differ, or a skill from a failed install, are still flagged. `--doctor` already worked this way.
- The Copilot CLI context-mode step no longer uses a `context-mode` copy in the current folder. That happened when `npm root -g` failed. It now uses only absolute paths and otherwise stops with the "not found" message.
- `--feedback-draft` titles say "Problem running: …" instead of "Install failed" (the input can be a warning from a command that exited 0), and a long title ends on a whole word with `…` (#476). Package specs such as `lean-agents@1.2.1` stay in the draft (fixed by the redaction change in #491; now tested).
- Child processes no longer run in shell mode (#475, Node 24 warning DEP0190). Arguments with a space, `&`, `%` or `|` now reach the program unchanged, Windows npm and npx included (their `.cmd` files run through `cmd.exe` with each argument quoted, as cross-spawn does it).
- `--doctor` and the step lines no longer print your full Windows home path when a path uses another letter case than the home folder (`c:\Users\...` for Copilot files, #493): it shows `~\...` like every other row, so pasted output does not carry your username. macOS and Linux stay case-sensitive.
- `--doctor`'s DCP row reads OpenCode 2.2.7's plugin cache (`~/.cache/opencode/npm/<pkg>@<spec>/<id>/`), so it no longer shows an old `resolved` version and a false "changed" while the pinned DCP loads fine (#495). `--doctor --probe-plugins` copies only what the probe needs (not the config's `node_modules` or wrappers of specs the config no longer asks for), so it no longer stops at the size cap on a long-used cache.
- `--update` refuses to start, and changes nothing, when its plan touches OpenCode (the CLI upgrade, `rtk init --opencode`, the GSD install for OpenCode) while an `opencode` process runs: the 1.x app or the 2.x background service. It says to run `opencode service stop` first (#488). `--dry-run` shows it as a blocker. Why: the service can hold the config while it changes, and on Windows a running `opencode.exe` may block the binary swap (**VERIFY**).
- `--update` no longer asks mid-run (#489): a saved OpenCode profile `none` is reused instead of showing the profile menu again, and `rtk init` runs without a terminal like every other step, so it no longer waits for an answer and its output goes to the run log. Checked with rtk 1.2.1: "Patch existing settings.json?" takes No; the "Delegate oversize reads...?" question was not seen in that run.

## [1.2.2] - 2026-11-26

### Added
- RTK now works on OpenCode 2 (#478). `--tools rtk` runs `rtk init -g --opencode` there too, as on OpenCode 1.x, and `--uninstall` removes it again. You need rtk 1.2.0 or newer; with an older or missing rtk the step is skipped and the output says how to update it.
- `--upgrade-agent opencode` keeps an `rtk.ts` that already works on OpenCode 2. For an old OpenCode 1.x-only `rtk.ts` it prints the next step, `lean-agents --update`, which rewrites the file with rtk; lean-agents never edits that file itself.
- Checked in CI on Linux and Windows with OpenCode 2.2.7 and rtk 1.2.0 (the plugin loads and rewrites a shell command). Not checked: macOS in CI, and the newer rtk 1.2.1 plugin file.

### Fixed
- `--upgrade-agent opencode` no longer drops an MCP server (for example `playwright`) or a Warp plugin that lean-agents added on OpenCode 1.x when the upgrade will not write it again. It is now kept with its own name and command, and the plan says so (#480). Machines already upgraded with 1.2.1 are not repaired automatically: copy the entry back by hand as described in `docs/migrate-opencode-v1-to-v2.md` ("If an earlier upgrade dropped a server").
- `tui.json` now follows `opencode.jsonc` for DCP (#479). When the server config ends up with lean-agents' DCP pin, an exact older or newer DCP version left in `tui.json` (for example from `opencode plugin ... --global`) moves to the same pin, so `--doctor` no longer reports a version mismatch; the output says `tui.json DCP 3.1.15 -> 3.2.0 to match opencode.jsonc` and `--uninstall` puts the old value back. A DCP version you set yourself in `opencode.jsonc` is still never changed, and then `tui.json` stays too.
- `--doctor` no longer reports "edited since install" for files that changed while one of lean-agents' own commands ran (`rtk init`, plugin installs), including files left unchanged by this run; the stored hash is refreshed only for files that changed across a command, so later user edits still show (#470).
- `--doctor`: the Antigravity IDE row is `ok` only when the app is installed (macOS app folder, Windows `winget list`); config folders alone give a `note` (#466).
- An rtk older than v1.2.0 no longer fails the install: the RTK steps are skipped with one line naming the old rtk's path and how to update it, and `--doctor` flags it (#467).
- README (EN, ES): the Antigravity pilot section no longer says lean-agents skips the IDE; it installs it with Homebrew or winget unless `--no-app`.

## [1.2.1] - 2026-11-25

### Added
- VS Code Insiders: with `--agents vscode-copilot`, MCP servers and strict-privacy settings are also written to the Insiders user folder when it exists, and undone by `--uninstall`; `code-insiders` counts as VS Code in detection and `--doctor`.
- OpenCode CLI spike (#428): a CI job records the real OpenCode 2 help surface, exit codes and event types for headless workers (mock LLM, no login).
- Benchmark: three long multi-step tasks (`--long`) to measure lean over long sessions (#404).
- Benchmark: `--prices in,cacheRead,cacheWrite,out` (USD per million tokens) adds a cache-aware "Priced Cost" and a median turn count to the results (#404).
- Tests: every relative link in a tracked Markdown file must point to an existing file (#437).

### Fixed
- Benchmark: a provider spend cap or auth error (HTTP 401/403, e.g. a BYOK key over its cap) now stops the run with exit 2 instead of reporting zeros as results (#404).

## [1.2.0] - 2026-11-24

### Changed
- Gemini CLI is not planned: upstream made it enterprise-only on 2026-06-18 and Antigravity CLI, already supported, covers individual accounts (#433).
- Docs: Contributor Covenant 2.1 Code of Conduct linked from CONTRIBUTING and both READMEs; roadmap 1.2.0 and 1.3.0 with the next sessions in the spec (#429).
- Docs: finished audits (2026-11, 0.8.0, 1.0.0), architecture checkpoints and `sessions-done.md` moved to `docs/archive/`; links updated. The latest release audit stays in `docs/`.
- Savings benchmark reports stable medians and a chart (#404).
- Savings benchmark: supports OpenRouter DeepSeek, multiple repeats, raw log uploads, and budget guards for runs and cost (#103).
- The Copilot usage meter in the OpenCode sidebar and the `/copilot-usage` toast now show one decimal for the percent left, truncated so it never rounds up past the real value ([#190](https://github.com/estebanmr99/lean-agents/issues/190)).
- The Claude Code `code-mode` note and the README rows now say that Remote Control, Claude in Chrome, computer use and the VS Code panel do not work while Code Mode is on, and that RTK and Context Mode do ([#304](https://github.com/estebanmr99/lean-agents/issues/304)).
- Docs: Orca facts refreshed to v1.4.274 (2026-11-24), including the moved orca.dev docs site, the mobile remote-control warning for work machines, the agent CLIs Orca 1.4.266 can install, and VERIFY marks for unconfirmed CLI and installer items.

### Added
- CI test-count guard: a pull request must not lower the test count in `tests/*.test.mjs` without an explanation in the PR body (`tests-removed: <reason>`) (#443).
- Codex CLI spike (#432): research and official upstream compatibility table for installation, config, rules, and non-interactive mode; added a GitHub workflow to test installation in a throwaway HOME.
- Groundwork, not usable yet: Code Mode proxy core with a QuickJS sandbox, allowlist and audit log in `tools/code-mode-proxy/`. Nothing in the installer uses it; `--tools code-mode-proxy` comes in 1.3.0 (#407).
- Savings benchmark can compare lean-agents rules alone with the full setup, run chosen tasks only, and measures fixed overhead per request with a one-word task (#404).
- One read-only `--doctor` row that warns when OpenCode Code Mode is turned off ([#304](https://github.com/estebanmr99/lean-agents/issues/304)).

### Fixed
- Codex CLI spike workflow: the leak check compares `npm ls -g` so the empty scope folder npm leaves after uninstall no longer fails it.
- `SECURITY.md`: 1.2.x is current; 1.1.x gets security fixes only.
- `scripts/pins-latest.mjs` refuses to run outside CI (or without `--force`), so it no longer rewrites `core/pins.json` in a normal checkout.
- Dynamic job names in CI correctly report SKIPPED on docs-only PRs, so they no longer block the merge (#371 follow-up).
- `--tools rtk` on Linux without Homebrew now installs the pinned, sha256-checked rtk release into `~/.local/bin` instead of stopping with a manual link ([#411](https://github.com/estebanmr99/lean-agents/issues/411)).
- The DCP row in `--doctor` now shows for unmanaged machines if they have an OpenCode config listing it ([#391](https://github.com/estebanmr99/lean-agents/issues/391)).
- Node version check now names a fit nvm Node to switch to, or the install command, and `--doctor` adds a "node for lean-agents" row ([#392](https://github.com/estebanmr99/lean-agents/issues/392)).
- PowerShell quoting covers typographic quotes; Cursor Windows never installs over an existing folder ([#395](https://github.com/estebanmr99/lean-agents/issues/395)).

## [1.1.0] - 2026-11-23

### Added

- A reproducible savings benchmark harness for the owner to run later (`tests/bench-savings.mjs`), plus an "Active setup" line in `--doctor` and the summary page showing rules size, tools on, and subagents count ([#370](https://github.com/estebanmr99/lean-agents/issues/370)).
- `--install-agent antigravity` installs the Antigravity CLI on Windows from a sha256-pinned GitHub release, recorded and removed by `--uninstall`; the Antigravity app install is recorded with an undo ([#374](https://github.com/estebanmr99/lean-agents/issues/374)).
- `--install-agent cursor` installs the Cursor CLI on Windows from the sha256-pinned cursor.com script, recorded and removed by `--uninstall`; the Cursor app is installed with brew (macOS) or winget (Windows, user scope) only with the opt-in `--cursor-app` (`-CursorApp`) and only when missing, with a recorded undo ([#375](https://github.com/estebanmr99/lean-agents/issues/375)).
- `--add-tools a,b`: adds tools to your saved setup through `--update`, keeping the saved agents, OpenCode profile and other choices. A plain re-run now says when it would change the saved agents or profile, and `code-mode` says (in the plan and in `--doctor`) when Claude Code is older than 2.1.323 (found on a real Windows PC, [#304](https://github.com/estebanmr99/lean-agents/issues/304)).

### Changed

- Shorter README first screen and a team rollout page (docs/team-rollout.md) (#372).
- Claude Code, OpenCode 1.x and 2.x, and Cursor are now proven on macOS by scheduled CI with the real binaries (#371).
- VS Code Copilot is now proven on Windows by scheduled CI with a pinned VS Code download (#371).
- Contributor checks from #305: a test fails when install or undo code writes user files outside the `fsops` action kinds; seeded random configs must round-trip install and `--uninstall` byte for byte; the PR template and the coordinate session prompt ask for `behavior-diff.sh` output, the failing-then-passing test, and the checks a PR adds.

### Fixed

- Dry run without a terminal: takes the saved selections or defaults without asking, instead of failing with "no terminal to ask on", when stdin is not a TTY ([#393](https://github.com/estebanmr99/lean-agents/issues/393)).
- Doctor details: `mcp list` calls have a 90 s timeout and say when they timed out; missing recorded files, `npx` ECOMPROMISED failures, and DCP version mismatches each say how to fix them ([#393](https://github.com/estebanmr99/lean-agents/issues/393)).
- Release audit gate: an open audit issue labelled `release-proof` (its proof is the release run itself) no longer blocks the release; the gate prints it.
- Bun on Windows: unzip with .NET instead of Expand-Archive, which fails in Windows PowerShell started from PowerShell 7 (follow-up of #379).
- DCP is pinned in both the server and the TUI config on OpenCode 1.x and 2.x (an existing `@latest` or bare name is moved to the pin, an exact version you chose is kept), and `--doctor` shows one DCP row: registered, resolved, loads ([#212](https://github.com/estebanmr99/lean-agents/issues/212)).
- `--doctor` no longer warns about identical skill copies that lean-agents installed itself in more than one agent folder (#368).

### Security

- The manual savings benchmark workflow pins OpenCode, passes the model input through an env variable and runs with a read-only token on main only (#389).

## [1.0.0] - 2026-11-20

First stable release. Highlights since 0.8.0:

- **Fresh machine:** `--everything` plans and installs the prerequisites (Node.js, git, Homebrew or winget, nvm) and the full setup from a clean Mac or Windows PC; `install.sh` and `install.ps1` work without Homebrew, Node.js, git or winget. A nightly workflow runs it ([#179](https://github.com/estebanmr99/lean-agents/issues/179)).
- **OpenCode 1.x to 2.x, guided:** `--upgrade-agent opencode` backs up the 1.x sessions to a permanent frozen copy, installs 2.x next to the 1.x binary (`opencode1`), translates the config, and has an undo and a rollback ([#80](https://github.com/estebanmr99/lean-agents/issues/80)).
- **Install by VS Code Copilot agent mode:** a guide, a `--json` summary and the VS Code Copilot adapter in the agent lifecycle ([#180](https://github.com/estebanmr99/lean-agents/issues/180)).
- **Update plan and undo:** `--update --dry-run` shows what moves and the release notes, `--update` also moves the agent CLIs inside a major, and `--update --undo` restores the previous versions ([#182](https://github.com/estebanmr99/lean-agents/issues/182)).
- **Antigravity and Cursor:** Antigravity pilot (IDE and extension detection, proxy variables in `--doctor`), more pins (Antigravity cask, Bun, rtk, uv, gh), and the Cursor installer re-pinned twice.
- **Summary page:** the finish step writes a local HTML page with the log-ins to do, an agent verify prompt and next steps ([#181](https://github.com/estebanmr99/lean-agents/issues/181)).
- **CI:** macOS legs and the slow Windows legs skip pull requests (macOS runs nightly and on dispatch); the release workflow publishes to npm through trusted publishing only ([#160](https://github.com/estebanmr99/lean-agents/issues/160)).
- **Hardening:** eight independent reviews and the 0.8.0 audit are fixed or tracked in `docs/archive/audit-1.0.0.md`.

### Added
- Summary page (#181 PR3, closes #181): `scripts/lib/summary-html.mjs` renders one self-contained HTML (inline CSS and JS, no network; EN and ES; light and dark; word budget tested): red Action needed (log-ins, the verify prompt with a copy button), Summary, Next steps, How to use, Updates. The finish step and `--summary` write it as an owned `summary.html` in the state dir (`--uninstall` removes it) and print its path; the browser opens only after a yes, never under CI, `--yes`, `--json` or `--no-open`. `--filed-issue "item=issue url"` records an issue the verify prompt filed.
- `--tools code-mode` (opt-in, never in `--all-tools`): sets `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` in the user `env` of `~/.claude/settings.json` when it is not set, and prints the limits: experimental, Claude Code 2.1.323+, interactive terminal, direct Anthropic login, sessions resume only with it on. `--uninstall` removes it ([#304](https://github.com/estebanmr99/lean-agents/issues/304)).
- `docs/vscode-agent-checklist.md` (#180 PR5, docs only): one-time manual checklist for a real work PC (VS Code Copilot agent mode behind a proxy): paste the prompt, answers, blocked terminal tool, `--doctor`, undo, and the exact `compatibility.md` VERIFY row each step moves, with the fields to record.
- `--update --undo [--yes]` (#278): reinstalls the saved previous version of each agent CLI that `--update` upgraded, using the oldest `from` per agent (two upgrades 1.0 -> 1.1 -> 1.2 end on 1.0, not 1.1). Plan first, then a confirm (or `--yes`); a failed step is reported (exit 1) and the rest continue; restored agents' records leave `state.json`, a failed one keeps its record for a retry. `--uninstall` still leaves upgraded agent CLIs alone. Tests in `tests/agent-upgrade.test.mjs` (stubbed `claude`, `curl` and `npm`: a failing installer keeps `from`/`reinstall`, later steps run, undo ends on the oldest version).
- Agent CLI upgrades within a major (#182 PR3): after the `--update` confirm, Claude Code (pinned installer with the version argument), OpenCode 2 (installer `--version`) and Copilot CLI (`npm install -g @github/copilot@<pin>`) that lean-agents installed move to the release pin (`upgradeCommands` in `agent-lifecycle.mjs`). Never OpenCode 1.x, another major, an agent you installed yourself or the VS Code Copilot extension; Cursor and Antigravity have no pin and are not moved. Each command is saved in `state.json` with `from` and `reinstall` (the installer at the previous version; `--update --undo` runs it, see below); `--uninstall` ignores it. A failed step is reported and the rest continue. The plan row for these agents is now `update` instead of `report`. Tests in `tests/agent-upgrade.test.mjs`.
- Summary data model and login checks (#181 PR1, internal, no flag yet): `scripts/lib/summary-data.mjs` builds the finish-step summary (installed, kept, updated, skipped, doctor result, login checklist) from state, doctor rows and the `--json` apply shape, every text through `redactText`; `scripts/lib/logins.mjs` lists the login command per tool and checks `gh auth status` and `claude auth status` by exit code only (never under `--no-exec` or outbound off, output dropped, credentials never read).
- Agent self-updaters off for every managed install (#182 PR5): Claude Code `env.DISABLE_AUTOUPDATER`, OpenCode 2 `update: "disable"`, OpenCode 1 `autoupdate: false` and Copilot CLI `autoUpdate: false` are now written whatever the network preset (before: only with auto-updates off), as `setIfAbsent` so a value you set is kept and reported, forced only when the category is off; `--uninstall` removes them. `--update` is the one way agents get updated. Cursor and Antigravity document no switch (**VERIFY**), so they are untouched.
- Verify prompt and feedback flow (#181 PR2): `scripts/lib/verify-prompt.mjs` (EN/ES; doctor, fix within the plan, redacted draft, duplicate search, `gh issue create` only after a per-issue yes, links written back; no filing text under strict or `--network off`), `draftFromRow` and the `filedIssues` record in `scripts/lib/feedback.mjs`, `--feedback-kind verify`, docs in `install-with-an-agent.md` and `privacy.md`. Wired into `--summary` by PR3.
- `lean-update` skill and N-1 -> N proof (#182 PR6): the skill now plans with `--update --dry-run`, asks, applies, reads back with `--doctor` and hands off to the finish-step summary page (#181) when the release has it; its backup and cleanup snippets are Node one-liners that run unchanged in bash and PowerShell. `tests/skill-flags.test.mjs` checks every `--flag` in the skill against `--help`. `tests/real-update.sh` adds, only when `CI_LATEST` is true (nightly/dispatch), an install from the last published release's pins, `--update --yes`, `--doctor` and a clean `--uninstall`; no new CI job.
- Agent CLI upgrades within a major (#182 PR3): after the `--update` confirm, Claude Code (pinned installer with the version argument), OpenCode 2 (installer `--version`) and Copilot CLI (`npm install -g @github/copilot@<pin>`) that lean-agents installed move to the release pin (`upgradeCommands` in `agent-lifecycle.mjs`). Never OpenCode 1.x, another major, an agent you installed yourself or the VS Code Copilot extension; Cursor and Antigravity have no pin and are not moved. Each command is saved in `state.json` with `from` and `reinstall` (the installer at the previous version; `undoUpgrades()` runs it, no flag yet); `--uninstall` ignores it. A failed step is reported and the rest continue. The plan row for these agents is now `update` instead of `report`. Tests in `tests/agent-upgrade.test.mjs`.
- `--json` on a real apply (#180 PR4, refs #181): `--yes --json` (and `--everything --yes --json`) prints one JSON object `{ ok, files, commands, errors, version }` on stdout, messages and child output on stderr; paths are relative to the home, no env or proxy values. Fields were documented in `docs/install-json.md` (removed in 2.0.0).
- `lean-migrate` skill and `docs/migrate-opencode-v1-to-v2.md` rewritten for the guided upgrade (#80 part 2, P7): backup, dry run, apply, doctor, port each `user-manual` item into the 2.x files only, `--undo` on a failure. The doc covers disk needs, what is kept, undo, Windows notes and proxy variables; `docs/compatibility.md` gains the "OpenCode 1.x to 2.x: where things live" mapping table (VERIFY marks kept); both READMEs link the guide. `tests/skill-flags.test.mjs` fails when the skill names a flag that `--help` does not list.
- Pins for rtk, uv, `gh`, the Antigravity cask and Bun (#182 PR4, folds #147, #148): `core/pins.json` gets `rtk`, `uv`, `gh` (kind `tool`: known-good version plus `min`, installed by Homebrew/winget which cannot pin) and `antigravity-cask` (kind `cask`, checked version, reported only); Bun gets a `tagPrefix` so the daily `version-watch` sees `bun-v*` releases. `bump-pins` moves tool pins after 14 days, skips the cask and Bun (checksums by hand); none of them enter `state.json`. `toolPins()` feeds the update plan. Nothing installs differently yet. Offline test `tests/tool-pins.test.mjs`.
- `vscode-copilot` in the agent lifecycle (#180, PR2): `--install-agent vscode-copilot` writes only the adapter's files and `--uninstall-agent vscode-copilot` removes only what `state.json` recorded for it; `--upgrade-agent vscode-copilot` reports that VS Code owns the Copilot extension. lean-agents never installs or updates the extension; the plan and `--doctor` say so.
- CI (#179, PR6): `.github/workflows/fresh-machine.yml` runs nightly and on dispatch only (no pull request trigger): the real `install.sh` / `install.ps1 --everything` with brew, Node.js, git, gh and nvm hidden, into a throwaway HOME, ending with `--doctor` on macOS, Windows and an `ubuntu:24.04` container. A failure opens or updates a `version-watch` issue. See `docs/compatibility.md`.
- `--everything` team preset (#179, PR5): on Windows the default agents are Claude Code + OpenCode 2 plus the Copilot CLI, VS Code Copilot and Antigravity that are found on this PC; the missing ones appear in the plan (`agentNotes` in `--json`) as skipped. `--agents` still wins and `--terminal` is untouched. nvm undo (#253 items 2 and 3): `--uninstall` removes `~/.nvm` only when every Node under it is v24 (what it installs), otherwise it keeps it and says which versions it found; a rerun after an interrupted nvm install keeps that undo, so the partial folder is removed. Tests in `tests/prereqs.test.mjs`.
- Update plan model (#182, PR2): `scripts/lib/update-plan.mjs` builds the `--update` rows `tool: installed -> release pin`, the held list (OpenCode 1.x, an agent CLI whose pin is another major, agent CLIs you installed yourself; those are shown, never moved) and the notes (the shipped `CHANGELOG.md` sections after the installed lean-agents version). `--update` (and `--update --dry-run [--json]`, under `update.rows` / `update.notes`) prints them. What `--update` applies is unchanged: agent CLIs are only reported until the upgrade PR. `CHANGELOG.md` is now in the npm package `files`. Tests: `tests/update-plan.test.mjs`.
- `--upgrade-agent opencode --yes` and `--undo [--yes]` (#80 part 2, P6, `scripts/lib/opencode-upgrade.mjs`): apply runs only with a verified backup stamp (`--backup --yes` writes `STAMP.json` last; apply re-hashes the backup against its manifest and checks that the live data equals the backup or the frozen copy), refuses while any `opencode` process runs, then runs five journaled steps in `state.json` `upgrade`: `backup` (verify), `opencode1` (P4), `install2x` (the pinned installer, or a 2.x already there; the installer may overwrite the 1.x binary at `~/.opencode/bin`, the copy from the step before is the way back), `config` (P5 translation and managed items) and `dcp` (P5). Apply never opens or starts OpenCode 2 and only reads the live data. A failed step undoes the finished ones in reverse (each step with its own fsops backup folder); if the live data changed meanwhile it is restored like `--undo`; if a rollback step fails it stops, keeps the journal and names `RESTORE.md`. `--undo` undoes each step, moves the 2.x-migrated db, storage and snapshot to `backups/opencode2-db-<ts>/` (never deleted), copies the frozen copy back (sha256 and count checked on a staged copy first; the permanent backup when the frozen copy has fewer sessions), moves a 2.x binary at `~/.opencode/bin` to `backups/opencode2-bin-<ts>/` and puts the 1.x binary back (sha256), and reports config files that differ from the 1.x snapshot without overwriting them. It never deletes the backup or the frozen copy and refuses while an `opencode` process runs (apply starts none, so there is nothing of ours to stop). `--uninstall` refuses while an upgrade is half done (an `applied` one is allowed with a warning, see Fixed). On a machine where lean-agents was never installed, apply creates a minimal `state.json` for the journal and `--undo` leaves it (journal `undone`, nothing else in it): harmless. The frozen copy must equal the backup or count at least its sessions (1.x only ever writes to the frozen db; checked at apply start, a refusal names the way out); a restore uses the frozen copy unless it counts fewer sessions than the backup. Journal writes go through a temp file and rename, and a failed save in a rollback is reported, not thrown. Windows: the 2.x install is not automated yet (VERIFY), so apply stops at `install2x` and rolls back unless 2.x is already installed by hand. Fault injection `LEAN_TEST_FAIL_AT=<step>` (fails right after that step; honored only with `LEAN_AGENTS_TEST=1`, no flag, not in `--help`). Proof: `tests/opencode-upgrade.test.mjs` (fakes) and `real-upgrade-opencode` (Linux: full apply and `--undo` on real 1.19 and 2.x, a 2.x start between them, one injected failure per step; Windows: refusals and rollback).
- `--everything` preset (#179, PR2): `lean.mjs` runs the prerequisite planner (`scripts/lib/prereqs.mjs`: Xcode CLT, Homebrew, nvm, Node 24 under nvm, uv, RTK, Bun), prints one plan with the prerequisites first, asks once (`--yes` accepts), and runs them before the agent commands. Defaults: Claude Code + OpenCode 2 and every optional tool (`--agents`/`--tools` override). `--dry-run --json` adds `prereqs`; finished steps are stamped in `state.json` (`resumeKey`) and skipped on a rerun; `--uninstall` undoes only the steps this run executed. Homebrew now comes from the commit and sha256 pin in `core/pins.json`, checked before it runs. Known limit: Context Mode and GSD need Node 24 at plan time, so on a machine with no nvm the plan lists them as `after nvm: run lean-agents --update` (`afterNvm` in `--json`) and `--update` adds them after the first run. Agent CLIs themselves are not installed yet. Tests: `tests/everything.test.mjs`, `tests/prereqs.test.mjs`.

- No `/lean-install` prompt file for VS Code Copilot (#180, PR3): the upstream prompt-files page gives no user folder per OS and says prompt files run only in the deprecated Local harness (removed February 2027), so the adapter writes nothing and `docs/compatibility.md` keeps it **VERIFY** with the exact question; `tests/real-vscode.sh` asserts no `prompts/` file is written.
- Install-with-an-agent guide for VS Code Copilot chat in agent mode (#180, PR1): PowerShell steps for a corporate Windows PC behind a proxy (`$env:HTTPS_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS` per session, never written to disk), a fallback where the agent prints the commands when the terminal tool is blocked by policy, and the same guide for Antigravity pilot users. `tests/install-guide.test.mjs` checks every `--flag` the guide names exists in `--help` and that it holds no real home path. Docs only; `docs/compatibility.md` keeps the agent-mode and policy rows as **VERIFY**.
- `--upgrade-agent opencode --opencode1 [--dry-run|--yes]` (#80 part 2, P4, `scripts/lib/opencode1.mjs`): after `--backup`, copies the OpenCode 1.x binary to `<data>/lean-agents/opencode1/<version>/` and writes an owned shim `opencode1` (`opencode1` + `opencode1.cmd` on Windows) that sets `XDG_DATA_HOME` to the frozen copy and `XDG_STATE_HOME` to `opencode1/state`, so 1.x reads and writes only the frozen copy (the isolation proven in P1). The shim folder goes on PATH through a marked block in your shell rc file (an existing `.zshrc`, `.bashrc` or `.bash_profile`, else `.zshrc` or `.profile`), or on Windows the user PATH (HKCU, read and written unexpanded like `install.ps1`). The binary is found in `~/.opencode/bin`, on PATH, or in npm's `opencode-ai` package, must report 1.x, and the copy must report the same version (sha256-checked) before it is kept. Refuses without a frozen copy, with `--no-exec` (it runs `--version`), or over a user file named `opencode1` (never overwritten). State goes in `state.json` (`opencode1`); `--uninstall` removes the shim, the rc block or PATH entry and the binary copy, never the backup, the frozen copy or `opencode1/state`. `--undo` for this flag, and the full flow, come with P6. Tests: `tests/opencode1.test.mjs`, `tests/real-upgrade-opencode.sh` / `.ps1` (real 1.19.0: `opencode1 --version`, a new session lands in the frozen copy 3 -> 4, the live data hash is unchanged, undo; Windows from cmd and Git Bash).
- `--upgrade-agent opencode --backup [--dry-run|--yes]` (#80 part 2, P3, `scripts/lib/opencode-backup.mjs`): a permanent backup `<data>/lean-agents/backups/opencode1-sessions-<ts>/` (0700) of the OpenCode 1.x `opencode.db`, `-wal`, `-shm`, `storage/` and `snapshot/`, the config snapshot (without `node_modules`), `MANIFEST.sha256` and `RESTORE.md`, then a frozen copy `<data>/lean-agents/opencode1/data/opencode/` made from the backup. Every file's sha256 must equal its source and the session count on a temp copy must equal the live count, else it stops; both copies are built in `.partial` folders and renamed when verified. It refuses while an `opencode` process (the 1.x app or the 2.x service) runs, when free space is under 2 x size + 1 GB, or when a frozen copy exists. The live data is only read (never opened for writing, checkpointed or VACUUMed); the dry run (the default without `--yes`) leaves the whole HOME tree unchanged. `--backup --yes` is a write path for the Node floor check. Tests: `tests/opencode-backup.test.mjs`, `tests/real-upgrade-opencode.sh` / `.ps1`, CI job `real-upgrade-opencode` (ubuntu + windows; on PRs only when the files it exercises change, always on push to main and dispatch).
- `install.ps1` on a fresh Windows PC (#179, PR4): git is no longer required (only a leftover git clone is kept untouched when git is missing). With no Node.js it tries `winget` (user scope) and, if winget is missing or fails, downloads the Node.js 24 zip from nodejs.org (SHA-256 checked) into `%USERPROFILE%\tools\node` with no admin rights; `-Uninstall` removes it. `-DryRun` with no Node.js now previews the plan with a temporary Node instead of stopping. Downloads force TLS 1.2 on PowerShell 5.1, honor `HTTPS_PROXY` and `NO_PROXY` or the Windows system proxy, never write proxy values to disk, and the user PATH edit keeps `%VARS%` unexpanded. `-Everything` waits for the engine's preset (PR2). Tests in `tests/windows-install.ps1` and `tests/real-bootstrap.ps1`; nvm-windows without admin stays **VERIFY** in `docs/compatibility.md`.
- `install.sh` works on a Mac without Homebrew or Node.js (#179, PR3): it no longer needs git, and instead of stopping with a download link it lists the options and asks first: `brew install node`, the official Homebrew installer (pinned by commit and sha256, checked before it runs; needs a terminal), or the Node.js 24 tarball from nodejs.org checked against `SHASUMS256.txt` and kept in `~/.config/lean-agents/node` (`--yes` accepts only the tarball; `LEAN_AGENTS_NODE_DIR` and `LEAN_AGENTS_NODE_DIST` move or mirror it). A Node.js the user has, even below 22.20, is never replaced: the private one runs the engine only and `LEAN_AGENTS_BOOTSTRAP_NODE` names its folder so the engine (PR2) can still install Node 24 under nvm for the tools. `--dry-run` on a machine with no Node.js prints that plan and exits 0. Downloads use `HTTPS_PROXY`/`https_proxy`, `NO_PROXY`, plus `--cacert $NODE_EXTRA_CA_CERTS` only when a proxy is set (path only, never written); while the private Node runs the engine, `NPM_CONFIG_PREFIX` defaults to `~/.local` (if unset) so global npm installs do not land in the private folder. `--uninstall` does not remove the private Node folder yet (the engine is another PR). Proven by `tests/real-bootstrap.sh` cases (k) to (n) in the existing `real-bootstrap` job.
- OpenCode 1.x to 2.x config translation, library only (#80 part 2, P5): `upgradeApply` in `scripts/lib/upgrade.mjs` rewrites the live `~/.config/opencode` config from the `managed` and `user-translatable` rows (`agent` to `agents`, `mcp` to `mcp.servers`, npm `plugin` to `plugins`, `compaction.reserved` to `buffer`, `autoupdate` to `update`, `disabled_providers` to `policies`), keeps comments and `user-manual` keys, writes only under the config home (never the 1.x data folder) and refuses unless a verified backup stamp exists (`scripts/lib/backup-stamp.mjs` is a stub until the backup lands). The 2.x adapter can now install DCP (`plugins[]` pinned from `core/pins.json`, your `dcp.jsonc` values kept); the normal installer still offers DCP on 1.x only. `agentLifecycle` accepts `fromUpgrade` to install 2.x next to 1.x; `--install-agent` still refuses. `lean.mjs` is unchanged: apply is not reachable from the CLI yet.
- Release notes list tool versions (#182, PR 1): `scripts/lib/pins-diff.mjs` diffs `core/pins.json` against the previous `v*` tag (`git show <tag>:core/pins.json`, no network) and `scripts/release.mjs` appends a "Tool versions" table (tool, from, to; new, removed, held and CI-only marked) to `dist/notes.md`. No previous tag or no version change: no table. `release.yml` checks out full history so the tags exist.
- Prerequisites planner (#179, step 1 of the fresh-machine flow): `scripts/lib/prereqs.mjs` turns a probe (platform, tools on PATH, Node versions, proxy variable names) into ordered, consent-first steps for Xcode CLT, Homebrew, nvm or nvm-windows, Node 24 under nvm (your own Node stays), uv, RTK and Bun, each with its commands, undo and resume key. Pure and unused by the installer until the next step; tests cover macOS, Linux and Windows on every OS.
- `--doctor` and `--adopt` report OpenCode plugins that are listed but not healthy (#212), read-only with a suggested fix per finding: an incomplete cached dependency tree, and the same plugin with different version specs in the server config and `tui.json`. `--probe-plugins` (opt-in) also starts a short-lived `opencode serve` on loopback in a throwaway state dir and checks that DCP's `/dcp-compress` is registered. Nothing is repaired.
- Antigravity pilot (#216): `--doctor` lists `SSL_CERT_FILE` and `NODE_USE_SYSTEM_CA` as set or not set and reports the IDE folders and the `Google.google-antigravity` extension (read-only); `--adopt` lists them too. README "Antigravity pilot" (EN, ES); `docs/compatibility.md` Antigravity rows refreshed from the upstream docs (2026-11-18).
- Tests (#229): the round trip seeds Antigravity's real skills folder, compares directories (not only files) and checks every kept backup is a copy of a user file; a unit test covers `antigravityAdapter` with `opts.prior` set and unset; the node-floor tests cover `--usage`, `--feedback-draft` and a faked higher `LEAN_AGENTS_NODE`. README tables (EN, ES) gain a row each for Antigravity skill ownership and the Node floor.
- `tests/roundtrip.test.mjs`: one table-driven test runs install then `--uninstall` for each of the seven adapters in a temp HOME seeded with user files (a JSONC comment, a user MCP server, an agent and a skill named like managed ones) and asserts every file, path and bytes, equals the pre-install snapshot. Tests only (#164).
- `--doctor` reports the active Node against the `engines.node` of the project you run it in, and notes that VS Code or Cursor started outside your shell can resolve another Node (#177).
- `--everything` installs `jq` (Homebrew or winget) when you pick the Warp plugin for Claude Code and jq is missing, since the plugin's hooks need it; `--uninstall` removes it (#179).
- `--install-agent opencode-v2` and `--upgrade-agent opencode` install OpenCode 2 on Windows through Git Bash with the pinned installer, and put `~\.opencode\bin` first on the user PATH (removed again by `--uninstall-agent`) (#179).
- Optional install of Warp and Orca terminal apps (`--install-terminal warp|orca|both`, undone by `--uninstall`). Integrations continue to be preselected if the app is already installed.

### Fixed
- Preflight warning for a missing agent CLI writes to stderr under `--json` so stdout remains valid JSON (#179 PC run).
- `--everything --agents claude` (and others) now refuses before writing anything if the agent's CLI is missing from PATH (#179 PC run).
- `--uninstall` skips the `undo` of commands that had failed to run and only reported `ok: false`, allowing retry logic to complete without hanging (#179 PC run).
- `--adopt --undo` keeps other recorded work (upgrade, opencode1, files, commands) and removes `state.json` only when it is a pure adopt-only run. `--uninstall` preserves an existing `--adopt` record as an adopt-only state, so `--adopt --undo` still works after it (#179 PC run).
- The OpenCode 2 upgrade's DCP step now also pins the `tui.json` and `tui.jsonc` plugin entries if they exist, preventing a `spec-mismatch` health check warning (#307, #179 PC run).
- `--adopt --dry-run` (text and `--json`) now lists what `--yes` will do: which Node the pin goes into, re-registered MCPs, and the npm uninstalls, folders and stopgaps that need a yes. Before, it showed only the inventory rows, so `upgrade ... (Node 22.17.0)` read as an in-place upgrade and the uninstall of that copy was hidden (`--json` adds `apply`) (#179 PC run).
- `--upgrade-agent opencode --undo` after an upgrade that kept an OpenCode 2 installed by hand (the Windows route) restored the 1.x data under the 2.x binary and said both were back; the next `opencode` start would migrate the data again. The undo now puts the opencode1 copy of the 1.x binary back and moves 2.x aside (sha256 checked); when it cannot, it says 2.x stays and to start `opencode1`. A rollback of a failed apply still leaves the hand-installed 2.x as it was. `--adopt` no longer says `nvm not found` when nvm is there but no Node meets the floor (#179 PC run).
- `--upgrade-agent opencode --yes` on Windows: the refusal said to install OpenCode 2 by hand and run it again, but the hand install overwrites the 1.x binary and the rollback removes the run's 1.x copy, so the next run failed with `no OpenCode 1.x binary found`. It now names the order that works: `--opencode1 --yes`, the hand install, then the upgrade. The `opencode1` step error prints on one line, so its `tried:` list is no longer cut (#179 PC run).
- `--adopt` picks the tool Node from the npm copies' pins too: with context-mode installed but no context-mode MCP, the floor was another MCP's (`>=18`), so `--adopt --yes` installed context-mode 2.1.4 on Node 22.17 (`EBADENGINE`, needs `>=24.15.0`). It now reports the `>=24.15.0` floor, installs the pin only into a Node that meets it (also when the drift copy lives on another Node; the same run then offers to remove that copy, with a yes or `--confirm-removals`, since a second `--adopt --yes` is refused while the first is recorded; a copy newer than the pin, or one your own MCP or hook runs on, stays), and with no such Node says to install one with nvm (#179 PC run).
- `--adopt --yes` now installs the context-mode pin when the plan lists the tool Node's copy as `upgrade (drift)`. Before, it did that only when it also rewrote an MCP, so a drift row stayed after every run. `--update` after an adopt-only run now says `only --adopt ran here; install first (--everything --yes)` instead of naming `--migrate`, and the hint before adopt points to the same install. That install now keeps the `adopt` record in state.json, so `--adopt --undo` still works after it (#179 PC run).
- OpenCode session count: the child count timed out after 5 s, so on a large db (7 GB on a real Windows PC, 6 s to count) the backup refused, `--undo` stopped with "the data is not restored", and the message blamed a missing node:sqlite. The timeout is now 10 minutes, a timeout is named as one, and the backup says it copies the db to count (#179 PC run).
- `--upgrade-agent opencode --backup --dry-run` now reports the expected sizes before listing a running `opencode` process as a blocker for apply (#270).
- `--update --dry-run` on a hand-built machine without `state.json` now says `run --adopt --yes first` instead of `not installed` (#270).
- `installOpencode1`: uses a throwaway state dir for the copy validation to avoid writing WAL/migration changes into the frozen layout (#290).
- Final review (#287): the nvm undo removes only exactly `~/.nvm` of the home the state recorded, and keeps it (with a message) when any Node under it holds a global package beyond npm, corepack and the npm tools lean-agents installs, or a Node it did not install. `--uninstall` keeps a failed undo command in `state.json` and does not archive it, so a second `--uninstall` retries it; the archive rename retries a locked file (`renameRetry`). `--uninstall-agent vscode-copilot` resolves the `<lean-node>` placeholder like `--uninstall`. `loadWorkers` re-checks worker names, so a hand-edited `workers.json` cannot make `clean` remove another folder. Tests in `tests/prereqs.test.mjs`, `tests/uninstall-retry.test.mjs`, `tests/parallel.test.mjs`.
- Review 9 fixes (#284): the verify prompt searches for duplicates only after the per-issue yes and with the redacted draft title, never the raw item name (`docs/privacy.md` and `docs/install-with-an-agent.md` match); `tests/real-update.sh` N-1 prints SKIP instead of a vacuous OK when the release pins equal the checkout's; an explicit `--auto-update on` (or the per-category menu, remembered by `--update`) and an exported `DISABLE_AUTOUPDATER` write no self-updater switch, and the install output says when an updater is left off because `--update` owns updates; `--update --undo` keys on "uninstalled or reinstalled since" (the agents.json stamp saved with each upgrade record) so an upgrade of a CLI the user already had stays undoable, and both undo paths use the same filter; a login probe that times out or is killed shows `unknown`, not `needed`; the `lean-update` backup snippet is marked untested on PowerShell 5.1 with a `.js` file fallback; the verify prompt's flags are checked against `--help` (skipped until `--filed-issue` lands with #181 PR3).
- `--update --undo` follow-ups (#282): undo skips upgrade records of agents that are not in `agents.json`, and `--install-agent` / `--uninstall-agent` drop that agent's records (a removed or reinstalled agent was downgraded or brought back); `--update --undo --json` is refused with a clear message; undo with `--no-exec`, or without `--yes` and without a terminal, says "Not done" and exits 1 (`--dry-run` still exits 0); the `--json` apply output masks absolute paths outside the home in `commands[].desc` and `errors`. Tests now run `--update` twice with a stub that reports different versions (the dedupe by `desc` moves no record) and read versions from `core/pins.json`.
- Agent upgrades (#278): the downloaded installer script is removed by a final step that always runs (it stayed behind when an earlier step failed), and `from` keeps a pre-release tag (`2.0.1-beta`, not `2.0.1`). `--yes --json` prints `<outside-home>` for a file outside the home (a `--project` repository) instead of its absolute path.

- DCP health (`--adopt`, `--doctor`) no longer reports a leftover `@latest` cache folder as broken when the config pins an exact version: OpenCode loads only the folder of the spec in config (seen on the work PC, where `@latest` 3.2.1 had been replaced by a 3.1.15 pin).
- Review 7 (#268): (1) `opencode1` now runs on its own copy of the 1.x config (`XDG_CONFIG_HOME=<data>/lean-agents/opencode1/config`, copied from the verified backup's config snapshot without `node_modules`; an empty folder when there was none; an existing copy is never overwritten and `--uninstall` keeps it), so the 2.x keys the upgrade writes never reach 1.x; `real-upgrade-opencode` (`.sh` and `.ps1`) asserts `opencode1 session list` works and, after a full apply, that `opencode1 debug config` shows the 1.x config and not the 2.x one. (3) `--uninstall` is no longer blocked forever by an `applied` upgrade journal: it undoes what the upgrade added (the `opencode1` shim and its PATH block, the managed 2.x config and DCP edits, the same entry undo as `--undo`, roots checked), prints what is removed and what stays (your data, the backup with `RESTORE.md`, the frozen copy, the OpenCode 2 install) and that `--undo` is gone afterwards (the journal is archived; no 1.x restore, no 2.x uninstall, no data restore); a half-done journal (`applying`, `rollback-failed`, ...) still refuses. (4) The nvm undo is only planned when `~/.nvm` did not exist before the run (a Homebrew-nvm user's own tree is never removed; a resumed run keeps ownership of a folder an earlier run created) and still keeps any Node that is not v24; its script runs with the Node that runs `lean.mjs` at undo time (a placeholder resolved by `undoArgv`, nothing stored, no bare `node` on PATH). (5) `--update --dry-run --no-exec` runs no `--version` probe, and an unreadable `agents.json` counts as no owned agents. (6) Windows `opencode1` records the HKCU PATH entry before the registry write, so a kill in between still leaves something `--uninstall` removes, but only when the entry was absent before (an entry the user already had is never recorded or removed). (7) `real-upgrade-opencode.sh` fails, not skips, the `--undo` refusal check when no 2.x process appears.

- CI: `real-opencode-shell` asks the OS for a free port instead of a random one, which hit Windows reserved ranges (`EACCES`) twice on main.
- CI: the macOS legs run in the nightly `ci-latest` run (which opens a version-watch issue on failure) and on manual dispatch instead of on every push to main, where they queued for 20+ minutes for a runner and were cancelled, leaving main red. Pull requests and pushes run the Ubuntu and Windows legs.
- CI: a push to main is no longer cancelled by the next merge, so the macOS and other main-only jobs finish for every merge (only pull request runs are cancelled by a newer push).
- `--everything` no longer fills in default agents and tools when `--migrate` is given, and `install.sh` keeps a global npm prefix that the user set in `.npmrc` instead of forcing `~/.local` (review 6, #253 items 1 and 4).
- `install.ps1 -Uninstall` retries removing the Node.js it installed when a file is still in use, instead of failing on a locked `node.exe` (seen once on main's Windows run).
- `install.sh` uses the Node.js that Homebrew already has, instead of reporting that Node.js is missing when Homebrew exists but is not on `PATH` yet (found by the macOS run on main after #241).
- Review 5 follow-ups (#238): the prerequisites planner's Bun step no longer loses its `undo` and its manual hint to a stray `//` comment; `--probe-plugins` returns a `probe-failed` finding instead of crashing on a broken symlink in the plugin cache, caps the copy at 256 MB, keeps asking until the plugin's command is listed (a first answer can come before plugins register), runs `opencode` through `cmd /c` with the Windows env it needs and ends the tree with `taskkill /T` on Windows; a plugin name with `..` or an absolute path is ignored by the dependency check; the child-env drop warning is once per variable name and tests can reset it; `tests/spike-opencode-side.sh` stops OpenCode's port-based service only in CI (a local run prints what it would do) and the `.ps1` half ends its mock with `taskkill /T`; CI runs `real-dcp-v2` and `spike-opencode-side` on a pull request only when it touches OpenCode code, their tests, `core/pins.json` or `ci.yml` (always on `main`).
- Review 4 follow-ups (#235): a Cursor hook is no longer `managed` because a flag, a URL or quoted text names RTK, GSD or Context Mode (`node my.js --rtk-mode`, `sh -c "echo rtk"`); the child env prints one stderr line naming (never valuing) a variable it dropped; a malformed or prerelease `LEAN_AGENTS_NODE` is ignored or compared by its core instead of giving a `NaN` message; `real-dcp-v2` needs the full `Injected compress summary` line on Linux (Windows: the `summaryLength=` tail after a `Compression #1` line), accepts a repeated `Compression #1` token and ends opencode with `taskkill /T` on Windows before removing its HOME.
- Copilot usage meter on OpenCode 2 refreshes again: the sidebar value is re-read when a turn finishes (`session.execution.succeeded`, at most once per 5 minutes, one `gh api` call, no model request) instead of only at startup and on `/copilot-usage` (#189). Unit-tested with a fake host only: that the event fires on a finished turn and that the host calls the cleanup `setup` returns are **VERIFY** in the real TUI. A failed refresh is caught and one that is already running is not repeated (#235).
- `checkNodeFloor` (`scripts/lean.mjs`): the floor uses the lower of the running Node and `LEAN_AGENTS_NODE`, so the variable can fake a lower version for tests but not a higher one; `--usage` and `--feedback-draft` run below the floor like the other read-only paths. The `--install-agent antigravity` check for an installed `agy` ignores the real `LOCALAPPDATA` when `--home` is a temp folder (#229).
- CI: `real-winget` passes `GITHUB_TOKEN` to the winget bootstrap, meant to avoid the GitHub API rate limit (#166); that `Repair-WinGetPackageManager` honors it is **VERIFY** in CI.
- The child env no longer passes `GIT_CONFIG*`, `GIT_ASKPASS`, `GIT_SSH`, `GIT_SSH_COMMAND`, `GIT_PROXY_COMMAND`, `GIT_EXEC_PATH`, `GIT_EDITOR`, `GIT_PAGER`, `GIT_EXTERNAL_DIFF`, `NPM_CONFIG_SCRIPT_SHELL`, `NODE_PATH` or npm per-registry keys (`//host/:_authToken`), and drops a kept variable whose value has URL userinfo (`://user:pass@`, `://token@`) or starts like a `ghp_`, `github_pat_` or `npm_` token (not `PATH`, the basics or proxy and CA names; proxy URLs may keep their own `user:pass`). `NODE_OPTIONS` passes only when every token is `--use-system-ca`, `--use-openssl-ca`, `--use-bundled-ca`, `--use-env-proxy`, `--max-old-space-size=N` (or `N` as the next token) or `--dns-result-order=X` (or `X` as the next token); `--require`, `--import` and the like drop it (#163).
- `--adopt` review follow-ups (#213): Cursor hook names split Windows backslash paths on every OS; `managed` is matched on the basename of any argument, never a folder (`npx -y context-mode hook cursor` and `env FOO=1 rtk hook cursor` are `managed`; `node /opt/rtk-fork/hook.js` stays `user`); the sqlite child times out after 5 s per candidate; PowerShell `-e` and `-ec` count as encoded payloads; the sqlite note prints `Node <version> --experimental-sqlite` and never a path; Node 23.4+ counts as having `node:sqlite`; `--upgrade-agent` text rows no longer end with `(undefined)`; a copy version with build metadata (`2.1.7+build`) compares by its numeric core instead of NaN (#219).
- `scripts/lean.mjs` checks the `engines.node` floor (22.20) when run directly from a clone: below it, one stderr line names the running Node and the fix (`nvm use`, `install.sh`). `--help`, `--version`, `--doctor`, `--dry-run`, `--upgrade-agent` and `--adopt` without `--yes` keep working; install, uninstall, migrate and `--yes` exit 1 unless `LEAN_AGENTS_ALLOW_OLD_NODE=1` is set (#208).
- Antigravity: an `agy` that is not on PATH is found in the installer folders (`~/.local/bin`; Windows `%LOCALAPPDATA%\agy\bin` and `~/.gemini/bin` (**VERIFY**)) by detection, `--doctor` and `--install-agent`, which run it by that path and never install over it (#211).
- Antigravity `--uninstall` removes only the skill folders lean-agents installed (recorded in state.json or absent before the install); a user skill with the same name, such as `i-have-adhd`, is kept and never overwritten (#148).
- `--install-agent antigravity` on macOS says the Homebrew cask cannot be pinned or verified and asks before installing it; #147 stays open (**VERIFY** pin by tarball).
- `--adopt` compares a pre-release npm copy (`2.1.7-beta.1`) by its numeric core and sorts it below its release: against pin `2.1.7` it is `drift`, against `2.1.8` it is `newer`, and an equal version stays unflagged. Before, the pre-release read as equal to the pin (#204).
- `--adopt` names a Cursor hook written as shell syntax (GSD's `$(for n in ...) ~/.cursor/hooks/gsd-cursor-<event>.js` loop) after the first script it runs, so it reads `sessionStart:gsd-cursor-session-start.js` instead of `sessionStart:$(for n in`; a shell command with no script reads `<event>:shell`. A second Cursor hook with the same event and name gets `#2`, a third `#3`, for shell and non-shell commands alike (#202).
- `--upgrade-agent opencode` text rows end with the item's file (home-relative), as `--adopt` rows do, so the two `@tarquinen/opencode-dcp@latest` rows (`opencode.jsonc` and `tui.json`) no longer read as a duplicate (#203).
- `--adopt` and `--upgrade-agent` count OpenCode sessions even when the engine runs on a Node without `node:sqlite` (22.12 and older): the count runs on the same read-only copy in a child process, first on the tool Node (22.13+ or 24.x), then on the engine's Node with `--experimental-sqlite`. When both fail, the note says which were tried (#201).
- `--adopt` lists the hooks in `~/.cursor/hooks.json` (one item per event and hook, owner `managed` only with the lean-agents mark, action `keep`, nothing written). A PowerShell `-EncodedCommand` hook shows as `<event>:powershell` and its payload is never printed; Orca's status hook is noted (#175).
- `--adopt` flags a skill one client reads from two folders (OpenCode: `~/.claude/skills` and `~/.agents/skills`; Cursor and Copilot: their own folder and `~/.agents/skills`) as `duplicate`, also when the copies are links to one folder, which the Skills CLI makes and `--adopt` used to hide. Each row names the clients, each folder's short hash (identical or differs) and the fix (keep one folder, delete the other after a backup); `~/.cursor/skills` and `~/.claude/skills` alone are not flagged, and a link target is never auto-deleted (#176).
- `--adopt` marks a Cursor hook `managed` when its command matches the RTK, Context Mode or GSD name, as the Claude hooks already do, so RTK and GSD hooks in `~/.cursor/hooks.json` read `managed` too. The encoded PowerShell (Orca) hook stays `user` (#199).
- `--adopt`: a pinned npm copy newer than the pin is `newer` and kept (not `drift` and `upgrade`); a duplicate copy under a Node below the tool's floor is `below-floor` and removed; each text row ends with its source file, so the same plugin in the server config and `tui.json` reads as two needed entries (#174).
- `--upgrade-agent opencode`: the `api.command` reason is given only to plugin files that use `api.command` (others say the 2.x plugin API is not proven), `plugins/package.json` and `node_modules` are not listed as plugins, local `tui.json` plugins are named `<folder>/tui.js` instead of `file:tui.js`, and `permission` and `experimental` get a specific **VERIFY** reason (#173).
- The lifecycle test builds the opencode-v2 and copilot-cli version checks from `core/pins.json`, so a pin bump no longer fails CI (#184).
- `install.sh` and `install.ps1` no longer delete a git clone in the install folder that holds work not on its remote: they stop and tell you to move it when it has local changes, no upstream, unpushed commits, a stash or more than one local branch, or when `LEAN_AGENTS_SRC` points at a clone (#156).
- The engine saves `state.json` after writing files and before and after each command, so a write error or an interrupted or failing command no longer leaves files that `--uninstall` cannot undo (#158).
- `--uninstall` removes only what lean-agents created: the Linux and Windows Bun undo deletes `~/.bun/bin/bun` (`bun.exe`) and then its dirs only if empty, so your Bun cache and global packages stay; the OpenCode vendor undo re-derives the checkout path from your home at undo time and refuses a symlink, an edited `state.json` path or anything outside the home (#157).
- `--doctor` (text and `--json`) and the install preview print only `set` / `not set` for proxy and CA variables, so internal proxy hosts, ports and CA paths no longer reach stdout; `NO_PROXY` also reports whether the loopback entries are present (#172).
- The proxy test checks the proxy host and port (`127.0.0.1:3128`) on disk instead of the bare port `3128`, so a temp path or timestamp that contains `3128` no longer fails it (#205).
- DCP on OpenCode: a DCP plugin entry you already have (`@tarquinen/opencode-dcp@latest`, a bare name or your own version pin) is kept as it is ("kept your values for: plugin"); lean-agents no longer appends its pinned entry next to it, which loaded two DCP copies (#212).
- The `--upgrade-agent opencode` dry run says first that OpenCode 2 migrates your sessions the first time it starts, and how to keep a 1.x copy (`--backup --yes`) and go back (`--undo --yes`).
- macOS and Linux: `--everything` adds one marked PATH block to your shell rc file (`~/.zshrc`, `~/.bashrc`, `~/.bash_profile` or `~/.profile`) for the folders it installs into that are not on PATH yet, so a new terminal finds claude, opencode, rtk, uvx and context-mode; `--uninstall` removes it (#335).
- The OpenCode 2 installer is pinned to an upstream commit (`raw.githubusercontent.com/anomalyco/opencode/<sha>/install`) instead of `opencode.ai/v2/install`, whose content changes with every upstream edit and broke the SHA-256 check on 2026-11-20. The pinned file is the same one checked before.
- `--upgrade-agent opencode` on macOS and Linux no longer breaks your shell: the `opencode1` PATH block in `~/.zshrc` / `~/.bashrc` / `~/.profile` used `<!-- -->` markers, a syntax error in bash and zsh. It now uses `# lean-agents:opencode1:start` / `:end`, and `--uninstall` removes only that block.
- `--adopt` no longer lists skill copies that are links to one folder as plan steps (`--yes` leaves them alone); it lists them once under "Fix by hand: remove the extra link" (#226).
- The OpenCode 1.x session backup checks again, just before it finishes, that OpenCode is not running; if OpenCode started during the copy, the backup fails and leaves nothing behind (#253).
- `--everything` on Linux without Homebrew installs RTK from its pinned release tarball into `~/.local/bin` (SHA-256 checked, undone by `--uninstall`) instead of asking you to install it by hand (#308).
- `--everything` on Linux finds the uv and uvx it just installed in `~/.local/bin`. `install.ps1` no longer replaces the session PATH when winget fails to install Node.js, which hid winget from the engine (uv and RTK became manual steps) (#308).
- `--everything` on a fresh machine: a tool it reported missing at plan time (uvx) counts as present once the prerequisites installed it, and is not installed a second time (winget failed on that); after a failed agent CLI install only that CLI's own steps are skipped; on Windows Node 24 installs through the nvm-windows it just set up, and OpenCode 2 installs into the home lean-agents configures, also when the same run installs the Git it needs (#308).
- `--everything` on Windows: the tools winget just installed (uv, RTK, jq, Git) work in the same run; before, only a new terminal found them (#308). This also covers an overridden USERPROFILE and Git installed under Program Files from an elevated shell.
- `--everything` on Linux installs git and unzip with apt-get (`sudo -E` unless root, so a proxy still works) when they are missing, and Windows installs Git with winget; `--uninstall` removes them again (#308).
- The daily `ci-latest` run re-hashes the installer scripts pinned at a fixed URL (Claude Code, Antigravity, the macOS and Linux Cursor script); when one changed, its pin-bump PR carries the new SHA-256, so a Cursor release no longer leaves `real-cursor` red until someone re-pins by hand (#245).
- `--upgrade-agent opencode --dry-run` reports the verified backup the apply will use, instead of `backup: null` (#297).
- `--upgrade-agent opencode` with `--home` pointing elsewhere no longer runs the real `opencode --version` (it wrote logs); the report says `not probed (--home)` (#226).
- `--everything` installs the Claude Code and OpenCode 2 CLIs it configures when they are missing (the same pinned install as `--install-agent`, undone by `--uninstall-agent`), so one command works on a fresh machine (#308, #179).
- `--uninstall` removes the empty folders lean-agents created; a folder that holds anything else stays (#223).
- OpenCode 2: lean-agents no longer installs the RTK plugin, which rtk writes for the 1.x plugin API and OpenCode 2 refuses to load (#179). Installs from before keep the step on record, so `--uninstall` still removes the plugin; to drop it now, run `rtk init -g --opencode --uninstall`, then run the lean-agents install again (that command also removes RTK's Claude Code hook).
- Windows: when Bun is in `~\.bun\bin` but not on PATH, lean-agents now puts that folder on the user PATH (`--uninstall` takes it off again) instead of only warning (#179). An entry with a trailing backslash counts as the same folder.
- `--uninstall` on Windows waits for the Orca uninstaller to finish (it relaunches itself and returned at once, so the Orca folder could still be there).
- `--dry-run` and `--update --dry-run` mark an install that is already there (the Orca or Warp app, a vendor checkout) as "already there, skipped" instead of listing its install commands; the real run already skipped it (#179).
- `--doctor` checks Context Mode on the Node lean-agents installed it on, not on PATH (#179 PC run).
- `--doctor` shows why `codeburn runs` / `autoskills runs` failed, with a hint for a broken npx cache entry (#179 PC run).
- `--upgrade-agent opencode` no longer copies local plugin file paths from the 1.x `plugin` list into 2.x `plugins[]`; they are listed as manual (#179 PC run).
- `--install-agent claude` on Windows adds `~\.local\bin` to the user PATH (the upstream installer only prints a note), and `--uninstall-agent claude` removes it (#179 PC run).
- Claude Code installer pin refreshed after an upstream change to install.sh.
- `--uninstall` still tries the undo of a command that had failed (`ok: false`), but its failure no longer keeps the record, so a half install can be uninstalled (#179 PC run).
- On Windows with Node older than 24.20, a skills install or removal that finished no longer counts as failed when Node crashes on exit (nodejs/node#56645), so `--uninstall` can complete (#179 PC run).

### Changed

- `--no-exec` and `--probe-plugins` are in `--help` and README EN and ES; `tests/flag-docs.test.mjs` fails when a flag the engine parses is missing from any of them (#287). `--skip-agents` and `--no-admin` still do nothing but now print a deprecation warning; they go in the next release.
- README paste block (EN and ES) adds one line: if the agent cannot run terminal commands, it prints them for you.
- CI (CI-1, from a timing analysis of PR runs on 2026-11-18): on pull requests `test` and `package` skip macOS, and the Windows legs of `real-orca-opencode-v1`, `real-bun`, `real-tool-node` and `real-adopt` are skipped; push to main, tags, manual and nightly runs keep them. Required checks are unchanged. New `scripts/ci-timing.mjs` prints median/p90, last job and queue waits of recent PR runs.
- The `--adopt` text report now prints every hook row and a `(note)`; linked skill copies are never auto-deleted and print a detail line (#213).
- Cursor installer pin moves to the 2026-11-18 script (sha256 `dcb95f1b…51e4`, CLI 2026.11.17-f532c45), re-checked as text, not run (#218).
- Release gate: `release.yml` stops before building anything when `docs/audit-<version>.md` is missing or an issue labeled `audit` is still open, so no release ships half audited. Audit findings of medium or higher get the new `audit` label.
- The Cursor CLI installer pin moves to `cursor.com/install` as of 2026-11-13 (reviewed: one download from `downloads.cursor.com`, no sudo or eval), which fixes the `real-cursor` sha256 mismatch (#193).

### Docs

- Fresh machine (#179, PR7): README (EN and ES) section "Fresh Mac or Windows PC (`--everything`)" with what it plans, what it asks, a five-line proxy and corporate-PC checklist and how to undo; `docs/fresh-machine.md` walkthrough for macOS and Windows; `docs/compatibility.md` rows; test `tests/fresh-machine-docs.test.mjs` checks every `--flag` in them against `--help`. Nothing here was run on a bare machine by the owner yet: those parts stay **VERIFY**.
- Isolation proof for `opencode1` (#80, part 2): `spike-opencode-side` runs on pull requests (Linux and Windows) and shows that OpenCode 1.19 started with `XDG_DATA_HOME` and `XDG_STATE_HOME` on a frozen copy leaves the live data, state and config dirs byte-identical and stores the new session in the copy; `OPENCODE_DB` + `OPENCODE_CONFIG_DIR` does not isolate (logs, locks and `storage/` stay live), `XDG_CONFIG_HOME` hides the `gh` login from MCP children, and `opencode debug config` on 2.x migrates the db while `--version` does not. Recorded in `docs/compatibility.md`. The native PowerShell leg counts sessions the way the engine does (`node:sqlite` on a copy of `opencode.db`), not by parsing `session list --format json`, which was unreliable on Windows PowerShell 5.1.
- Adds CI job `real-dcp-v2` (ubuntu, windows; `tests/real-dcp-v2.sh`) checks that the pinned DCP loads on the real OpenCode 2.2.5 (`dcp-compress` in `GET /api/command`) and prunes once after its 220K max-limit nudge, using a mock LLM that reports 250K prompt tokens (#80 part 2). `tests/fixtures/mock-llm.mjs` gained `MOCK_LLM_PROMPT_TOKENS` and `MOCK_LLM_COMPRESS`. lean-agents still installs DCP on OpenCode 1.x only.
- Versions: README (EN and ES), `docs/ROADMAP.md` and the spec name 0.8.0 as the latest release (#161). The npm item on the README roadmap is ticked; "Later: 1.0.0" lists #179 to #182.
- `docs/SECURITY-REVIEW.md` pin table names every key in `core/pins.json`; `tests/security-review-pins.test.mjs` fails when a key is missing (#155).
- Bootstrap limit (#162): `SHA256SUMS` comes from the same release as the tarball, so the release check catches corruption, not a tampered release; `docs/compatibility.md` says so and lists attestation and npm provenance as **VERIFY** fixes. The Cursor installer's tarball has no checksum check (#206, **VERIFY** upstream).
- `docs/compatibility.md` records the repo setting "Allow GitHub Actions to create and approve pull requests" (on, checked 2026-11-18) and PR #210's `action_required` run and dispatch workaround (#165). It records the 0.8.0 release run's sigstore log entry (logIndex 3845258591) and that OIDC publishing is unproven until a release uses it (#160).
- `docs/compatibility.md`: the `lean-update` tag `v0.7.0` exists, and its tagged `skills add` form was checked in a throwaway HOME (#168).
- README (EN and ES): an "All flags" table covers every flag in `--help`, `--home` included (#167).
- Install docs (README, `docs/install-with-an-agent.md`, `skills/lean-update/SKILL.md`) use `npx lean-agents@latest` first and state Node.js 22.20+; Context Mode 2 and GSD Core need Node.js 24 via nvm. The bootstraps moved to a fallback section, and the `LEAN_AGENTS_VERSION` example is 0.8.0 (#178).

### Fixed

- Pin-bump PRs no longer fail the agent-lifecycle test: it builds the claude-code version check from `core/pins.json` instead of a hardcoded version (#159).

## [0.8.0] - 2026-11-12

### Added

- `--install-agent claude` on Windows (#179 PC run): uses the pinned Windows `bootstrap.ps1`, registers `.local\bin\claude.exe` and its folders, and tracks whether it added the HKCU `Path` entry to remove it on `--uninstall`.
- Orca status for OpenCode 1.x on Windows (#78): with Orca selected, the installer writes the owned file `~/.config/opencode/plugins/lean-orca-status-shim.js` so Orca's status plugin runs in OpenCode 1.19's TUI worker (`--uninstall` removes it). Not reproduced in CI (new `real-orca-opencode-v1` job), so it rests on the work-PC report; details in `docs/compatibility.md`.
- `--doctor` and the post-install checklist: restart Orca after changing `NO_PROXY` (Windows with a proxy), and the `~/.orca/keybindings.json` rebind that frees Ctrl+P for OpenCode (#78; never applied automatically).
- `--upgrade-agent opencode` dry run and `--json` (#80, PR A): classifies the OpenCode 1.x config (the `--adopt` inventory plus `agent`, `compaction`, `autoupdate`, `disabled_providers`, `keybinds`, agent/command folders) as managed, user-translatable (one row of the translation table, with source) or user-manual (with reason); changes nothing, prints key names only. Apply and `--undo` answer "not in this release yet". New opt-in `lean-migrate` skill (`--tools lean-migrate`).
- `--adopt --yes`, `--adopt --undo`, `--keep-backup`, `--confirm-removals` (#106, #132; session 106, PR C): applies the `--adopt` plan. Backs up each file it edits (and each folder it deletes) to `~/.config/lean-agents/adopt-<time>/` (owner-only), re-registers managed MCPs as `<tool Node> <entry>` (new `remove` mode in the `json` action for stale keys; `core/mcp.json` `legacy` gains the symlink and absolute `npx`/`node` shapes), installs the pin into the tool Node's prefix, then verifies (each MCP answers `initialize`, your own files and the OpenCode session count are unchanged, `--doctor` passes) and undoes itself on a failure. Old npm copies, a duplicate skill folder (the `~/.agents/skills` copy, only when Cursor and Copilot are absent) and hand-made stopgaps whose managed replacement is installed are removed only after a yes (menu or `--confirm-removals`), each backed up first. `--adopt --undo` restores bytes when the file still matches what we wrote, else reverts only our keys. New CI job `real-adopt` (ubuntu, windows). `probeInitialize` moved into `scripts/lib/inventory.mjs`.
- `--adopt` dry run and `--adopt --json` (#106, #132; session 106, PR B): inventories a hand-built machine (MCP servers of every client, Claude hooks and `enabledPlugins`, OpenCode `plugin`/`plugins`, `tui.json` plugins and the `plugins/` folder, skills, pinned npm copies under each nvm Node), classifies each item as managed, user, stale, duplicate, drift or wrong-node, and prints the planned action (keep, upgrade, remove, reinstall, ask) plus the Node the tools should use and the OpenCode session count (read from a copy of the database with `node:sqlite`, never the live file). Known hand-made stopgaps (the `copilot-usage` script and TUI plugin, the Orca status shim) are listed with the managed item that replaces them. Changes nothing; env and header values are never read. `--undo`, `--keep-backup` and `--confirm-removals` are parsed and rejected until the apply release. New `scripts/lib/adopt.mjs`, `tests/adopt.test.mjs`, `tests/fixtures/handbuilt.mjs`; `real-tool-node` seeds the fixture with real nvm on ubuntu and windows and checks the report and that the HOME tree hash is unchanged.
- `--migrate` to and from Antigravity (#80, PR D): `antigravity` is a source and a target at user scope (`~/.gemini/config/{rules,agents,skills,mcp_config.json}`); rules go to `rules/migrated-rules.md`, agents are rendered with the Antigravity adapter, MCP env and header values are never written. `--project` with Antigravity is refused (paths unverified). The `real-migrate` job now installs `agy` and reads migrated agents and MCP servers back with it, and migrates from Antigravity into Claude Code and OpenCode 2.
- `--install-agent a,b` / `--uninstall-agent a,b` (#80, PR C): opt-in install of Claude Code, OpenCode 2, Copilot CLI, Cursor CLI or the Antigravity CLI from the pinned installer (url + SHA256 now in `core/pins.json`, checked by `verify-sha256.mjs` before the script runs; `scripts/ci-download.sh` falls back to it) and an undo that deletes only the files recorded at install whose SHA256 still matches (`npm uninstall -g` for Copilot CLI), never `opencode uninstall`. Plan first, `--yes` or a question before anything runs; an agent not installed by lean-agents is left alone; OpenCode 1.x is never installed (#79). New `scripts/lib/agent-lifecycle.mjs`, `tests/agent-lifecycle.test.mjs`, `tests/real-agent-lifecycle.mjs`, run by the real-claude, real-opencode, real-copilot(-windows), real-cursor and real-antigravity jobs. Windows routes for Claude, OpenCode 2, Cursor and Antigravity are VERIFY (see `docs/compatibility.md`).
- `--doctor` shows the Node per tool and duplicate skills (#104 points 4-5, #132; session 106, PR A of `--adopt`): one `node for <client> mcp <name>` row for every registered MCP command that runs a pinned npm tool (absolute node, nvm link, bare `node`/`npx`, absolute `npx`), an `error` when that Node is below the tool's `engines.node`, and one `duplicate skill <name>` row for a skill found in two folders one agent reads (same or different content; no winner is claimed). `--doctor --json` adds `nodes` and `skills`. Read-only: nothing is changed or removed, and env and args are never printed. New `scripts/lib/inventory.mjs`; `real-tool-node` checks a symlink-launched MCP, an absolute one and a duplicate skill with real nvm on ubuntu and windows. `docs/manual-install.md` has the one-Node-per-tool and one-folder-per-skill rules.
- Code navigation evaluation (#130): `tests/bench-code-nav.mjs` and the manual-only `bench-code-nav` workflow compare codebase-memory-mcp with Serena over MCP stdio on ubuntu, macOS and Windows (result bytes as a token proxy, answer checks, index time and size, uninstall leftovers). Result in `docs/research/code-nav-2026-11.md`: keep Serena. Nothing installed for users changes.
- Multi-agent coordinator workflow (#60): `docs/agent-workflow.md` (roles, plan-first session prompts, model tiers, at most two workers, sandbox-first CI fixes, one-at-a-time merges, limit recovery) and an opt-in `coordinate` skill (`--tools coordinate`, never in `--all-tools`, removed by `--uninstall`) that ships a session-prompt template and `coord-watch.sh`, a bash watcher that exits with why a worker needs you (plan written, PR URL, question, limit, error, turn ended) from a transcript file or a terminal read command. New `real-coord-watch` CI job (ubuntu, macos).
- Git Bash as OpenCode's default shell on Windows (#124 follow-up): `--shell default|git-bash` (default `git-bash`). When Git Bash is found, OpenCode's `shell` key is set to its absolute `bash.exe` path through the usual `setIfAbsent` json edit, so a `shell` you already set is never overwritten; `--shell default` opts out; `--uninstall` removes it. Proven with a real OpenCode binary on `windows-latest` for both majors (1.19.0 and 2.2.5) in the new `real-opencode-shell` CI job: a local mock OpenAI-compatible LLM (`tests/fixtures/mock-llm.mjs`) drives one bash/shell tool call with no login and no paid model, and for the Git Bash case the job runs the real installer (not a hand-written config) and checks its own output. See `docs/compatibility.md` for the evidence (job IDs, date).
- Copilot credits, follow-up (#123): the OpenCode 2.x sidebar box and `/copilot-usage` toast are now proven on the real 2.x TUI (new `real-usage-v2` CI job, pseudo-terminal, fake `gh`). 2.x has a different TUI plugin API (`Plugin.define` with `setup(context)`, `context.ui.slot`, `context.keymap.layer`), so `plugins/lean-copilot-usage/tui.js` now exports both the 1.x and the 2.x entry points; on 2.x the plugin folder is discovered by itself, so no `tui.json` entry is written there (the 0.7.0 file and entry did not load on 2.x). New Claude Code status line: with `copilot-usage` selected, `~/.claude/lean-copilot-usage-statusline.mjs` (owned, built from the `--usage` formatter, `gh` called at most once per 5 minutes, nothing under `--outbound off`) is registered as `statusLine` only if you have none; `--uninstall` removes it only while the value is still ours. Cursor, Copilot CLI, VS Code and Antigravity: see `docs/compatibility.md` (Copilot CLI and Antigravity document a status line command, not wired yet).

### Fixed

- `--adopt` safety (pre-release audit): a Claude hook named after an inline `VAR=value` prefix no longer prints that value; `--adopt --undo` keeps the backup (and exits non-zero) when a removed folder exists again; apply and undo skip a folder or file reached through a symlink or outside HOME.
- README: Context Mode row for OpenCode 1.x/2.x and the "no admin rights" line now match what the installer does.

## [0.7.0] - 2026-11-12

### Added

- Windows shell notice (#124): the install summary and `--doctor` say whether Git Bash was found, and when it is missing, that RTK rewrites and bash-style commands fail or fall back, output is not compressed (more tokens) and the rules' POSIX examples do not apply, with `winget install Git.Git` as the fix. Nothing is shown off Windows. Setting OpenCode's `shell` to Git Bash is not done yet: upstream behaviour on Windows is unproven (`docs/compatibility.md`).

### Changed

- README (#126): the agent prompt comes first, then the release bootstrap, "What's new" and the update prompt, with a new banner and agent row; the feature overview moved below Details. EN and ES.
- Install from a verified release, and from npm (#65, #46; S1, S2, S3, N4): `install.sh` and `install.ps1` download the latest release's `lean-agents-<version>.tgz`, check its SHA256 against the release's `SHA256SUMS`, and only then extract it to `~/.config/lean-agents/src` (dependencies are bundled from `package-lock.json`, so there is no `npm ci` and a changed lockfile always reinstalls). The old git clone there is replaced; a folder that is not a lean-agents install is refused. A `scripts/lean.mjs` in the current directory never runs when the script is piped into bash. With an install in place, `--dry-run`, `--doctor` and `--uninstall` (without `--update`) use no network; a `--dry-run` without an install runs from a temp folder and leaves HOME untouched. The package is ready for `npx lean-agents@latest` (`files`, bundled dependencies, `repository`); `release.yml` builds the tarball and `SHA256SUMS` and, once the owner enables it, publishes to npm with provenance. `lean-agents --version` prints the version. New `package` CI job (ubuntu, macos, windows: `npx` from the packed tarball, dry run, install, `--doctor`, `--uninstall`) and `real-bootstrap.sh` / `.ps1`.
- **Breaking:** `LEAN_AGENTS_REPO` and `LEAN_AGENTS_REF` are removed. `LEAN_AGENTS_VERSION=<x.y.z>` pins a release; `LEAN_AGENTS_DIST=<folder or https url>` reads the release files from there (prints a warning). The bootstrap URLs are now `https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh` and `install.ps1` (they work after the first release); the `raw.githubusercontent.com/.../main/` URLs are no longer documented.
- Tools run on a matching Node (#44, #104 points 1 to 3): `core/pins.json` records `node` (the `engines.node` range) for each npm pin, `verify-pins` checks it and the pin-bump PR shows `Node from → to` with `raised` and `above lean floor` flags. When the active Node fails a range, Context Mode and GSD Core run on the lowest installed nvm Node that fits, or `nvm install <major>` (your default Node alias stays), and are registered with that Node's absolute path (`npm i -g --prefix`, `<node> .../context-mode/cli.mjs server`); a rerun, a user-edited entry and `--uninstall` behave as before, and a Node lean-agents installed is kept with a `nvm uninstall` hint. nvm commands run without `npm_config_prefix`, which nvm refuses. On Claude Code Context Mode becomes an MCP server on that Node (hooks and skills of the plugin are lost, one line says so). Without nvm the tool is skipped with `<tool> needs Node <range>, found <version>: skipped. Install nvm or Node <major.minor>+, then run --update.` nvm-windows reuses an installed Node and never installs one (VERIFY). New `real-tool-node` CI job (ubuntu, windows).
- Pin hold (#50, #51, #52, #97 to #102): a pin with `"hold": "<reason>"` in `core/pins.json` is skipped by the pin-bump PR and logged as `held: <key> <version> (<reason>)`. `opencode-v1` is held at 1.19.0 for the work PC.
- Downloaded code is pinned and verified (#64, #66, #75; N2, N3, N6, S5, S7, W4): Serena runs from a commit SHA, skill repos install from a commit SHA, the Claude plugins (Context Mode, Ponytail, i-have-adhd) from a tag (Claude rejects a SHA there), and the ponytail and Warp OpenCode plugins from a pinned npm version. `core/pins.json` carries `sha` and npm `integrity`; `scripts/verify-pins.mjs` (in `lint`) checks both against upstream. Bun on Linux and Windows is the pinned release zip, SHA256 checked before it is extracted. CI downloads installers to a file, checks SHA256 and only then runs them (`tests/ci-downloads.json`); OpenCode 2 is pinned (`opencode-v2`); a `lint` step fails on `curl | bash` and `irm | iex`. `warpdotdev/claude-code-warp` has no tags and stays unpinned. An OpenCode plugin entry lean-agents wrote earlier without a version (`context-mode`, `@dietrichgebert/ponytail`, `@warp-dot-dev/opencode-warp`) is replaced in place by the pinned one on the next run; a version you chose yourself is kept and no second entry is added (`arrayAdd` takes a `legacy` list).
- Pinned OpenCode plugins move to the new pin on rerun (#116): a pinned entry lean-agents wrote earlier (recorded in `state.json`) is replaced in place by the new pin; a version you typed stays.
- One update channel (#108): the pin-bump PR from a green `ci-latest` run is the only way upstream versions reach `core/pins.json`. The `version-watch` workflow is removed, so no per-tool update issues open; `scripts/version-watch.mjs` stays because other scripts import it.
- Workflow tokens are least-privilege (#70, W2, W3): every `actions/checkout` sets `persist-credentials: false` and a `lint` step fails when one does not. `release.yml` builds and tests with `contents: read` and uploads `dist/`; a separate `publish` job holds `contents: write`, runs no repo code, and only downloads the artifact and runs `gh release create`. The pin-bump job pushes with the token in that step's env only.
- macOS real-* legs (Copilot CLI, Antigravity, VS Code, Skills CLI undo) run on push to main, the daily `ci-latest` and manual runs, not on pull requests (#56): every PR run started five macOS jobs at once and some never got a runner. `test (macos-latest)` still runs on PRs.
- Governance files (#73, H5-H7): `SECURITY.md` lists supported versions (latest minor only) and a 7-day acknowledgement time; the PR template carries the CHANGELOG, README EN/ES, `docs/compatibility.md`, `npm test` and real-binary checks; `.github/CODEOWNERS` names the owner. Requiring Code Owner review is an owner setting, documented in `docs/branch-protection.md`.
- Secret scan covers main (#91): a push runs the gitleaks CLI (v8.30.1, SHA-256 checked) on the commits it brings in, and a weekly run scans the full history. The gitleaks action stays for pull requests; on main it scanned 0 commits because it skips merge commits.
- The engine never writes through symlinks or outside home and the project (#68, S8, S10, S17): `plan()` skips a symlinked target or a real parent outside the roots with a note, `apply()` throws if one slips through, `--uninstall` leaves such paths, and the `managed by lean-agents` mark counts only in a file's first 10 lines.
- Backups and `state.json` are owner-only, `0600` files in `0700` directories (#68, S9). `--uninstall` asks "Delete backups in <dir>?" (default no; `--yes` keeps them).
- `redactText` moved to `scripts/lib/redact.mjs` and scrubs more (#67, S11-S14): `AIza`, `hf_`, `sk_live_`/`sk_test_`/`rk_live_`, `ya29.`, JWT and AWS secret keys; `key=value` and `Authorization: Basic|Bearer|Token`; the value of every secret-named environment variable; `/root/`, `/var/folders/`, `/private/var/`, `C:/Users/<user>` and the host name. Proxy and CA lines in `--doctor` and the install plan drop userinfo and query strings and show the home as `~` (S15).
- Every command lean-agents runs gets an environment allowlist instead of your whole environment (#74, S6): `GH_TOKEN`, API keys and cloud credentials stay behind. The list is in `docs/privacy.md`; names that look like secrets are dropped even when allowed.
- `CONTRIBUTING.md` has a "Development" section (Node 22.20+, `npm ci`, `npm test`, shellcheck, privacy check, safe dry run), the adapter path (`scripts/lib/adapters/*.mjs`, not `agents/`), and a "Proposing a tool" section linked from `tools/README.md` (#71).
- `--doctor` honors the network preset (#72, N7, N8): child commands get `DO_NOT_TRACK` and friends under telemetry off, and `mcp list` (which starts Serena and Playwright) is skipped with one `skipped` row when outbound is off. `tests/doctor-network.test.mjs`.
- Every third-party GitHub Action is pinned to a full commit SHA with a `# vX.Y.Z` comment (#69). Dependabot (`.github/dependabot.yml`) opens weekly update PRs for npm and actions. A `lint` step fails on any new tag-only `uses:` line.
- README is a 1-minute read (#58): positioning line, one install command, demo GIF, a support matrix (agent × macOS/Linux/Windows × rules, subagents, MCP tools × CI job; cells without a real-binary job say VERIFY), an at-a-glance list and a diagram, all above a Details divider. Everything else moved below it; README.es.md mirrors it.
- `scripts/check-readme.mjs` also fails on a hero over 80 lines, an image without alt text or over 5 MB, and EN/ES image-count drift. It runs in the `lint` job and in the release workflow.
- Privacy presets match `docs/privacy.md` (#63): new "What each preset does NOT block" section (install downloads, chosen tools); `--network off` or `--outbound off` drops the research agent's web tools in Claude Code, Copilot CLI and VS Code Copilot; the Orca row mentions the Windows user env var.

### Added

- Copilot credits in OpenCode (#123): optional tool `copilot-usage` (in `--all-tools`, needs `gh`, skipped with a note under `--outbound off`). On OpenCode 1.x and 2.x it installs the owned file `plugins/lean-copilot-usage/tui.js` and a `tui.json` `plugin` entry: a sidebar box with credits spent and left, % left and the reset date, plus a `/copilot-usage` palette command and toast. It reads `gh api copilot_internal/user` and never makes a model request, so it costs no premium request. `--uninstall` removes both. New `--usage` flag prints `<left> of <total> credits left (P%), about $X of $Y, resets YYYY-MM-DD` (`Unlimited premium requests`, or `unavailable` with exit 0 when `gh` fails, never zero; under `--outbound off` it prints a skip note and makes no call). Dollars assume $0.01 per credit, an estimate. Sidebar on 2.x and the 2.x command registration are VERIFY.
- OpenCode 1.x guard (#79): `--doctor` (text and `--json`) says "OpenCode 1.x: supported; lean-agents will not upgrade it"; `tests/opencode-guard.test.mjs` fails if an install, `--update`, `--migrate` or `lean-update` plan installs or upgrades OpenCode; the `lean-update` skill leaves an OpenCode 2 upgrade to the user and tells them to back up `opencode.db` and config first; "Staying on OpenCode 1.x" in `docs/compatibility.md` (data folder, backup; Windows path still **VERIFY**).
- `docs/checkpoints/0.7.0.md`: first architecture checkpoint (#59). It recommends keep, change or spike on the installer's form, the script-plus-agent split, what to stop, the numbers, and the 0.7.0 scope.
- Issue forms for bug, feature, update finding and agent support; blank issues are off and vulnerabilities point to `SECURITY.md`. The bug and update-finding forms list the fields the opt-in feedback flow fills (os, version, agents, command, error).
- `scripts/labels.sh`: idempotent label set (`type:`, `priority:`, `area:`); it renames GitHub's default `bug`, `documentation` and `enhancement` so existing issues keep them.
- `docs/audit-2026-11.md`: repo audit (README, security, network and privacy, repo health), and a "Before each release" checklist in `docs/SPEC.md`.
- `lean-update` skill, installed for every agent through the Skills CLI at the release tag (`lean-update` pin). It reads the latest release's `core/pins.json` and CHANGELOG, detects what is installed (also for hand installs without `state.json`), runs `--update --dry-run --json`, shows a table, asks, backs up only what changes in one temp folder, runs the script, reads `--doctor --json` back and deletes the backup (#45).
- `docs/manual-install.md` sections 6 (read-only detection command per tool) and 7 (backup snippet); a test runs every detection command with no writes.
- `--update` prints `tool: old -> new` and installs again the tools whose pin moved (Context Mode, MCP servers, the i-have-adhd checkout), recording each command once; `--doctor --json` and `--update --dry-run --json` list `behind` (#45).
- `--feedback-draft --feedback-kind update` drafts an "Update finding" issue with the same redaction and strict/off gate.
- The daily green `ci-latest` run opens one `pin-bump/<date>` PR (newest stable versions at least 14 days old) and dispatches `ci.yml` on its branch; a human merges (#45). `ci.yml` gained `workflow_dispatch`.
- CI job `real-update`: old pins in a throwaway HOME, `--update`, new versions, nothing behind, `--uninstall` leaves nothing.

### Changed

- The daily version watch also labels its issues `type: update`.

### Fixed

- `--migrate` treats a rules file as lean-agents' own only when `managed by lean-agents` is in its first 10 lines, the same rule as the installer; a user file that mentions it further down is migrated (#93).
- The i-have-adhd step finds the skill where `skills` 1.8 installs it for Antigravity (`~/.gemini/config/skills/i-have-adhd`), which `ci-latest` with `skills@1.8` needs (it failed with "i-have-adhd skill not found"); the 1.7.4 paths work as before (#112).
- Context Mode MCP starts (#107): the command in `core/mcp.json` now ends with `server`, as 2.1.4 requires. A rerun replaces the old lean-agents entry (`npx -y context-mode@<version>`, any version) in OpenCode 2, Cursor and VS Code configs; an entry you edited stays as it is, and `--uninstall` removes the entry lean-agents wrote. `tests/real-opencode.sh` sends `initialize` to the registered command.
- Windows: the Orca telemetry reminder shows on a real-home run unless `DO_NOT_TRACK` or `ORCA_TELEMETRY_DISABLED` is already set in the user or machine env; it was always hidden (#76).

## [0.6.0] - 2026-11-06

0.5.1 was folded into this release: its fixes are listed below.

### Fixed

- GSD Core no longer crashes when Cursor is selected: Cursor installs with `--cursor`, and agents without a GSD installer (`vscode-copilot`) are skipped with a note (#20).
- The test "--yes keeps every tool default for undocumented settings" no longer depends on a host proxy (#31).
- `install.ps1` finds OpenCode 2 in `%USERPROFILE%\.opencode\bin` when it is not on PATH and says how to fix the PATH (#32).
- Context Mode 2 on Copilot CLI: pinned `context-mode@2.1.4`, registered with `copilot mcp add` (the old plugin path no longer exists and `setup` is a no-op for Copilot); hooks and skills are left to `context-mode setup --print copilot-cli`. Antigravity is skipped with a note because `setup --list` has no Antigravity agent. `--uninstall` runs `copilot mcp remove context-mode` (#39).
- Context Mode is skipped for every agent, with one line, when Node is older than 24.15 (its `engines`); `--doctor` reports it as a `note` and `--update` installs it after a Node upgrade (#39; an `nvm` helper is issue #44).
- `--uninstall` no longer leaves `~/.copilot/mcp-config.json` without `mcpServers`, which Copilot rejects: a file lean-agents created is removed, a file you own keeps `mcpServers: {}` (#39).

### Changed

- **Breaking:** the minimum Node.js is now 22.20 (was 20.12), because Node 20 is end of life and `skills` 1.5.19 and later need 22.20. `package.json` `engines`, `install.sh`, `install.ps1`, the README and the docs say so; CI drops the Node 20 job.
- `skills-cli` pinned at 1.7.4 (was 1.5.18), the newest 1.7.x at least 14 days old (#49).
- CI (#42): pull requests use the pinned versions, now including the Claude Code, OpenCode 1.x and Copilot CLI npm packages (`ciOnly` pins in `core/pins.json`, not installed for users; Claude Code is installed from npm in CI instead of `claude.ai/install.sh`; OpenCode 2, Cursor and `agy` stay on their installers); docs-only PRs run only `lint`, `test` and the Secret scan; every job has `timeout-minutes`; macOS dropped where it added nothing; shellcheck and PSScriptAnalyzer cover every tracked script.
- `gh` (GitHub CLI) is installed by default when missing; it used to default to no (#37).
- MCP servers, npx tools and skills no longer fetch `@latest` or the default branch: exact versions and tags come from `core/pins.json`. Skills install with `owner/repo#<tag>` (a trailing `@<tag>` is ignored and installs HEAD). `docs/SECURITY-REVIEW.md` and the README "On a work PC" list run-time fetches as their own category (#33).
- Docs: `docs/privacy.md` table renders again and covers Cursor, VS Code Copilot, Warp and Orca; `tests/README.md` describes `npm test` and the `real-*` scripts; the Cursor CLI install row in `docs/compatibility.md` is correct for Windows (#27).
- Docs: the demo step 1 has a verified Windows PowerShell block for OpenCode 2 (EN, ES); `docs/SECURITY-REVIEW.md` notes the upstream script checks no tarball checksum (#32).

### Added

- Install with an agent (#35): `docs/install-with-an-agent.md`, a copy-paste prompt in both READMEs, and `--json` for `--dry-run` and `--doctor` (stdout is one JSON object; messages go to stderr).
- Opt-in feedback (#36): `--feedback-draft --failed-command <text>` prints a redacted issue draft (no home paths, user names, proxy values, emails or tokens), and never offers one under the strict preset or `--outbound off`. The agent files it with `gh issue create` only after a yes.
- `--no-gh` (`-NoGh`) and a `git` check (#37). The `gh` field in `--dry-run --json` means "to install"; without brew or winget (Linux) the plan only prints the download link, and a failed or manual `gh` step never fails the run.
- `--migrate <from|auto>` (`-Migrate` on Windows): copies rules, subagents, skills, prompts and MCP servers from Claude Code, VS Code Copilot, Cursor, Copilot CLI or OpenCode 1/2 to the agents in `--agents`, at user scope or inside a repository with `--project`. Never moves or overwrites; MCP env and header values are not copied, only their names; hooks are listed, not migrated; `--dry-run` prints an item / source / target / status table. CI job `real-migrate` runs it with the real OpenCode 2 and Claude Code (#34).
- `ci-latest.yml`: a daily run of the real-binary jobs with the newest upstream versions; a failure opens or comments on one `version-watch` issue instead of blocking PRs (#42). `docs/branch-protection.md` has the command that makes the key checks required.
- Orca on Windows: `ORCA_SKILL_AGENT` covers Cursor and VS Code Copilot (#21); with the all-off preset it sets `DO_NOT_TRACK=1` and `ORCA_TELEMETRY_DISABLED=1` in the user env when absent, and behind a proxy it appends the missing `localhost`, `127.0.0.1`, `::1` to the user `NO_PROXY` (#22, #28). Undo removes only what it set.
- Git Bash: a marked `~/.bashrc` block with the Cursor `agent` / `cursor-agent` aliases (`MSYSTEM= SHELL=`) and the loopback `NO_PROXY` entries (#23, #28).
- Cursor behind a proxy: `network.useHttp1ForAgent: true` merged into `~/.cursor/cli-config.json`; proxy values are never written (#25).
- "Still needed from you" list after install and in `--doctor` (Cursor login, User Rules, Orca first launch and Install CLI & Skills); `--doctor` finds Orca's hook entries, also PowerShell-encoded ones (#22, #26, #29).
- CI jobs `real-cursor-windows` (real Cursor CLI, `agent.cmd`, Git Bash alias block) and `real-terminals-windows` (Orca user-env writes and their undo, runner env restored).
- `core/pins.json`: the one list of known-good versions fetched at run time (Playwright MCP, Context Mode, Codeburn, AutoSkills, GSD Core, DCP, the Skills CLI, the Caveman, i-have-adhd and orca-cli skills), each with the day verified and the CI job that proves it. `state.json` records them and `--doctor` shows `changed` when they differ (#33).
- `version-watch` workflow (daily and on demand): opens one `Update available: <item>` issue per pin with a newer upstream version, comments on the open one for each newer version, never twice for the same version, and never changes a pin (#40).
- `update-models` skill: "Tool versions" section to list newer versions and bump pins after approval (#33).
- `--no-core` (`-NoCore`): leaves out RTK and Context Mode so a managed PC gets only the `--tools` you list; `--update` keeps the choice (#30).
- `docs/ROADMAP.md`: the order of the next releases, the issues each session closes, and the promotion plan.

## [0.5.0] - 2026-11-04

### Added

- `docs/launch.md`, a README banner, and an `assets` workflow that renders the demo GIF and social preview in CI.
- `release.yml`: a tag `v*` publishes the CHANGELOG notes and source archives. `scripts/release.mjs` builds them.
- CI job `real-skills-undo`: real Skills CLI, throwaway HOME, Claude Code and OpenCode 1.x and 2.x.
- Network presets: one question (all off, all on, per category) and `--network on|off`, `--telemetry`, `--auto-update`, `--outbound` for `--yes` runs. Saved in `state.json`; `--privacy strict|standard` map to the presets. Telemetry off also sets `DO_NOT_TRACK=1` for Claude Code and for install commands.
- Proxy support: `HTTP(S)_PROXY`, `ALL_PROXY` and `NO_PROXY` are passed to every command in both letter cases, and shown redacted in `--dry-run` and `--doctor` with any CA variables. Never written to disk.
- `--gh`: installs GitHub CLI with brew or winget at user scope; `gh auth login` stays manual.
- Interactive menus, a progress list and a summary on a real terminal, with `@clack/prompts` (the one new dependency). `--yes`, pipes and no-TTY runs keep the plain questions.
- Settings upstream does not document (Antigravity telemetry and auto-update, Serena config, winget persistent proxy, download hosts, DCP, GSD and AutoSkills telemetry): the installer asks to paste docs or IT notes, saved to `~/.config/lean-agents/notes/` for an agent to apply after review, or keep the tool's default. Never guessed and never applied automatically; skipped when another agent already set the tool up.
- `docs/SECURITY-REVIEW.md`: a prompt any agent runs on this repo before install.
- CI: `real-proxy` (install through squid with direct traffic blocked, all-off preset, gh and agy behind the proxy), a pty test for the menus, no-TTY checks in PowerShell 5.1 and Git Bash, `gh` through winget.
- `docs/compatibility.md` "Terminals": Warp and Orca install routes, the hooks Orca adds, its permission modes and how to keep approvals on. Research only; the installer does not offer either app yet.
- Plan for session 10 (parallel agent sessions) in `docs/SPEC.md`, with the research in `docs/compatibility.md`.
- `--agents vscode-copilot`: rules, subagents, user MCP servers, skills and strict privacy settings for VS Code Copilot. Shared `~/.copilot` files are written once when Copilot CLI is also selected.
- `--agents cursor`: subagents, MCP servers, RTK hook and skills for Cursor and its `agent` CLI.
- `--project <dir>` (`-Project` in PowerShell): writes the team setup into one repository (`AGENTS.md`, `.github/`, `.vscode/mcp.json`, `.cursor/`). State stays in the user's home.
- `docs/claude-with-copilot.md`: the official route to Claude through GitHub Copilot (partner agent); token proxies are documented as not supported.
- CI jobs `real-cursor` and `real-vscode`: real Cursor CLI and VS Code CLI in a throwaway HOME, Linux and macOS.
- Plan and research for full Antigravity support (app and CLI on macOS, Windows and Linux): `docs/SPEC.md` session 11, `docs/compatibility.md`, both READMEs.
- Opt-in `--tools playwright-extension`: Playwright MCP in extension mode (`--extension`) for OpenCode, Copilot CLI, VS Code Copilot and Cursor, so agents use your own signed-in Chrome on pages behind single sign-on. The installer prints the Chrome Web Store link; `docs/browser-extension.md` covers the optional auto-approve token, which lean-agents never asks for, stores or prints.
- CI job `bench-context-mode`: Context Mode `ctx_execute` with Node only and with Bun on Ubuntu, macOS and Windows, numbers in the job summary.
- Bun for Context Mode, on by default when `context-mode` is selected (`--no-bun`, `-NoBun` to opt out): faster `ctx_execute` and TypeScript. User scope on every OS (Linux upstream script into `~/.bun` with no profile edit, macOS `brew install oven-sh/bun/bun`, Windows upstream `install.ps1`); an existing Bun is reused and never removed; a failed install falls back to Node with one line. With telemetry off, a marked `telemetry = false` block at the top of `~/.bunfig.toml`, removed by `--uninstall`.
- CI job `real-bun` (Ubuntu, macOS, Windows): Bun found by Context Mode through the MCP client, reuse, `--no-bun`, fallback and uninstall; `real-proxy` also checks Bun through the proxy.
- `scripts/parallel.mjs` (`start`, `status`, `merge`, `clean`) and the `parallel-sessions` skill: one worker per task in its own git worktree (Orca when installed, plain `git worktree` otherwise), prompt and status files, one-at-a-time merges with a rebase of the rest. Each worker gets a model tier (`cheap`, `balanced`, `strong`; default by role: plan strong, build balanced, explore and research cheap) mapped through the model profiles. `--doctor` lists workers left in the repo.
- CI job `real-parallel`: real git worktrees and a stub agent on Ubuntu and macOS; flags checked against real Claude Code and OpenCode.
- Antigravity CLI on Windows: CI job `real-antigravity-windows` runs real `agy` with `install.ps1` in a throwaway `USERPROFILE`.
- With Antigravity selected, the CLI and the app are installed through Homebrew (macOS) or winget (app only, Windows); other cases print the vendor link. `--no-app` (`-NoApp`) skips the app. App-side loading, its MCP path and settings stay VERIFY.
- `--terminal warp|orca|both|none`: agent integrations for a terminal you already have. Warp: Claude Code plugin `warp@claude-code-warp` and the OpenCode plugin `@warp-dot-dev/opencode-warp`. Orca: the `orca-cli` skill. The apps are detected (never installed) and preselected; nothing found means no question. The all-off network preset prints the Warp and Orca telemetry switches. CI job `real-terminals` (real Claude Code, OpenCode 1.x and 2.x, throwaway HOME).
- README (EN and ES): a hero with one badge row and the OpenCode + GitHub Copilot demo as the first call to action, a table of contents, collapsible long sections, bullets instead of long paragraphs, and `scripts/check-readme.mjs` (run by `npm test`), which checks links, anchors, EN/ES structure and that every installer command shown exits 0 as a dry run.

### Changed

- Node.js 20.12 or newer is required (`@clack/prompts` needs `util.styleText`).
- Owner decision (2026-11-04): Warp plugins are no longer refused outright (`AGENTS.md`, `docs/SPEC.md` section 2, `docs/faq.md`).
- `--agents ... --tools ...` runs without `--yes` now also need `--terminal` when a terminal is found, like the other questions.

### Fixed

- `models-refresh` no longer reports a model the same profile already uses, or one with different outputs such as an image model (issue #6). Profiles unchanged; reasons in `profiles/README.md`.
- After the last prompt on `/dev/tty`, as in `curl | bash`, the installer exits instead of hanging.
- Without a TTY and without `--yes`, the installer stops with a clear message instead of a crash, and `--dry-run` with every choice passed as a flag exits 0.
- The OpenCode undo no longer leaves `~/.agents/skills` when another agent is detected.
- Real-binary test scripts run agent CLIs only after HOME is a throwaway.
- With `--home`, `XDG_CACHE_HOME`, `XDG_DATA_HOME` and `XDG_STATE_HOME` outside it are dropped.
- A Claude-only install with `--tools playwright-extension` no longer gets the Playwright and `ToolSearch` rule lines.

## [0.4.0] - 2026-10-31

### Added

- GitHub Copilot CLI adapter: rules, subagents, MCP servers, RTK, Context Mode plugin, Caveman, i-have-adhd.
- Antigravity CLI adapter: same set, except that rules and skills loading is not proven (see `docs/compatibility.md`).
- Tools: Codeburn. GSD Core and AutoSkills are opt-in and stay out of `--all-tools`. AutoSkills is CC BY-NC 4.0, non-commercial use only.
- Profiles `github-copilot`, `opencode-go`, `openai-api`, and per-agent GSD models in `profiles/<name>/gsd-defaults.json`.
- Skills `setup-doctor`, `token-audit`, `update-models`.
- `scripts/models-refresh.mjs` and a monthly workflow that opens an issue when profile models change.
- CI jobs with real Copilot CLI (Linux, macOS, Windows), real Antigravity CLI, real winget, and a non-default `XDG_CONFIG_HOME`.

### Changed

- i-have-adhd: lean-agents sets `disable-model-invocation: false` in installed copies so a prompt can load the skill. The doctor reports when an update resets it.
- The installer exits 1 when an install step fails.

### Fixed

- `XDG_CONFIG_HOME` is honored for the OpenCode and Ponytail config paths. With `--home`, it counts only inside that directory.
- winget no longer stops at an agreement prompt without a TTY.
- CI negative checks written as `! cmd` never failed a job; they now do.

## [0.3.0] - 2026-10-30

### Added

- `install.ps1` for Windows on PowerShell 5.1 and 7, from a file or piped.
- OpenCode 1.x adapter (`>=1.18.29`, reference 1.19.0), and `docs/migrate-opencode-v1-to-v2.md`.
- Optional DCP tool for OpenCode 1.x.
- CI on Windows, plus jobs with real OpenCode 1.19, Claude Code and tool installs.
- `AGENTS.md`, `CLAUDE.md` and `.claude/settings.json` for agents working on this repo.
- Detailed steps for sessions 3 to 5 and a current-state summary in `docs/SPEC.md`.

### Changed

- Global rules now say when to use Context Mode, Playwright and the shell, and to load deferred tools first.

### Fixed

- RTK hook on Claude Code is now registered without a terminal, as in `curl | bash` installs.
- Caveman installs only its three skills, without a terminal, and uninstalls cleanly.
- Windows: only `.cmd` shims run through a shell, so paths with spaces work.
- Windows: Ponytail config stays inside `--home`.
- Windows: rule paths use forward slashes.

## [0.2.0] - 2026-10-31

### Added

- Node engine (`scripts/lean.mjs`): plan, `--dry-run`, apply with backups, `--update`, `--uninstall`, `--doctor`.
- JSON/JSONC merging that keeps your comments and your values; marked blocks for `CLAUDE.md`.
- Claude Code adapter: rules import, tiered subagents, settings, RTK, Context Mode, Ponytail, i-have-adhd, Serena, Playwright, Caveman.
- OpenCode 2.x adapter: rules, subagents, primary agent models, compaction, MCP servers, Ponytail, i-have-adhd, RTK, Caveman.
- Strict privacy mode for both agents.
- Model profiles: `claude-subscription`, `anthropic-api`, `vertex-gemini`.
- `install.sh` bootstrap, engine tests and CI on Ubuntu and macOS.
- Docs: compatibility and verification log, manual install, privacy, update.

## [0.1.0] - 2026-10-31

### Added

- Build specification (`docs/SPEC.md`).
- Global rules in English and Spanish (`core/AGENTS.md`, `core/AGENTS.es.md`).
- Neutral subagent definitions: explore, research, review, debug, planner.
- MCP server list and tier example.
- Privacy check script and secret-scan workflow.
