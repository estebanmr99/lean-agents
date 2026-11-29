<div align="center">

<img src="docs/assets/banner.svg" alt="lean-agents: your agent is only as good as its setup" width="640">

# lean-agents

**Your agent is only as good as its setup. lean-agents does the setup.**

[![npm](https://img.shields.io/npm/v/lean-agents.svg)](https://www.npmjs.com/package/lean-agents) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![CI](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml) [![Secret scan](https://github.com/estebanmr99/lean-agents/actions/workflows/secret-scan.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/secret-scan.yml) ![GitHub stars](https://img.shields.io/github/stars/estebanmr99/lean-agents?style=social)

[Leer en español](README.es.md)

</div>

A focused, token-efficient AI coding setup for **macOS and Windows**: one command installs shared rules, cheap-by-default subagents, and token-saving tools (RTK, Context Mode, Serena, Playwright, `copilot-usage`) into **Claude Code**, **OpenCode 2.x**, **Antigravity**, **VS Code Copilot**, and **Cursor** — without overwriting your files and with clean `--uninstall`.

**Who it's for:** solo developers · teams ([rollout guide](docs/team-rollout.md), `--project`) · work PCs behind a proxy ([details](#on-a-work-pc-proxy-and-privacy)).

Needs Node.js 22.20+ (Node.js 24.15+ for Context Mode 2). `--dry-run` lists every file and command; nothing changes:

```bash
npx lean-agents@latest --dry-run
```

PowerShell takes the same command. No Node.js yet? See [Bootstraps](#bootstraps).

## Supported agents (macOS and Windows)

| Agent | Tier | macOS | Windows | Rules | Subagents | MCP tools | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Claude Code** | Tier 1 | ✅ | ✅ | ✅ | ✅ | ✅ | Plugin + RTK hook + tiered subagents |
| **OpenCode 2.x** | Tier 1 | ✅ | ✅ | ✅ | ✅ | ✅ | Direct `node.exe` Context Mode on Windows, Git Bash `shell`, RTK plugin, `copilot-usage` TUI meter |
| **Antigravity (CLI & IDE)** | Tier 2 | ✅ | ✅ | ⚠️ | ✅ | ✅ | Shared `~/.gemini/config` rules, subagents, MCP, RTK |
| **VS Code Copilot** | Tier 2 | ✅ | ✅ | ✅ | ✅ | ✅ | User `mcp.json`, `~/.copilot` rules/subagents, `--project` team mode |
| **Cursor** | Tier 2 | ✅ | ✅ | ➖ (`--project`) | ✅ | ✅ | `~/.cursor/mcp.json`, subagents, RTK hook |

✅ tested in CI or verified against real binaries · ⚠️ written, IDE loading not testable headlessly · ➖ not applicable. Details and verification dates: [docs/compatibility.md](docs/compatibility.md).

## Quick start

```bash
npx lean-agents@latest --dry-run     # preview every file and command; changes nothing
npx lean-agents@latest               # apply after your confirmation
npx lean-agents@latest --doctor      # check config health, MCP entries, and versions
npx lean-agents@latest --update      # refresh rules, configs, and pinned tools in one shot
npx lean-agents@latest --uninstall   # undo everything lean-agents changed
```

<img src="docs/assets/demo-dry-run.gif" alt="Dry run: lean-agents previews every file and command without changing anything" width="720">

<img src="docs/assets/demo-uninstall.gif" alt="Uninstall: lean-agents undoes everything it changed" width="720">

Use `--lang es` for rules and replies in Spanish.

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

<img src="docs/assets/demo-team.gif" alt="Team mode (--project): lean-agents sets up AGENTS.md and the repository config" width="720">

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

## What you get

- **Short global rules (`core/AGENTS.md`):** answer first, state assumptions, surgical edits, verify before reporting done, delegate broad searches to cheap subagents.
- **Tiered subagents (`explore`, `research`, `review`, `debug`, `planner`):** exploration, research, and review route to fast/cheap models instead of burning your primary model's context.
- **Core token-saving tools (included by default; `--no-core` opts out):**
  - **RTK:** compresses noisy shell output (`git`, test runners, `ls`, build logs) before it reaches the model.
  - **Context Mode:** keeps large logs, docs, and command output in an indexed sandbox outside the context window. On Windows, OpenCode 2 registers direct `node.exe` + `cli.mjs` with `--agent opencode` instead of a bare `.cmd` shim.
- **Optional tools (`--tools` / `--all-tools`):**
  - `serena`: symbol-level code navigation so agents read symbols instead of whole files.
  - `playwright` / `playwright-extension` (opt-in): browser automation (see [docs/browser-extension.md](docs/browser-extension.md)).
  - `caveman`: terse, token-compressed response skills.
  - `copilot-usage`: GitHub Copilot credit meter in the OpenCode 2 TUI sidebar and `/copilot-usage` (plus `npx lean-agents --usage`, one `gh` call, zero LLM tokens).
- **Terminal integrations (`--terminal warp|orca|both|none`):** configures integrations for Orca (`orca-cli` skill, Windows `NO_PROXY` loopback + Git Bash helpers) and Warp (config-only plugins) when already installed.
- **Parallel sessions:** `scripts/parallel.mjs` runs one agent per task in isolated git worktrees ([docs/parallel-sessions.md](docs/parallel-sessions.md)).

## All flags

Every flag from `--help` (in PowerShell, common flags also work in PascalCase like `-DryRun`, `-Agents`, `-Tools`, `-Profile`):

| Flag | What it does |
| --- | --- |
| `--dry-run` | Show every file change and command; change nothing |
| `--yes` | Accept defaults without asking |
| `--agents a,b` | Agents to configure: `claude`, `opencode-v2`, `antigravity`, `vscode-copilot`, `cursor` (default: detected) |
| `--tools a,b` | Optional tools on top of `rtk` and `context-mode`: `serena`, `playwright`, `caveman`, `copilot-usage`, `playwright-extension` |
| `--all-tools` / `--no-tools` | Enable all optional tools (except opt-in `playwright-extension`) or none |
| `--no-core` | Omit `rtk` and `context-mode`; install only the `--tools` you list |
| `--privacy standard\|strict` | Same as `--network on` (`standard`) or `--network off` (`strict`) |
| `--network on\|off` | Preset for telemetry, auto-updates, and other outbound calls |
| `--telemetry`, `--auto-update`, `--outbound` `on\|off` | Override a single network category |
| `--profile <name>` | Model profile for OpenCode 2 (`github-copilot`, `vertex-gemini`, `anthropic-api`, `opencode-go`, `openai-api`, `none`) |
| `--lang en\|es` | Language for rules and replies |
| `--terminal warp\|orca\|both\|none` | Agent integrations for a terminal you already have |
| `--gh` / `--no-gh` | Install GitHub CLI (`gh`) when missing (default: on) |
| `--bun` / `--no-bun` | Install Bun for faster Context Mode execution (default: on) |
| `--no-app` | Skip Antigravity IDE app install |
| `--cursor-app` | Opt-in: install the Cursor app when missing |
| `--shell default\|git-bash` | OpenCode 2 on Windows: set `shell` to Git Bash when found (default: `git-bash`) |
| `--project <dir>` | Write shared team files into a repository (`AGENTS.md`, `.github/`, `.vscode/`, `.cursor/`) |
| `--no-exec` | Write config files only; run no external install commands |
| `--verbose` | Print full command output instead of one line per step |
| `--json` | With `--dry-run`, `--doctor`, or `--yes`: print one JSON object on stdout |
| `--update` | Re-apply saved choices and update all managed configs/pins in one command |
| `--add-tools a,b` | `--update` that also adds these tools to your saved setup |
| `--remove-tools a,b` | Undo and remove specific optional tools without a full uninstall |
| `--uninstall` | Undo every file edit and command lean-agents applied |
| `--doctor` | Check config health, broken Windows MCP shims, leftover 1.x plugins, and pin drift |
| `--usage` | Print GitHub Copilot credits left (one `gh` call, no model request) |
| `--version` | Print the lean-agents version |
| `--home <dir>` | Target an alternate home directory (great for testing safely) |

## On a work PC: proxy and privacy

- **Review first:** see [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) and [docs/privacy.md](docs/privacy.md).
- **Proxy & corporate CA:** set `HTTPS_PROXY`, `NO_PROXY`, and `NODE_EXTRA_CA_CERTS` in your shell before running. lean-agents forwards them in both letter cases to child commands, redacts passwords in output, and never writes proxy values to disk.
- **No admin required:** every write stays inside your user profile (`~/.config`, `~/.claude`, `%APPDATA%`, etc.) with owner-only backups and state files.
- **Pinned versions:** runtime MCP packages and skills are pinned in [core/pins.json](core/pins.json).

## Benchmark

Measured on **OpenCode v2.2.7** (`openrouter/deepseek/deepseek-v4.1-flash-1017`, 3 repeats, 100% pass rate, [CI run #46174104167](https://github.com/estebanmr99/lean-agents/actions/runs/46174104167)):

- **Fixed overhead (`task0`, single-word reply):** `+1,356` input tokens (5,911 → 7,267) for rules + Context Mode tool schemas.
- **Large-output debugging (`task8`, 5,000-line log):** **-71.6% input tokens** (32,436 → 9,221).
- **Total across the 4-task `--quick` suite:** **-35.3% input tokens** (54,497 → 35,259).
- **Rules A/B (`lean` vs `lean-full`):** both runs returned task pass rate 100% / 100% and the code-computed verdict **keep compressed** ([run #46220576246](https://github.com/estebanmr99/lean-agents/actions/runs/46220576246): `lean-full` +3.7% prompt tokens; [run #46301489958](https://github.com/estebanmr99/lean-agents/actions/runs/46301489958): +1.1%). Preview without a key — macOS: `node tests/bench-savings.mjs --home "$(mktemp -d)" --preset rules-ab`; Windows (PowerShell): `node tests/bench-savings.mjs --home (New-Item -ItemType Directory -Path "$env:TEMP\lean-bench").FullName --preset rules-ab`.

Full breakdown, methodology, chart, and raw JSON: [docs/benchmark.md](docs/benchmark.md).

## Out of Scope / Won't Support

To keep `lean-agents` small, predictable, and reliable, the following are intentionally out of scope:

- **Linux:** official support and CI cover **macOS and Windows only**. Linux is unsupported / community-only.
- **OpenCode 1.x & 1.x→2.x migration:** OpenCode 2.x only. Legacy 1.x schemas, `tui.json` writes, and automated 1.x→2.x migration tooling are not supported.
- **GitHub Copilot CLI:** use **VS Code Copilot** (`vscode-copilot`), **OpenCode 2** with the `github-copilot` profile, or `--project` team mode instead.
- **Installing or upgrading agent binaries / terminal desktop apps:** install Claude Code, OpenCode 2, Orca, or Warp yourself; `lean-agents` focuses on configuring them cleanly and updating its own rules, skills, and MCP pins via `--update`.
- **Niche / high-churn plugins:** Oh My OpenAgent, Graphify, GSD Core, DCP, Ponytail, `i-have-adhd`, Codeburn, AutoSkills, and custom MCP proxies.
- **Hand-built machine adoption or cross-harness migration (`--adopt`, `--migrate`, `--everything`):** `lean-agents` manages only the files and keys it writes, and always leaves your existing keys untouched.

## Safety

- Backs up every modified file before editing; `--uninstall` restores untouched files and removes only managed keys from edited ones.
- Never overwrites your `AGENTS.md` or `CLAUDE.md` — appends a marked block or `@` import.
- Never asks for, reads, or stores API keys or tokens.

## Credits

`lean-agents` is thin glue over great open-source tools: [RTK](https://github.com/rtk-ai/rtk), [Context Mode](https://github.com/mksglu/context-mode), [Serena](https://github.com/oraios/serena), [Playwright MCP](https://github.com/microsoft/playwright-mcp), [Caveman](https://github.com/juliusbrussee/caveman), [Orca](https://github.com/stablyai/orca), and [Skills CLI](https://vercel.com/changelog/introducing-skills-the-open-agent-skills-ecosystem).

## Contributing & License

Issues and PRs within scope are welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) first. [MIT License](LICENSE).
