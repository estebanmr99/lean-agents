<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg">
  <img src="docs/assets/banner-light.svg" alt="lean-agents" width="480">
</picture>

**Your agent is only as good as its setup. lean-agents does the setup.**

[![npm](https://img.shields.io/npm/v/lean-agents?style=flat-square&color=38bdf8)](https://www.npmjs.com/package/lean-agents)
[![License: MIT](https://img.shields.io/badge/license-MIT-38bdf8?style=flat-square)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/estebanmr99/lean-agents/ci.yml?style=flat-square&color=38bdf8)](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml)
[![Platforms: macOS | Windows](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-38bdf8?style=flat-square)](#supported-agents-macos-and-windows)

[Leer en español](README.es.md)

</div>

One command sets up **Claude Code**, **OpenCode 2.x**, **Antigravity**, **VS Code Copilot** and **Cursor** for **macOS and Windows**: shared rules, cheap-by-default subagents and token-saving tools, without overwriting your files and with a clean `--uninstall`.

**Who it's for:** solo developers · teams ([rollout guide](docs/team-rollout.md), `--project`) · work PCs behind a proxy ([details](#on-a-work-pc-proxy-and-privacy)).

```bash
npx lean-agents@latest --dry-run
```

<img src="docs/assets/demo-dry-run.gif" alt="Dry run: lean-agents previews every file and command without changing anything" width="720">

`--dry-run` lists every file and command; nothing changes. Needs Node.js 22.20+ (Context Mode also needs 24.15+; without it, install skips Context Mode). PowerShell takes the same command.

## Quick start

```bash
npx lean-agents@latest --dry-run     # preview every file and command; changes nothing
npx lean-agents@latest               # apply after your confirmation
npx lean-agents@latest --doctor      # check config health, MCP entries, and versions
npx lean-agents@latest --update      # refresh rules, configs, and pinned tools in one shot
# or, inside any agent: /lean-update   (dry run, table, one yes, then --update)
npx lean-agents@latest --uninstall   # undo everything lean-agents changed
```

After each install or update, a short summary page (`summary.html` in `~/.config/lean-agents`) opens in your browser: what was set up and how to use it. It does not open in CI, with `--json`, or in a dry run. Use `--lang es` for rules and replies in Spanish.

### Common examples

```bash
# OpenCode 2 with GitHub Copilot models + Serena + Copilot credits meter
npx lean-agents@latest --agents opencode-v2 --profile github-copilot --tools serena,copilot-usage

# Work PC behind a proxy (no telemetry, auto-updates, or sharing)
npx lean-agents@latest --privacy strict --agents opencode-v2,vscode-copilot

# Add or remove a single tool later
npx lean-agents@latest --add-tools serena,caveman
npx lean-agents@latest --remove-tools caveman

# Team repo setup (AGENTS.md, .github/, .vscode/, .cursor/)
npx lean-agents@latest --project . --tools serena
```

### Custom MCP servers

Put team servers in `~/.config/lean-agents/custom.json` (under `$XDG_CONFIG_HOME/lean-agents/` when that variable is set), or pass `--custom-file <path>`. The file is one object with a `servers` array, not a bare array or an `mcpServers` map:

```json
{
  "servers": [
    { "name": "zephyr", "command": "zephyr-mcp", "args": ["--stdio"], "env": { "ZEPHYR_TOKEN": "${ZEPHYR_TOKEN}" } }
  ]
}
```

`name` and `command` are required; `args` (strings) and `env` (object) are optional. Every `env` value must be a `${VAR}` reference (`"TOKEN": "${CONFLUENCE_TOKEN}"`: the server reads `TOKEN`, your shell holds `CONFLUENCE_TOKEN`); a literal value is rejected, so the secret stays in your environment and is never written to a client config or printed. Names start with a letter or digit, env keys are shell-style (`TOKEN_2`, `_TOKEN`). `serena`, `playwright`, `playwright-mcp`, `playwright-extension` and `context-mode` are reserved. A missing default file is fine; a bad one stops the run before anything is written.

Each server reaches every selected agent in that agent's own format: `claude mcp add-json` at user scope (Claude keeps user servers in `~/.claude.json`, which lean-agents never edits), `mcp.servers` with `{env:VAR}` (OpenCode 2), `mcp_config.json` with `${VAR}` (Antigravity), and the VS Code `mcp.json` (`${env:VAR}`) plus the Copilot harness `mcp-config.json` (`${VAR}`). `--update` refreshes entries lean-agents wrote; an entry you made by hand with the same name stays. `--uninstall` removes only lean-agents' entries, and `--doctor` names each declared server per agent.

The same file takes a `skills` array next to `servers` (either may be missing), for skills from a GitHub repo: `source` is `owner/repo#ref` (the ref is required: `skills add` ignores `@tag`) and `skill` is the skill's folder name. lean-agents installs each one through the same pinned Skills CLI as its own skills, once per selected agent, and `--uninstall` and `--remove-agents` undo it per agent. A name lean-agents installs itself (`lean-team`, `lean-update`, `setup-doctor`, the Caveman and i-have-adhd skills, Orca's) is rejected, and so is a name or an owner/repo/ref that is a path or a flag (`..`, `./acme`, `-a/repo`, `#../v1`); names are compared ignoring case, since the folder is.

```json
{
  "servers": [
    { "name": "zephyr", "command": "zephyr-mcp", "args": ["--stdio"], "env": { "ZEPHYR_TOKEN": "${ZEPHYR_TOKEN}" } }
  ],
  "skills": [
    { "source": "acme/agent-skills#v1.2.0", "skill": "deploy-helper" }
  ]
}
```

`--doctor` lists the custom skills it installed, without a network call.

## What you get

```mermaid
flowchart LR
  LA["lean-agents"]
  R["Rules<br/>AGENTS.md"]
  SA["Subagents<br/>explore · research · review · debug · planner"]
  T["Tools<br/>RTK · Context Mode · Serena · Playwright"]
  A1["Claude Code"]
  A2["OpenCode 2.x"]
  A3["Antigravity"]
  A4["VS Code Copilot"]
  A5["Cursor"]
  LA --> R
  LA --> SA
  LA --> T
  R --> A1 & A2 & A3 & A4 & A5
  SA --> A1 & A2 & A3 & A4 & A5
  T --> A1 & A2 & A3 & A4 & A5
  classDef la fill:#38bdf8,stroke:#6366f1,color:#0d1117;
  classDef part fill:#6366f1,color:#ffffff;
  classDef agent fill:#38bdf8,color:#0d1117;
  class LA la
  class R,SA,T part
  class A1,A2,A3,A4,A5 agent
```

- **Short global rules (`core/AGENTS.md`):** answer first, state assumptions, surgical edits, verify before reporting done, delegate broad searches to cheap subagents. Add your own where each agent reads them: **Claude Code** `~/.claude/CLAUDE.md` (outside the `lean-agents` block), **OpenCode 2.x** `instructions` in `~/.config/opencode/opencode.jsonc`, **VS Code Copilot** `~/.copilot/copilot-instructions.md` (outside the `lean-agents` block), **Antigravity** a `.md` file in `~/.gemini/config/rules/`, **Cursor** settings UI (User Rules).
- **Tiered subagents (`explore`, `research`, `review`, `debug`, `planner`):** exploration, research and review route to fast/cheap models instead of burning your primary model's context.
- **Core token-saving tools (included by default; `--no-core` opts out):**
  - **RTK:** compresses noisy shell output (`git`, test runners, `ls`, build logs) before it reaches the model.
  - **Context Mode:** keeps large logs, docs and command output in an indexed sandbox outside the context window. On Windows, OpenCode 2 registers direct `node.exe` + `cli.mjs` with `--agent opencode` instead of a bare `.cmd` shim.
- **The `lean-update` and `setup-doctor` skills:** ship with every install for each selected agent, pinned to the release tag. `setup-doctor` reads `--doctor --json` and proposes exact fixes; `--uninstall` removes both.
- **The `clean-slate` skill:** a guided reset, shipped with `setup-doctor`. It inventories what lean owns and what you own (`--doctor --json`), asks for a yes per group, backs up the config files, removes lean's items with `--uninstall` and shows the diff; it never touches sessions, logins or project files. See [skills/clean-slate](skills/clean-slate/SKILL.md).
- **Optional tools (`--tools` / `--all-tools`):** `serena` (symbol-level code navigation), `playwright` (the Playwright CLI + its skill, for every agent) / `playwright-mcp` (the MCP server, opt-in) / `playwright-extension` ([browser automation](docs/browser-extension.md)), `caveman` (terse replies), `copilot-usage` (Copilot credit meter in the OpenCode 2 TUI), `dcp` (prune stale tool output), `codeburn` (local token-spend dashboard, `npx codeburn`), `lean-team` (orchestration skill), plus experimental `ponytail`, `i-have-adhd` and `egm`. Every tool, its default and its known limits: [All flags](#all-flags).
- **Terminal integrations:** `--terminal warp|orca|both|none` wires Orca and Warp when you already have them; `--install-terminal` also installs the app (experimental).
- **Parallel sessions:** `scripts/parallel.mjs` runs one agent per task in isolated git worktrees ([docs/parallel-sessions.md](docs/parallel-sessions.md)).

<details>
<summary>Tool details: the experimental tools and <code>lean-team</code> choices</summary>

- `serena`: symbol-level code navigation so agents read symbols instead of whole files. Dashboard off: no tray icon per session. Runs from one pinned `uv tool install` and starts with no project: its language servers start when the agent calls `activate_project` (the rules ask for it), so an idle session costs ~90 MB instead of ~330 MB.
- `playwright` (opt-in): browser automation for every agent (Claude Code, OpenCode 2, Antigravity, VS Code Copilot, Cursor): the pinned `@playwright/cli` plus the `playwright-cli` skill, installed per agent with the Skills CLI. No MCP server is written, except in `--project` repo files, which run no commands. `--update` replaces a Playwright MCP entry an earlier release wrote (an entry you changed stays and is reported).
- `playwright-mcp` (opt-in): the Playwright MCP server, for any agent where you want it instead of or next to the CLI. Same entry as before, under its own tool name. Before 2.9, `playwright` wrote this server for VS Code chat and Cursor; `--update` replaces an unchanged one with the CLI + skill.
- `playwright-extension` (opt-in): your signed-in Chrome through the Playwright Extension. Claude Code and Antigravity get the Playwright CLI + skill and attach with `playwright-cli attach` in extension mode; OpenCode 2, VS Code chat and Cursor get the extension-mode MCP server (see [docs/browser-extension.md](docs/browser-extension.md)).
- `caveman`: terse, token-compressed response skills.
- `copilot-usage`: GitHub Copilot credit meter in the OpenCode 2 TUI sidebar and `/copilot-usage` (plus `npx lean-agents --usage`, one `gh` call, zero LLM tokens). It calls api.github.com with your `gh` login; `--outbound off` does not block it.
- `ponytail` (experimental, not CI-proven on every agent; not in `--all-tools`): fix-first coding plugin for Claude Code and OpenCode 2; `--ponytail-mode lite|full|ultra|off` sets its default mode (default: `lite`).
- `i-have-adhd` (experimental, not CI-proven; not in `--all-tools`): short, scannable answers (Claude Code, OpenCode 2, Antigravity, VS Code Copilot, Cursor); on top of Caveman on every answer unless `--no-adhd-always`.
- `dcp`: Dynamic Context Pruning for OpenCode 2 (prunes stale tool output during a session; skipped without `opencode-v2`).
- `codeburn`: local token-spend dashboard, run on demand with `npx codeburn` (pinned; `--doctor` checks it runs).
- `egm` (experimental, not CI-proven; not in `--all-tools`): pinned Claude Code plugin (Apache-2.0); Antigravity install remains a manual note until it can be pinned.
- `lean-team`: shared skill that guides agents (host subagents by default, Orca only when asked) through small tasks with command-and-exit-code proof and one high-signal diff review; agent guidance, not enforced gates; included in `--all-tools`.

### Orchestrate a team

Choose `--tools lean-team` (or `--all-tools`), then tell the agent you started in **“start as orchestrator”** or **“orchestrate this.”** That agent coordinates workers: host subagents by default; Orca is optional and used only when you ask for it. These rules are agent guidance, not gates the installer or CI enforce; hard merge gates stay in your own required CI checks. The roster is `$XDG_CONFIG_HOME/lean-agents/team.json`, or `~/.config/lean-agents/team.json` when `XDG_CONFIG_HOME` is unset; edit `orchestrator` to an entry from `orchestratorAlternatives`, then start a new session with that agent/model to switch orchestrators. `--uninstall` removes the roster only while its managed values are unchanged.

`lean-team` uses the elephant/goldfish review method from [Google's EGM](https://github.com/google/elephant-goldfish-model) and [Lauren Tan's talk](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine); its simplicity and surgical-change guidance also paraphrases [Karpathy's guidelines](https://github.com/multica-ai/andrej-karpathy-skills) (no license; no text copied).

### Terminal integrations

`--terminal warp|orca|both|none` configures integrations for Orca (skills `orca-cli`, `orchestration` and `orca-computer-use` through Orca's own `orca skills install`; minimum Orca CLI version **VERIFY**, flags checked on 1.4.269; Windows `NO_PROXY` loopback + Git Bash helpers) and Warp (config-only plugins) when already installed. `--install-terminal warp|orca|both` (experimental, not CI-proven) also installs the app (macOS and Windows: a pinned, SHA256-checked download; Warp on macOS: the Homebrew cask), and `--update` keeps it current; a failed app install leaves the rest of the install in place; an app you installed yourself is only updated after you agree, and `--uninstall` never removes it.

</details>

## All flags

<details>
<summary>Every flag from <code>--help</code></summary>

In PowerShell, common flags also work in PascalCase like `-DryRun`, `-Agents`, `-Tools`, `-Profile`.

| Flag | What it does |
| --- | --- |
| `--dry-run` | Show every file change and command; change nothing |
| `--yes` | Accept defaults without asking |
| `--agents a,b` | Agents to configure: `claude`, `opencode-v2`, `antigravity`, `vscode-copilot`, `cursor` (default: detected) |
| `--tools a,b` | Optional tools on top of `rtk` and `context-mode`: `serena`, `playwright`, `playwright-mcp`, `caveman`, `copilot-usage`, `ponytail`, `i-have-adhd`, `dcp`, `codeburn`, `lean-team`, `playwright-extension`, `egm` (experimental) |
| `--all-tools` / `--no-tools` | Enable all optional tools (except opt-in `playwright-extension` and experimental `ponytail`, `i-have-adhd`, `egm`) or none |
| `--no-core` | Omit `rtk` and `context-mode`; install only the `--tools` you list |
| `--privacy standard\|strict` | Same as `--network on` (`standard`) or `--network off` (`strict`) |
| `--network on\|off` | Preset for telemetry, auto-updates, and other outbound calls |
| `--telemetry`, `--auto-update`, `--outbound` `on\|off` | Override a single network category. `--outbound off` also denies each harness's web tools: Claude Code, OpenCode 2 and Antigravity CLI (main-session deny of `read_url` and `execute_url`; its `search_web` has no documented deny and stays open), and the VS Code Copilot `debug` agent, which lists its tools without web. Cursor documents no web deny. Turning outbound back on keeps these deny rules until `--uninstall`. Some points are documented only, not proven on a live session: the OpenCode 2 refusal, the Antigravity main session, and the VS Code Copilot `debug` list (each marked **VERIFY** in `docs/compatibility.md`) |
| `--profile <name>` | Model profile for OpenCode 2 (`github-copilot` or `none`). With `none`, set `model` on each subagent yourself (`agents.<name>.model` in `~/.config/opencode/opencode.jsonc`). Any other name, including a saved one on `--update`, stops with exit code 1 and changes nothing |
| `--lang en\|es` | Language for rules and replies |
| `--terminal warp\|orca\|both\|none` | Agent integrations for a terminal you already have (Orca: its skills `orca-cli`, `orchestration` and `orca-computer-use` through `orca skills install`; minimum Orca CLI version **VERIFY**, flags checked on 1.4.269) |
| `--install-terminal warp\|orca\|both` | Experimental: also install the app (macOS and Windows; pinned, SHA256-checked, except Warp on macOS via the Homebrew cask) and keep it current on `--update` |
| `--install-harness claude,opencode-v2,antigravity` | Experimental: opt in to installing missing harnesses at their pins (Claude Code native installer, OpenCode 2 SHA256-checked release zip, Antigravity CLI) and configuring them; only lean-owned binaries update or uninstall |
| `--ponytail-mode lite\|full\|ultra\|off` | Ponytail default mode (default: `lite`). Written only with `opencode-v2`: sets `defaultMode` in `~/.config/ponytail/config.json` (`%APPDATA%\ponytail` on Windows) if not already set; a mode you chose is kept |
| `--adhd-always` / `--no-adhd-always` | Load i-have-adhd on every answer (default: on) |
| `--gh` / `--no-gh` | Install GitHub CLI (`gh`) when missing (default: on) |
| `--bun` / `--no-bun` | Install Bun for faster Context Mode execution (default: on) |
| `--antigravity-app` | Opt-in, with Antigravity: also install the Antigravity App when missing (brew cask `antigravity` / winget `Google.Antigravity` at user scope; Linux: download link). Never on a managed machine (`admin_settings.json` present) or over an installed App. Off by default; `--no-app` is accepted as a no-op |
| `--antigravity-ide` | Retired in 2.9.0 (#898): accepted, installs nothing, and points to `--antigravity-app`. An IDE lean-agents installed earlier is offered for removal on `--update` (only on your yes); one you installed is never touched |
| `--cursor-app` | Opt-in: install the Cursor app when missing |
| `--shell default\|git-bash` | OpenCode 2 on Windows: set `shell` to Git Bash when found (default: `git-bash`) |
| `--project <dir>` | Write shared team files into a repository (`AGENTS.md`, `.github/`, `.vscode/`, `.cursor/`) |
| `--node <version>` | Use this installed Node version for Node-based tools (moves existing tools) |
| `--no-exec` | Write config files only; run no external install commands |
| `--verbose` | Print full command output instead of one line per step |
| `--json` | With `--dry-run`, `--doctor`, or `--yes`: print one JSON object on stdout |
| `--update` | Re-apply saved choices and update all managed configs/pins in one command. Steps for an open OpenCode (any OS) or, on Windows, an open Claude Code, Antigravity or Cursor wait; the rest runs |
| `--update --finish` | Run the steps an earlier `--update` left for an agent that was open, once it is closed. A background check runs it for you when those agents close (up to 24 h); `--doctor` shows how it went |
| `--no-finisher` | With `--update`: do not start that background check |
| re-run without `--update` | A plain re-run with `--yes` keeps your saved network, ponytail mode, i-have-adhd and OpenCode profile (agents and tools are chosen again); a flag such as `--network on` changes it |
| `--add-tools a,b` | `--update` that also adds these tools to your saved setup |
| `--remove-tools a,b` | Undo and remove specific optional tools without a full uninstall |
| `--remove-agents a,b` | Undo and remove specific agents' files and commands; what another agent still uses stays |
| `--uninstall` | Undo every file edit and command lean-agents applied |
| `--doctor` | Check config health, report harnesses, broken Windows MCP shims, leftover 1.x plugins, and pin drift |
| `--no-mcp` | With `--doctor`: run no `mcp list` or `opencode debug config` (both start your MCP servers) and no `npx codeburn`; those rows say skipped |
| `--custom-file <path>` | Team or custom MCP servers to add for every agent, from a JSON file (default: `~/.config/lean-agents/custom.json`, optional). Each entry is `name`, `command`, `args`, `env`; write secrets as `${VAR}`, lean-agents passes the name through and never reads the value |
| `--usage` | Print GitHub Copilot credits left (one `gh` call, no model request) |
| `--version` | Print the lean-agents version |
| `--home <dir>` | Target an alternate home directory (great for testing safely) |

</details>

## Supported agents (macOS and Windows)

| Agent | Tier | macOS | Windows | Rules | Subagents | MCP tools | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Claude Code** | Tier 1 | ✅ | ✅ | ✅ | ✅ | ✅ | Plugin + RTK hook + tiered subagents |
| **OpenCode 2.x** | Tier 1 | ✅ | ✅ | ✅ | ✅ | ✅ | Direct `node.exe` Context Mode on Windows, Git Bash `shell`, RTK plugin, `copilot-usage` TUI meter |
| **Antigravity (CLI & App)** | Tier 2 | ✅ | ✅ | ⚠️ | ✅ | ✅ | Shared `~/.gemini/config` rules, subagents, MCP, skills, RTK (read by `agy` and the App) |
| **VS Code Copilot** | Tier 2 | ✅ | ✅ | ✅ | ✅ | ✅ | User `mcp.json`, `~/.copilot` rules/subagents, `--project` team mode |
| **Cursor** | Tier 2 | ✅ | ✅ | ➖ (`--project`) | ✅ | ✅ | `~/.cursor/mcp.json`, subagents, RTK hook |

✅ tested in CI or verified against real binaries · ⚠️ written, IDE loading not testable headlessly · ➖ not applicable. Details and verification dates: [docs/compatibility.md](docs/compatibility.md).

<details>
<summary>Bootstraps, work PCs, benchmark, harness tracking and scope</summary>

### Bootstraps (when Node.js is not installed yet)

Both scripts verify release checksums against `SHA256SUMS` before running:

```bash
# macOS / Git Bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --dry-run
```

```powershell
# Windows PowerShell 5.1 / 7 (no admin required)
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -DryRun
```

### On a work PC: proxy and privacy

- **Review first:** see [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) and [docs/privacy.md](docs/privacy.md).
- **Proxy & corporate CA:** set `HTTPS_PROXY`, `NO_PROXY`, and `NODE_EXTRA_CA_CERTS` in your shell before running. lean-agents forwards them in both letter cases to child commands, redacts passwords in output, and never writes proxy values to disk.
- **No admin required:** every write stays inside your user profile (`~/.config`, `~/.claude`, `%APPDATA%`, etc.) with owner-only backups and state files.
- **Pinned versions & auto-updates:** runtime MCP packages and skills are pinned in [core/pins.json](core/pins.json). On a work PC, the restricted preset (`--network off` / `--privacy strict`, or `--auto-update off`) sets `DISABLE_AUTOUPDATER=1` for Claude Code and `update: "disable"` for OpenCode 2 while leaving an org-managed binary alone, so versions move only with `lean-agents` releases. On a personal PC, the **All on** preset (`--network on` / `--privacy standard`, the `--yes` default) leaves each tool's own updater on (and removes a `lean-agents`-written `DISABLE_AUTOUPDATER` or `update: "disable"` on re-run, while keeping any value you set yourself), and `--update` never downgrades a self-updated harness.

### Benchmark

Measured on **OpenCode v2.2.7** (`openrouter/deepseek/deepseek-v4.1-flash-1017`, 3 repeats, 100% pass rate, [CI run #46174104167](https://github.com/estebanmr99/lean-agents/actions/runs/46174104167)):

- **Fixed overhead (`task0`, single-word reply):** `+1,356` input tokens (5,911 → 7,267) for rules + Context Mode tool schemas.
- **Large-output debugging (`task8`, 5,000-line log):** **-71.6% input tokens** (32,436 → 9,221).
- **Total across the 4-task `--quick` suite:** **-35.3% input tokens** (54,497 → 35,259).
- **Rules A/B (`lean` vs `lean-full`):** both runs returned task pass rate 100% / 100% and the code-computed verdict **keep compressed** ([run #46220576246](https://github.com/estebanmr99/lean-agents/actions/runs/46220576246): `lean-full` +3.7% prompt tokens; [run #46301489958](https://github.com/estebanmr99/lean-agents/actions/runs/46301489958): +1.1%). Preview without a key — macOS: `node tests/bench-savings.mjs --home "$(mktemp -d)" --preset rules-ab`; Windows (PowerShell): `node tests/bench-savings.mjs --home (New-Item -ItemType Directory -Path "$env:TEMP\lean-bench").FullName --preset rules-ab`.

Full breakdown, methodology, chart, and raw JSON: [docs/benchmark.md](docs/benchmark.md).

### Harness tracking

`--doctor` reports detected harness versions, paths, sources, and ownership; state records those observations on install/update. Existing harnesses remain yours. `--update` never upgrades a harness you installed yourself, and `--uninstall` removes only binaries installed by lean-agents with `--install-harness`.

<img src="docs/assets/demo-uninstall.gif" alt="Uninstall: lean-agents undoes everything it changed" width="720">

### Out of scope

To keep `lean-agents` small, predictable, and reliable, the following are intentionally out of scope:

- **Linux:** official support and CI cover **macOS and Windows only**. Linux is unsupported / community-only.
- **OpenCode 1.x & 1.x→2.x migration:** OpenCode 2.x only. Legacy 1.x schemas, `tui.json` writes, and automated migration tooling are not supported.
- **GitHub Copilot CLI:** use **VS Code Copilot** (`vscode-copilot`), **OpenCode 2** with the `github-copilot` profile, or `--project` team mode instead. Note that `copilot` on `PATH` may be the VS Code / VS Code Insiders shim, and `~/.copilot` is shared with VS Code Copilot (instructions, agents, plugins, `mcp-oauth`): `lean-agents` writes only its marked block in `~/.copilot/copilot-instructions.md`, its `agents/*.agent.md` files, and its skills there, and `--uninstall` removes only `lean-agents`' entries.
- **Niche / high-churn plugins:** Oh My OpenAgent, Graphify, GSD Core, AutoSkills, and custom MCP proxies.
- **Hand-built machine adoption or cross-harness migration (`--adopt`, `--migrate`, `--everything`):** `lean-agents` manages only the files and keys it writes, and always leaves your existing keys untouched.

### Safety

- Backs up every file `lean-agents` edits itself before modifying it; `--uninstall` restores untouched files and removes only managed keys from edited ones. Files changed by external CLIs that `lean-agents` invokes are **not** backed up by `lean-agents` (though `--uninstall` runs each tool's undo command):
  - `rtk init`: `~/.claude/hooks/rtk-rewrite.sh` (and hook entry in `~/.claude/settings.json`), `~/.config/opencode/plugins/rtk.ts`, `~/.gemini/config/plugins/rtk/`, `~/.cursor/hooks.json`
  - Skills CLI (`npx skills add`): `~/.agents/skills/`, `~/.claude/skills/`, `~/.gemini/config/skills/`, `~/.copilot/skills/`, `~/.cursor/skills/`
  - `claude plugin`: `~/.claude/plugins/` (and plugin entries in `~/.claude/settings.json`)
  - `claude mcp add`: `~/.claude.json`
- Never overwrites your `AGENTS.md` or `CLAUDE.md` — appends a marked block or `@` import.
- **Owns what it installs:** `rtk` and `context-mode` are installed at their pins (`rtk` with `brew install rtk` on macOS, where Homebrew cannot select a version, or `winget install` of the `rtk-ai.rtk` package at the pinned version on Windows). `--uninstall` and `--remove-tools` remove only a copy `lean-agents` installed itself in that run and still records as its own; an `rtk` already on `PATH` (Homebrew, winget, your own build) is left in place. `--doctor` warns when either is behind its pin, with the fix.
- **Installed if missing, never removed:** `gh`, `git`, `uv`, `bun` and the tool Node (nvm, only when your Node is too old) are installed only when missing, their version is not enforced, and `--uninstall` never removes them.
- Never asks for, reads, or stores API keys or tokens.

</details>

<picture>
  <img src="docs/assets/demo-team.gif" alt="Team mode (--project): lean-agents sets up AGENTS.md and the repository config" width="720">
</picture>

## Credits

`lean-agents` is thin glue over great open-source tools: [RTK](https://github.com/rtk-ai/rtk), [Context Mode](https://github.com/mksglu/context-mode), [Serena](https://github.com/oraios/serena), [Playwright CLI](https://github.com/microsoft/playwright-cli) and [Playwright MCP](https://github.com/microsoft/playwright-mcp), [Caveman](https://github.com/juliusbrussee/caveman), [Ponytail](https://github.com/DietrichGebert/ponytail), [i-have-adhd](https://github.com/ayghri/i-have-adhd), [DCP](https://www.npmjs.com/package/@tarquinen/opencode-dcp), [Codeburn](https://www.npmjs.com/package/codeburn), [Orca](https://github.com/stablyai/orca), [Warp](https://www.warp.dev), and [Skills CLI](https://vercel.com/changelog/introducing-skills-the-open-agent-skills-ecosystem). Methodology sources: [Google's EGM](https://github.com/google/elephant-goldfish-model) (Apache-2.0), [Lauren Tan's AI Engineer talk](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine), and [Karpathy's guidelines](https://github.com/multica-ai/andrej-karpathy-skills) (unlicensed source; principles paraphrased, no text copied).

## Contributing & License

Issues and PRs within scope are welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) first. [MIT License](LICENSE).
