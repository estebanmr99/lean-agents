# Spike #494 (Phase 1): CLI vs Skill vs MCP per Tool

- **Issue:** #494
- **Date:** 2026-12-07
- **Phase:** Phase 1 — research only (zero model spend, no code or installed-behavior changes).
- **Scope:** Official `lean-agents` targets only — **macOS and Windows**, **OpenCode 2.x** (`opencode-v2`), **Claude Code** (`claude`), **Antigravity** (`antigravity`), **VS Code Copilot** (`vscode-copilot`), and **Cursor** (`cursor`).

---

## 1. Playwright First (Owner Priority)

### Upstream facts (verified 2026-12-07)

Both official Microsoft Playwright repositories now publish an identical **"Playwright MCP vs Playwright CLI"** section:

- **Playwright CLI** — package `@playwright/cli` (npm `0.1.25`, `engines.node >= 20`, binary `playwright-cli`), repo [`microsoft/playwright-cli`](https://github.com/microsoft/playwright-cli) (README fetched 2026-12-07):
  - **Guidance:** *"This package provides CLI interface into Playwright. If you are using **coding agents**, that is the best fit. Modern coding agents increasingly favor CLI-based workflows exposed as SKILLs over MCP because CLI invocations are more token-efficient: they avoid loading large tool schemas and verbose accessibility trees into the model context, allowing agents to act through concise, purpose-built commands."*
  - **Install:** `npm install -g @playwright/cli@latest` (pin as `@playwright/cli@<version>`). Local alternative when Playwright >= 1.59 is in the workspace: `npx playwright cli`.
  - **Skill install:**
    - `playwright-cli install --skills` (defaults to `claude`, writes `.claude/skills`)
    - `playwright-cli install --skills=agents` (writes `.agents/skills`)
    - `playwright-cli install --skills --global` (installs into the user's home directory)
    - Repo also contains `skills/playwright-cli/` (compatibility with `npx skills add microsoft/playwright-cli#<tag> --skill playwright-cli -a <agent> -g -y`: **VERIFY** in a throwaway HOME).
    - Also supports skills-less operation via `playwright-cli --help`.
  - **Sessions, extension mode, output limits:**
    - Headless by default (`--headed` to show browser); profile in memory by default (`--persistent` to save to disk); isolated named sessions (`-s=<name>` / `PLAYWRIGHT_CLI_SESSION`); idle timeout defaults to 1 hour headless.
    - Extension mode exists in CLI: `playwright-cli attach --extension=chrome` (config `extension?: boolean`, `outputDir`, `outputMaxSize`, `--raw` for minimal output). **VERIFY** whether `attach --extension=chrome` works with `PLAYWRIGHT_MCP_EXTENSION_TOKEN` or needs a separate env var, and whether it works on Windows and macOS.
    - Global config file: `~/.playwright/cli.config.json` (workspace override: `.playwright/cli.config.json`).

- **Playwright MCP** — package `@playwright/mcp` (npm `0.0.86`, `engines.node >= 20`; `core/pins.json:5` currently pins `0.0.85` with `"node": ">=18"`), repo [`microsoft/playwright-mcp`](https://github.com/microsoft/playwright-mcp) (README fetched 2026-12-07):
  - **Guidance:** *"MCP remains relevant for specialized agentic loops that benefit from persistent state, rich introspection, and iterative reasoning over page structure, such as exploratory automation, self-healing tests, or long-running autonomous workflows where maintaining continuous browser context outweighs token cost concerns."*
  - **Flags relevant to lean-agents (Question 4):**
    - `--headless` (browser is **headed by default** without this flag).
    - `--isolated` (README warns: *"A persistent profile can only be used by one browser instance at a time, so concurrent MCP clients sharing the same workspace will conflict. To run several clients in parallel, start each additional client with `--isolated`"*).
    - `--output-dir <path>` and `--output-max-size <bytes>` (output eviction threshold).
    - `--snapshot-mode <full|none>` (default `full`).
    - `--extension` (plus `--background`, `--no-tab-group`, `--session-name`, `--session-color`, `--profile-dir-name`).
    - No dedicated read-only mode flag documented in either README.

### What `lean-agents` installs today

- **Every agent (`claude`, `opencode-v2`, `antigravity`, `vscode-copilot`, `cursor`)** gets `@playwright/mcp@0.0.85` via `npx -y @playwright/mcp@0.0.85` with **no flags** (`core/mcp.json:10-15`, `core/pins.json:5`):
  - Claude Code: `claude mcp add --scope user playwright -- npx -y @playwright/mcp@0.0.85` (`scripts/lib/adapters/claude.mjs:160-172`).
  - OpenCode 2: `mcp.servers.playwright` in `~/.config/opencode/opencode.jsonc` (`scripts/lib/adapters/opencode-v2.mjs:366-368`).
  - Antigravity: `mcpServers.playwright` in `~/.gemini/config/mcp_config.json` (`scripts/lib/adapters/antigravity.mjs:61-65`).
  - VS Code Copilot: `servers.playwright` (`type: stdio`) in `Code/User/mcp.json` (+ Insiders if present) (`scripts/lib/adapters/vscode-copilot.mjs:50-54,71-73`) and `.vscode/mcp.json` in `--project` mode (`scripts/lib/project.mjs:32-33`).
  - Cursor: `mcpServers.playwright` in `~/.cursor/mcp.json` (`scripts/lib/adapters/cursor.mjs:28-32,48-49`) and `.cursor/mcp.json` in `--project` mode (`scripts/lib/project.mjs:34-35`).
- **`playwright-extension` (opt-in):** adds `npx -y @playwright/mcp@0.0.85 --extension` (`core/mcp.json:16-21`) for `opencode-v2`, `vscode-copilot`, and `cursor` (skipped for `claude`, which has Claude in Chrome; not wired for `antigravity` in `scripts/lib/adapters/antigravity.mjs:61`).
- **Rules:** `scripts/lib/render.mjs:57` injects `- Real browser actions (clicks, forms, screenshots): Playwright.` whenever `playwright` or `playwright-extension` is enabled.

### Concrete proposal for Playwright in `lean-agents`

1. **Terminal / coding agents (`claude`, `opencode-v2`, `antigravity`, `cursor`):** move default browser automation to **CLI + skill** (`@playwright/cli` pinned in `core/pins.json` + `playwright-cli` skill installed via the pinned Skills CLI or `playwright-cli install --skills --global` — **VERIFY** which gives cleaner per-agent undo and cross-agent deduplication in CI).
   - Why: aligns with Microsoft's explicit recommendation for coding agents, eliminates loading ~20+ Playwright MCP tool schemas into every turn (and keeps accessibility snapshots in disk YAML files instead of chat history), and handles concurrent multi-worktree sessions cleanly via `-s=<name>`.
2. **VS Code Copilot (`vscode-copilot`) and `--project` mode:** **keep `@playwright/mcp`** as default (VS Code Chat is GUI-first and MCP integrates directly with Copilot Chat's tool picker without requiring shell execution approvals on every step). Optionally allow CLI+skill if the user prefers terminal workflows.
3. **Signed-in browser (`playwright-extension`):** **keep `@playwright/mcp --extension`** for now until Phase 2 / a follow-up CI check verifies `playwright-cli attach --extension=chrome` on macOS and Windows (including token handling and tab-group UX).
4. **Playwright MCP hygiene (for agents that keep MCP):** add `--isolated` (or document/offer it to avoid multi-client profile lock conflicts), fix `core/pins.json:5` Node engine range from `>=18` to `>=20`, and evaluate `--headless` + `--output-max-size` defaults.

### Migration and undo impact on existing users

- **Zero silent removals:** existing users with `playwright` in `state.json` have MCP entries in `~/.claude.json`, `opencode.jsonc`, `mcp_config.json`, `Code/User/mcp.json`, and `~/.cursor/mcp.json`.
- **Safe transition path (two options):**
  - *Option A (safest, two-step):* add `playwright-cli` as a new optional tool first (Phase 2 validates token savings and real-binary CI proves install + uninstall on macOS and Windows). Once proven, make `playwright` map to CLI+skill on terminal agents for **new** installs while keeping existing `playwright` MCP entries untouched on `--update` with a `--doctor` note offering migration (`--remove-tools playwright && --add-tools playwright-cli`).
  - *Option B (in-place switch on `--update`):* only remove the old lean-owned MCP entry if it matches `core/mcp.json`'s `legacy` command list (`npx -y @playwright/mcp@*`), recording `restorePrevious` so `--uninstall` restores whatever the user had before. Never delete a user-customized `playwright` MCP entry.
- **Undo requirements for CLI + skill:**
  - If `playwright-cli` is installed via `npm install -g @playwright/cli@<pin>`, record ownership only when `playwright-cli` was absent beforehand (same ownership rule as harnesses/apps); `--uninstall` removes it only if lean-owned.
  - Skill removal must use the same reversible mechanism as `caveman` / `orca-cli` (`npx skills remove playwright-cli -g -y`, or tracking the exact owned skill files if installed by `playwright-cli install --skills --global` — **VERIFY** whether `playwright-cli` has an uninstall command).
  - Global `~/.playwright/cli.config.json` (if written) must use `fsops` `json` edits with `setIfAbsent` so user settings survive.

---

## 2. Decision Table: Tool x Agent

Legend: **CLI** = bare binary + `--help` · **Skill** = `SKILL.md` guide · **MCP** = stdio/HTTP MCP server · **Plugin** = harness plugin bundling hooks + MCP + skills · **Hook** = PreToolUse/shell-rewrite hook · **Rules** = instructions file.

| Tool | Agent | Current wiring (`file:line`) | Upstream recommended | Evidence (URL + date) | Recommendation |
| --- | --- | --- | --- | --- | --- |
| **Playwright** | `claude` | MCP `npx -y @playwright/mcp@0.0.85` (`core/mcp.json:10-15`, `scripts/lib/adapters/claude.mjs:160-172`) | **CLI + skill** (`@playwright/cli` + `playwright-cli` skill) for coding agents; MCP for exploratory/non-shell loops | [playwright-cli](https://github.com/microsoft/playwright-cli), [playwright-mcp](https://github.com/microsoft/playwright-mcp) (2026-12-07) | **Migrate to CLI + skill** after Phase 2 measurement + CI proof; keep MCP opt-in |
| **Playwright** | `opencode-v2` | MCP `mcp.servers.playwright` (`scripts/lib/adapters/opencode-v2.mjs:366-368`) | **CLI + skill** for coding agents | Same (2026-12-07) | **Migrate to CLI + skill** (even with OpenCode Code Mode, CLI avoids MCP startup + keeps snapshots on disk) |
| **Playwright** | `antigravity` | MCP `mcpServers.playwright` (`scripts/lib/adapters/antigravity.mjs:61-65`) | **CLI + skill** for coding agents | Same (2026-12-07) | **Migrate to CLI + skill** (Antigravity CLI has shell + `~/.gemini/config/skills/`) |
| **Playwright** | `vscode-copilot` | MCP `servers.playwright` (`scripts/lib/adapters/vscode-copilot.mjs:50-54,71-73`) | **MCP** (chat UI) or **CLI + skill** (terminal agent) | Same (2026-12-07) | **Keep MCP** (add `--isolated`, fix Node `>=20` pin range) |
| **Playwright** | `cursor` | MCP `mcpServers.playwright` (`scripts/lib/adapters/cursor.mjs:28-32,48-49`) | **CLI + skill** for coding agents; MCP supported in IDE | Same (2026-12-07) | **Offer CLI + skill** (or keep MCP in IDE + CLI+skill for `agent` CLI; validate in Phase 2) |
| **Playwright Extension** | `claude` | Skipped (Claude has Claude in Chrome; `scripts/lib/render.mjs:72-73`) | Claude in Chrome (upstream extension is Chrome/Edge MCP or `playwright-cli attach --extension=chrome`) | [playwright-mcp](https://github.com/microsoft/playwright-mcp), `docs/browser-extension.md` (2026-12-07) | **Keep skipped** |
| **Playwright Extension** | `opencode-v2`, `vscode-copilot`, `cursor` | Opt-in MCP `npx -y @playwright/mcp@0.0.85 --extension` (`core/mcp.json:16-21`, `opencode-v2.mjs:366`, `vscode-copilot.mjs:51`, `cursor.mjs:29`) | MCP `--extension` or CLI `attach --extension=chrome` (**VERIFY** CLI extension parity) | [playwright-mcp](https://github.com/microsoft/playwright-mcp), [playwright-cli](https://github.com/microsoft/playwright-cli) (2026-12-07) | **Keep MCP `--extension`** until CLI `--extension` is verified on macOS & Windows |
| **Playwright Extension** | `antigravity` | Not wired (`scripts/lib/adapters/antigravity.mjs:61` lists only `serena`, `playwright`) | Same as above | Same (2026-12-07) | **No change** unless requested |
| **Context Mode** | `claude` | **Plugin** `context-mode@context-mode` v2.1.7 (hooks+MCP+skills); MCP fallback `--agent claude-code` on old Node (`scripts/lib/adapters/claude.mjs:117-140`, `core/pins.json:20`) | **Plugin** (`claude plugin marketplace add mksglu/context-mode` + `install context-mode@context-mode`: Hooks + MCP + Skills) | [mksglu/context-mode](https://github.com/mksglu/context-mode) v2.2.9 (2026-12-07) | **Keep plugin** (bump pin after CI verification) |
| **Context Mode** | `opencode-v2` | **MCP only** (`mcp.servers.context-mode`, `--agent opencode`; direct `node.exe` + `cli.mjs` on Windows; `scripts/lib/adapters/opencode-v2.mjs:46,366-368`, `core/mcp.json:22-39`) | **Plugin** (`opencode plugin add context-mode`: Hooks + MCP + Skills) | [mksglu/context-mode#install-opencode](https://github.com/mksglu/context-mode#install-opencode) (2026-12-07) | **Evaluate switching to OpenCode plugin** (adds hooks + skills; **VERIFY** Windows direct-Node shim compatibility and pinning) |
| **Context Mode** | `vscode-copilot` | **MCP only** (`servers.context-mode`, `--agent vscode`; `scripts/lib/adapters/vscode-copilot.mjs:51-53`) | **Setup (Hooks + MCP + Skills)** via `npm i -g context-mode && context-mode setup --agents vscode` | [mksglu/context-mode#install-vscode](https://github.com/mksglu/context-mode#install-vscode) (2026-12-07) | **Evaluate adding hooks + skills** (or keep MCP-only if `setup` writes unowned files; **VERIFY** files written & `--remove` cleanliness) |
| **Context Mode** | `antigravity` | Skipped with note (`scripts/lib/adapters/antigravity.mjs:70-73`, `scripts/lib/context-mode.mjs:3`) | Not supported (absent from upstream 11-agent list) | [mksglu/context-mode#install](https://github.com/mksglu/context-mode#install) (2026-12-07) | **Keep skipped** |
| **Context Mode** | `cursor` | Skipped with note (`scripts/lib/adapters/cursor.mjs:50-52`, `scripts/lib/context-mode.mjs:3`) | Not supported (absent from upstream 11-agent list) | [mksglu/context-mode#install](https://github.com/mksglu/context-mode#install) (2026-12-07) | **Keep skipped** |
| **Serena** | `claude` | MCP via `uvx -p 3.13 --from git+...@v2.1.0 serena start-mcp-server --context claude-code --project-from-cwd` (`core/mcp.json:3-9`, `claude.mjs:160-172`) | **MCP** (`--context claude-code`), v2 adds **REPL interface** (`--agent-interface REPL`) to collapse tools into `serena_repl` | [oraios/serena](https://github.com/oraios/serena), [configuration docs](https://oraios.github.io/serena/02-usage/050_configuration.html) (2026-12-07) | **Keep MCP**; benchmark `--agent-interface REPL` vs `tools` in Phase 2 |
| **Serena** | `opencode-v2` | MCP `--context ide --project-from-cwd` (`opencode-v2.mjs:45,366-368`) | **MCP** (`--context ide` — no dedicated `opencode.yml` upstream), v2 REPL interface | [serena contexts](https://github.com/oraios/serena/tree/main/src/serena/resources/config/contexts) (2026-12-07) | **Keep MCP**; benchmark REPL interface in Phase 2 |
| **Serena** | `antigravity` | MCP `--context ide --project-from-cwd` (`antigravity.mjs:61-65`, `opencode-v2.mjs:45`) | **MCP** with dedicated `--context antigravity` (`antigravity.yml` exists upstream) | [antigravity.yml](https://github.com/oraios/serena/blob/main/src/serena/resources/config/contexts/antigravity.yml) (2026-12-07) | **Keep MCP**; switch context to `antigravity` (**VERIFY** present in pinned `v2.1.0`) |
| **Serena** | `vscode-copilot` | MCP `--context ide --project-from-cwd` (`vscode-copilot.mjs:51-53`) | **MCP** with dedicated `--context vscode` (`vscode.yml` exists upstream) | [vscode.yml](https://github.com/oraios/serena/blob/main/src/serena/resources/config/contexts/vscode.yml) (2026-12-07) | **Keep MCP**; switch context to `vscode` (**VERIFY** present in pinned `v2.1.0`) |
| **Serena** | `cursor` | MCP `--context ide --project-from-cwd` (`cursor.mjs:29-31`) | **MCP** (`--context ide`) | [serena contexts](https://github.com/oraios/serena/tree/main/src/serena/resources/config/contexts) (2026-12-07) | **Keep MCP** |
| **RTK** | `claude` | Hook via `rtk init -g --auto-patch` (`claude.mjs:114-116`, `core/pins.json:25`) | **Hook** (`rtk init -g`) | [rtk-ai/rtk](https://github.com/rtk-ai/rtk) (2026-12-07) | **Keep hook** (matches upstream) |
| **RTK** | `opencode-v2` | Plugin via `rtk init -g --opencode` (`opencode-v2.mjs:315-323`) | **Plugin** (`rtk init -g --opencode`) | Same (2026-12-07) | **Keep plugin** (matches upstream) |
| **RTK** | `antigravity` | Rules file via `rtk init -g --agent antigravity` (`antigravity.mjs:67-69`; adapter desc mislabels it "plugin") | **Rules file** (`rtk init --agent antigravity` or `-g`) | Same, `rtk init --help` v1.2.1 (2026-12-07) | **Keep rules file**; fix description wording from "plugin" to "rules file" |
| **RTK** | `vscode-copilot` | **Not wired** (`scripts/lib/adapters/vscode-copilot.mjs` has no RTK step; `docs/compatibility.md:46` still references removed `copilot-cli`) | **Hook** (`rtk init -g --copilot`: *"Install GitHub Copilot integration (VS Code + CLI)"*) | [rtk-ai/rtk](https://github.com/rtk-ai/rtk), `rtk init --help` v1.2.1 (2026-12-07) | **Wire `rtk init -g --copilot`** in `vscode-copilot` adapter (**VERIFY** undo & files written in CI) |
| **RTK** | `cursor` | Hook via `rtk init -g --agent cursor` (`cursor.mjs:56-58`) | **Hook** (`rtk init -g --agent cursor`) | Same (2026-12-07) | **Keep hook** (matches upstream) |
| **gh** | All 5 agents | **CLI only** — installed as prereq (`brew install gh` / `winget GitHub.cli`, `scripts/lib/system.mjs:215-216`, `scripts/lean.mjs:469,531`, `core/pins.json:28`); also used by `copilot-usage` (`scripts/lib/copilot-usage.mjs:18`) | **CLI + official agent skill** (`gh skill install cli/cli gh --scope user`, `gh skill update gh`). For non-shell/remote hosts: `github-mcp-server` with `--toolsets` and `--read-only` | [cli/cli README](https://github.com/cli/cli), [github-mcp-server](https://github.com/github/github-mcp-server) (2026-12-07) | **Keep CLI** (do not add GitHub MCP by default); test official `gh` skill in Phase 2 (**VERIFY** `gh skill` target agent folders & uninstall) |
| **Codeburn** | All 5 agents | **Stateless CLI** (`npx -y codeburn@0.9.28` on demand; checked by `--doctor` at `scripts/lib/doctor.mjs:355-359`; `scripts/lean.mjs:63,71`; `core/pins.json:7`) | **CLI / TUI / desktop app** for humans (`npx codeburn`, `codeburn optimize`, `codeburn guard install`); optional **MCP** (`npx -y codeburn mcp`) or Claude **plugin** (`getagentseal/codeburn`) to query spend inside an agent | [getagentseal/codeburn](https://github.com/getagentseal/codeburn) v0.9.28 (2026-12-07) | **Keep stateless CLI** (defaulting to an always-on MCP server to check token spend would burn tokens on every turn; keep MCP/plugin opt-in or manual only) |
| **Orca CLI** | All 5 agents | **CLI** (ships with Orca app) + **Skill** `orca-cli` pinned at `v1.4.99` via `npx skills add stablyai/orca#v1.4.99 --skill orca-cli -a <agents> -g -y` (`scripts/lib/terminals.mjs:21,255-265`, `core/pins.json:11`) | **CLI + version-matched hybrid skills** (`orca skills install --skill orca-cli` or `npx skills add https://github.com/stablyai/orca --skill orca-cli`, plus `orchestration` & `orca-computer-use`; stubs load version-matched guides via `orca skills get` and `orca agent-context`) | [orca.dev/docs/cli/overview](https://orca.dev/docs/cli/overview), [orca.dev/docs/cli/skills](https://orca.dev/docs/cli/skills), `orca --help` / `orca skills list` v1.4.269 (2026-12-07) | **Keep CLI + skill**; fix pin drift (`orca-cli` pin `v1.4.99` is far behind `orca-app` `1.4.280`) and evaluate `orca skills install` vs pinned Skills CLI |

---

## 3. Per-Tool Summary & Upstream Configuration Audit (Question 4)

1. **Playwright:** Move terminal coding agents to `@playwright/cli` + skill; keep `@playwright/mcp` for `vscode-copilot` and opt-in `playwright-extension`. Fix MCP pin Node range (`>=20`) and evaluate `--isolated` / `--headless` / `--output-max-size`.
2. **Context Mode:** Already optimal on Claude Code (plugin: hooks + MCP + skills). Biggest gap is **OpenCode 2** (upstream now ships `opencode plugin add context-mode` with hooks + MCP + skills, whereas we wire MCP-only) and **VS Code** (upstream ships `context-mode setup --agents vscode` with hooks + skills). Both need CI verification on Windows (where our direct `node.exe` + `cli.mjs` MCP launch fixed `.cmd` shim failures) before switching. Output caps are built into Context Mode's sandbox and 2,048 B compaction snapshot.
3. **Serena:** MCP remains the only upstream agent protocol, but Serena v2 introduced a **REPL interface** (`--agent-interface REPL`, exposing `serena_repl` instead of ~15+ individual tools) and dedicated **`antigravity`** and **`vscode`** contexts (we currently pass `--context ide` for both). Serena also supports `--mode planning` / `ext-readonly` / `no-memories` / `no-onboarding` for tighter tool sets. Phase 2 should benchmark REPL vs tools.
4. **RTK:** Hook/plugin wiring matches upstream for Claude, OpenCode, Cursor, and Antigravity (rules file, though our adapter description mislabels it "plugin"). Gap: **VS Code Copilot** is currently missing RTK completely even though `rtk init -g --copilot` officially supports VS Code + CLI. Note: RTK also offers `rtk-proxy` and pipelines, which are out of scope for default installs (privacy/complexity).
5. **`gh`:** Keeping `gh` as a CLI (not GitHub MCP) is the right call for token efficiency in terminal coding agents. New upstream fact: `cli/cli` now ships an official agent skill (`gh skill install cli/cli gh --scope user`). Worth measuring in Phase 2 whether the skill improves `gh` accuracy/tokens over training + `--help`.
6. **Codeburn:** Upstream added `npx -y codeburn mcp` and a Claude plugin (`/codeburn:cost`), plus `codeburn guard install` hooks. For `lean-agents`, keeping Codeburn as a **stateless on-demand CLI** (`npx codeburn`) is better than adding an always-on MCP server that taxes every session just to inspect spend.
7. **Orca CLI:** Upstream explicitly uses **CLI + thin hybrid skills** (`orca-cli`, `orchestration`, `orca-computer-use`) backed by `orca skills get` and `orca agent-context` (no Orca MCP server for driving Orca itself). Gap: `core/pins.json:11` pins `orca-cli` at `v1.4.99` while `orca-app` is `1.4.280`; moving to the hybrid stub tag (or letting `orca skills install` manage it when Orca is installed) avoids stale CLI flags.

---

## 4. Question 3: Do Agents Know How to Use `lean-agents` Itself?

### Current state (verified in repo 2026-12-07)

- **What is installed by default:** only `lean-update` (`scripts/lean.mjs:504`, `scripts/lib/lean-update.mjs:16-24`), installed for all 5 agents via Skills CLI (`-a claude-code|opencode|github-copilot|cursor|antigravity-cli -g -y`), plus an owned `/lean-update` slash command wrapper for OpenCode 2 (`scripts/lib/adapters/opencode-v2.mjs:279-296`).
- **Correction to issue #494's premise:**
  - `lean-update` is **no longer pinned at `v0.7.0`**. `core/pins.json:12` pins it at `v2.2.1`, and `scripts/release.mjs:74` already blocks any release whose `lean-update` or `lean-team` pin does not match `v<version>`.
  - The v1 flags cited in #494 (`--preflight`, `--upgrade-agent`, `--doctor --probe-plugins`) **no longer exist in v2.2.1** (`scripts/lean.mjs:75-176`). Current v2 flags are `--dry-run`, `--yes`, `--doctor`, `--update`, `--add-tools`, `--remove-tools`, `--uninstall`, `--install-harness`, `--install-terminal`, `--project`, `--usage`, `--json`.
- **What exists in `skills/` but is NOT installed by default:**
  - `skills/setup-doctor/SKILL.md` — **stale** (line 9 uses `curl ... install.sh | bash -s -- --doctor` instead of `npx -y lean-agents@<version> --doctor --json`; line 14 references removed `copilot mcp list`).
  - `skills/lean-team/SKILL.md` — opt-in via `--tools lean-team` (`scripts/lean.mjs:505-508`, `scripts/lib/lean-team.mjs`).
  - Repo/maintainer or specialized skills: `skills/coordinate/SKILL.md`, `skills/parallel-sessions/SKILL.md`, `skills/token-audit/SKILL.md`, `skills/update-models/SKILL.md`.

### Is `--help` enough on its own?

**No.** `--help` (`scripts/lean.mjs:139-176`) is sufficient for flag discovery, but **insufficient for safe agent operation**:
1. **Non-TTY trap:** agents run in non-interactive shells; without `--yes` after user confirmation, `lean-agents` errors (`NO_INPUT`, `scripts/lean.mjs:178`).
2. **Safety gates:** `--help` does not enforce the dry-run-first → plain-language table → explicit user confirmation → `--doctor --json` read-back workflow.
3. **Destructive confusion:** agents without a skill frequently run `--uninstall` when asked to "remove a tool" instead of `--remove-tools <tool>`, or run `opencode service stop` from inside an OpenCode session (killing their own session, #546/#575).
4. **Diagnosis:** `--doctor --json` output needs interpretation (`behind`, `changed`, `deferred`, `harness` ownership rules) so the agent does not hand-edit `managed by lean-agents` files.

### Proposed skill set for `lean-agents`

| Skill | Install scope | Role |
| --- | --- | --- |
| **`lean-update`** (existing, release-tag-locked) | **Default** (all selected agents + OpenCode `/lean-update`) | Update, `--add-tools`, `--remove-tools`, dry-run table, OpenCode-session deferral, redacted issue draft. |
| **`setup-doctor`** (refreshed for v2) — *or* merged into a single **`lean-agents`** skill | **Default** (all selected agents) | Run `npx -y lean-agents@<version> --doctor --json`, explain `error`/`missing`/`changed`/`behind`/`deferred` rows, propose exact safe fixes, never hand-edit owned files. |
| **`lean-team`** | **Opt-in** (`--tools lean-team` / `--all-tools`) | Multi-agent orchestration (already wired). |
| **`token-audit`**, **`parallel-sessions`**, **`coordinate`**, **`update-models`** | **Not installed by default** | Repo-maintainer or specialized workflows; keep out of default user skill lists to avoid frontmatter token bloat. |

**Recommendation on merge vs split:** prefer **one merged `lean-agents` skill** (covering doctor, update, add/remove tools, and `--usage`) OR keep `lean-update` + refreshed `setup-doctor` as two tiny skills if preserving the `/lean-update` command name and existing user muscle memory is preferred. Keeping `/lean-update` as the OpenCode slash command pointing at the skill preserves backward compatibility either way.

---

## 5. Phase-2 Measurement Plan (approved 2026-12-07: local, Claude Haiku + agy Hydrogen)

### Harness & metric

- Reuse `tests/bench-savings.mjs` (#404) and the **prompt-token metric** (`inputTokens + cacheRead + cacheWrite`, #675) alongside **tool-call count**, **wall-clock time**, and **automated pass rate**.
- Harnesses (owner decision 2026-12-07: local only, one cheap model each, no OpenRouter): **Claude Code** with **Haiku** (`claude -p --model haiku --output-format json` in a throwaway HOME; **VERIFY** the usage/cache-token JSON fields) and **Antigravity CLI** with **Gemini Hydrogen** (`agy --model gemini-4-hydrogen-medium -p` in a throwaway HOME; **VERIFY** whether agy reports token usage at all, else fall back to tool-call count + wall-clock). `tests/bench-savings.mjs` drives only OpenCode today, so phase 2 starts by adding these two drivers.
- Note on #407: custom MCP proxies are out of scope since v2.0.0 (`README.md:188`), so Phase 2 compares each host's **native** mechanisms (OpenCode 2 native Code Mode, Claude Code `ToolSearch` / native hooks) against CLI, skill, MCP, and plugin arms.

### Tasks & arms

| Stage | Tool | Fixed tasks (synthetic local fixtures, no external web) | Arms | Runs (3 repeats × 2 harnesses) |
| --- | --- | --- | --- | --- |
| **2A (Priority)** | **Playwright** | `P1` open local HTML page, read `<h1>` + link count; `P2` fill form + submit + verify result; `P3` two-page nav + read console error | `mcp` (`@playwright/mcp`), `cli` (`@playwright/cli` + `--help`), `cli+skill` (`@playwright/cli` + skill) | 3 × 3 × 3 × 2 = **54 runs** |
| **2B** | **Serena** | `S1` find symbol + all callers in multi-file fixture; `S2` edit symbol body & pass test | `baseline` (built-in grep/read), `mcp-tools`, `mcp-repl` (`--agent-interface REPL`) | 2 × 3 × 3 × 2 = **36 runs** |
| **2B** | **Context Mode** | `C1` crashing function in 5,000-line log (`task8`); `C2` filter 100 KB test/JSON output | `baseline`, `mcp-only`, `plugin` (hooks + MCP + skills) | 2 × 3 × 3 × 2 = **36 runs** |
| **2B** | **`gh`** | `G1` query/filter structured PR/issue fixture (**VERIFY** offline mock `gh` or read-only public fixture) | `cli` (`--help`), `cli+skill` (`gh skill`) | 1 × 2 × 3 × 2 = **12 runs** |

### Budget (owner decision 2026-12-07)

- No paid API key: Claude Haiku runs on the owner's Claude login and Gemini Hydrogen on the owner's Antigravity plan, both locally on the Mac. Neither run uses OpenCode, OpenRouter or CI secrets.
- Per-stage token caps stay (`--max-tokens 1500000` for 2A, `2500000` for 2B), and a stage stops early with `partial: true` when a cap is reached.
- Results are written redacted to `results.json` / `results.md`.

---

## 6. Draft Follow-Up Issues (Not Yet Created)

### Issue A: Add `@playwright/cli` + skill wiring for terminal coding agents (with safe MCP migration)
- **Acceptance:**
  - Pin `@playwright/cli` in `core/pins.json` with npm integrity hash and `node: ">=20"`.
  - Install CLI + `playwright-cli` skill for `claude`, `opencode-v2`, `antigravity`, and `cursor` (gated behind Phase 2 results); keep `@playwright/mcp` for `vscode-copilot` and opt-in `playwright-extension`.
  - Existing users' MCP entries are never silently deleted without consent; `--uninstall` and `--remove-tools` cleanly undo both CLI (if lean-owned) and skill.
  - Real-binary CI (`real-macos` and `real-windows`) proves install, `playwright-cli --version`, skill presence, and full undo in a throwaway HOME.

### Issue B: Playwright MCP hygiene (`--isolated`, Node `>=20` pin range, output limits)
- **Acceptance:**
  - Update `core/pins.json` `playwright-mcp` `node` range from `>=18` to `>=20` (matching upstream `@playwright/mcp` `engines.node`).
  - Evaluate and add `--isolated` (or document multi-client profile lock conflict) and `--output-max-size` in `core/mcp.json` with `legacy` upgrade entries so `--update` migrates cleanly and `--uninstall` restores previous args.
  - Unit tests in `tests/` cover legacy upgrade and restore.

### Issue C: Evaluate Context Mode native plugin on OpenCode 2 and hooks/skills on VS Code
- **Acceptance:**
  - Verify `opencode plugin add context-mode` (pinned) on macOS and Windows in throwaway HOME CI, including Windows direct-Node compatibility and clean `--uninstall`.
  - Verify `context-mode setup --agents vscode` file writes and `--remove` cleanliness; adopt only if every write is reversible and does not overwrite user files.
  - Update `docs/compatibility.md` with verified results and pin bump from `2.1.7`.

### Issue D: Serena v2 per-agent contexts (`antigravity`, `vscode`) and REPL interface evaluation
- **Acceptance:**
  - Verify `antigravity` and `vscode` contexts exist in pinned Serena `v2.1.0`; wire `--context antigravity` in `scripts/lib/adapters/antigravity.mjs` and `--context vscode` in `scripts/lib/adapters/vscode-copilot.mjs`.
  - Based on Phase 2 benchmark results, decide whether to pass `--agent-interface REPL` by default or as an option.
  - Unit tests verify generated MCP args and clean `--uninstall`.

### Issue E: Wire RTK hook for VS Code Copilot and fix Antigravity RTK description
- **Acceptance:**
  - Add `rtk init -g --copilot` (undo: `rtk init -g --copilot --uninstall`) to `scripts/lib/adapters/vscode-copilot.mjs` when `rtk` is enabled.
  - Change Antigravity RTK step description in `scripts/lib/adapters/antigravity.mjs` from "RTK plugin for Antigravity" to "RTK rules file for Antigravity".
  - Real-binary CI proves `rtk init -g --copilot` install and `--uninstall` in a throwaway HOME; update `docs/compatibility.md`.

### Issue F: Refresh `setup-doctor` skill for v2 and install by default (or merge into `lean-agents` skill)
- **Acceptance:**
  - Rewrite `skills/setup-doctor/SKILL.md` for v2 (`npx -y lean-agents@<version> --doctor --json`, remove stale `install.sh` and `copilot mcp list` references) or merge into a single `lean-agents` skill keeping `/lean-update` working.
  - Enforce release-tag pin parity in `scripts/release.mjs` for any newly installed default skill.
  - Real Skills CLI CI verifies install and `--uninstall` across all supported agents.

### Issue G: Fix `orca-cli` skill pin drift (`v1.4.99` vs `orca-app` `1.4.280`)
- **Acceptance:**
  - Bump `orca-cli` skill pin in `core/pins.json` to match the current hybrid stub tag (or evaluate `orca skills install --skill orca-cli` when `orca` is on PATH).
  - Verify `npx skills add` + `remove` in throwaway HOME CI and document `orchestration` opt-in status in `docs/compatibility.md`.

---

## 7. Unverified Items (`VERIFY`)

- `microsoft/playwright-cli`: whether `npx skills add microsoft/playwright-cli#<tag> --skill playwright-cli -a <agent> -g -y` works identically to `playwright-cli install --skills --global`, and whether `playwright-cli` provides a built-in skill uninstall command.
- `playwright-cli attach --extension=chrome`: token env var (`PLAYWRIGHT_MCP_EXTENSION_TOKEN` or another), tab-group UX, and macOS/Windows parity vs `@playwright/mcp --extension`.
- `mksglu/context-mode` v2.2.9: `opencode plugin add context-mode` pinning + Windows behavior (no `.cmd` shim break), and exact files written/removed by `context-mode setup --agents vscode` / `--remove`.
- `oraios/serena` v2.1.0: whether `antigravity.yml` and `vscode.yml` contexts exist in the pinned `v2.1.0` tag (verified on `main` 2026-12-07) and whether `v2.1.0` defaults to `tools` or `REPL`.
- `rtk` v1.2.0+: exact files written and removed by `rtk init -g --copilot` and `rtk init -g --copilot --uninstall` in a throwaway HOME.
- `gh skill install cli/cli gh --scope user`: which agent skill directories it writes to, how it interacts with `npx skills`, and its exact uninstall command.
- Claude Code headless `-p --output-format json` cache-token field parity for Phase 2 benchmarks.
