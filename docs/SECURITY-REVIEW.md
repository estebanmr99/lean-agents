# Security review before you install

Paste the prompt below into the agent you already use (VS Code Copilot, Cursor, Claude Code, OpenCode, Antigravity) with this repository open. The agent checks lean-agents against your company's rules **before** anything is installed. The lists after the prompt are the reference it compares against.

## The prompt

```text
You are reviewing the lean-agents repository before I install it on this machine. Do not run the
installer for real and do not change any file outside a temporary directory.

1. Read docs/SECURITY-REVIEW.md (this file), docs/privacy.md and docs/compatibility.md.
2. Check that the lists in docs/SECURITY-REVIEW.md match the code: scripts/lean.mjs,
   scripts/lib/system.mjs, scripts/lib/network.mjs, scripts/lib/adapters/*.mjs,
   core/mcp.json, install.sh and install.ps1. Report anything the code does that the lists miss.
3. Run a preview in a throwaway HOME and compare it with the lists:
     node scripts/lean.mjs --home "$(mktemp -d)" --no-exec --yes --dry-run \
       --agents claude,opencode-v2,antigravity --all-tools --network off
   (PowerShell: --home "$env:TEMP\lean-review").
4. Find my company's rules for developer tools, proxies, telemetry and third-party software:
   - If you have a wiki or documentation MCP server,
     search it for: proxy, certificate, CA, allowed software, AI tools, telemetry, npm registry.
   - If you have a browser tool, open the internal IT pages I name.
   - If you have neither, STOP and ask me to paste the relevant internal IT or proxy wiki pages.
     Do not guess the policy.
5. Answer with:
   - A table: item (file, command, host or tool) | what it does | allowed by policy? (yes / no /
     unclear, with the policy quote) | what to change.
   - The proxy and CA variables I need to set (HTTPS_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS, ...),
     using docs/compatibility.md "Proxy and corporate CA". Never ask me for a proxy password; tell me
     to set it in my own shell.
   - Which network preset fits (--network off for most company machines) and which tools to leave out.
   - The exact install command to run, starting with --dry-run.
```

## Files written

Most paths are under your home folder; opt-in harness installs can also use package managers and a per-user Windows application directory and PATH value. Existing files are backed up to `~/.config/lean-agents/backups/` first; JSON files are edited key by key and keep your comments and values; `--uninstall` undoes all of it.

| Path | When |
| --- | --- |
| `~/.config/lean-agents/AGENTS.md`, `state.json`, `backups/` | always |
| `$XDG_CONFIG_HOME/lean-agents/team.json` or `~/.config/lean-agents/team.json` | only when `lean-team` is selected; user values are kept and unchanged managed keys are removed by `--uninstall` |
| `%LOCALAPPDATA%\agy\bin\agy.exe`, `%LOCALAPPDATA%\agy\.lean-owner`, `%LOCALAPPDATA%\agy\.lean-path` | only for opt-in Windows Antigravity CLI `--install-harness`; hash-checked binary and ownership markers, removed safely on `--uninstall` |
| User `Path` registry value (`HKCU\Environment`) | only for opt-in Windows Antigravity CLI `--install-harness`; edited as `REG_EXPAND_SZ`; its managed entry is removed on uninstall only when the binary is still hash-matched, otherwise the modified binary and PATH entry are kept |
| `~/.claude/CLAUDE.md` (marked block), `settings.json`, `agents/*.md`, `.i-have-adhd-always` | Claude Code |
| `~/.config/opencode/opencode.jsonc`, `agents/*.md`, `commands/lean-team.md` (when selected), `plugins/i-have-adhd.ts`, `vendor/i-have-adhd/`, `.i-have-adhd-always`, `dcp.jsonc` (with DCP) | OpenCode 2 (`$XDG_CONFIG_HOME` if set) |
| `~/.gemini/config/rules/lean-agents.md`, `agents/*.md`, `mcp_config.json` | Antigravity CLI |
| `~/.config/ponytail/config.json` (`%APPDATA%\ponytail` on Windows) | Ponytail |
| `~/.config/lean-agents/notes/<item>.md` | only if you paste docs or IT notes for an undocumented setting; never applied automatically |
| `~/.claude/skills/`, `~/.agents/skills/` | Caveman, i-have-adhd, lean-update, setup-doctor, clean-slate and lean-team skills (written by the Skills CLI) |

Third-party tools also write their own files when lean-agents runs them (for example `rtk init` adds a hook or plugin, `claude plugin install` fills `~/.claude/plugins/`).

## Commands run

Only after you approve the plan, and never with admin rights. `--dry-run` prints the exact list for your choices.

| Command | Why |
| --- | --- |
| `brew install jq`, `rtk`, `uv`, `git`, `gh` or `winget install --id jqlang.jq`, `rtk-ai.rtk`, `astral-sh.uv`, `Git.Git`, `GitHub.cli` (`--scope user`) | missing prerequisites; `gh` and `jq` only when asked |
| `npm install -g context-mode@2.2.11` | Context Mode |
| `npm i -g @anthropic-ai/claude-code@2.1.332`, `npm i -g @opencode/cli@2.4.6` | missing harnesses only with experimental `--install-harness` in the real home; `npm rm -g` undo commands are **VERIFY** |
| `brew install --cask antigravity-cli` / `brew upgrade --cask antigravity-cli` | macOS Antigravity harness with experimental `--install-harness`; cask update/uninstall behavior **VERIFY** |
| `curl.exe` retry download, SHA-256 verification, PowerShell ZIP extraction | Windows Antigravity harness with experimental `--install-harness`; writes `%LOCALAPPDATA%\agy\bin\agy.exe` and the User `Path` registry value; uninstall preserves modified binaries |
| `rtk init -g …` (per agent) | RTK hook or plugin |
| `claude plugin marketplace add …`, `claude plugin install …`, `claude mcp add --scope user …` | Claude Code plugins and MCP servers |
| `claude plugin marketplace add google/elephant-goldfish-model#v0.2.0`, `claude plugin install egm@egm` | EGM is experimental and opt-in; Antigravity shows a manual note because its source cannot be pinned. Claude plugin uninstall and marketplace removal are **VERIFY**. |
| `npx -y skills@<pin> add owner/repo#<tag> …` / `skills@<pin> remove …` | Caveman, i-have-adhd, orca-cli, lean-update, setup-doctor, clean-slate and lean-team skills |
| `git clone --depth 1 --branch <tag> https://github.com/ayghri/i-have-adhd …` | i-have-adhd for OpenCode |
| `node scripts/adhd-skill.mjs …` | local edit of the installed i-have-adhd skill |

Bootstrap only: `install.sh` / `install.ps1` may run `git clone` or `git fetch` of this repository and `npm ci --omit=dev` (packages `jsonc-parser` and `@clack/prompts`).

## Run-time fetches

Separate from the install-time commands above: code the agents download every time an MCP server starts or a skill is installed. Each one is pinned to an exact version or tag in `core/pins.json`, with the day verified and the CI job that proves it. `--doctor` flags a recorded pin that no longer matches the file.

| Fetch | Pin key in `core/pins.json` | Not pinned |
| --- | --- | --- |
| `npx -y @playwright/mcp@<pin>` (also `--extension`): removed in 2.9.0 (#923); lean no longer fetches it, `--update` only removes the entries 2.6-2.8 wrote | none (pin removed) | |
| `npm install -g @playwright/cli@<pin>` and `npx -y skills@<pin> add microsoft/playwright-cli#<sha> --skill playwright-cli` (#777: the CLI + skill that replace the MCP server for Claude Code, OpenCode 2 and Antigravity; undone by `npm uninstall -g` and `skills remove`) | `playwright-cli` | the skill is pinned by 40-hex commit SHA (`core/pins.json`, checked by `scripts/verify-pins.mjs`); the npm package by version and integrity |
| `npx -y context-mode@<pin>`, the Context Mode Claude plugin (tag and commit) | `context-mode`, `context-mode-plugin` | |
| `npx -y codeburn@<pin>`, `@tarquinen/opencode-dcp@<pin>` (OpenCode 2 `plugins` entry in `opencode.jsonc`) | `codeburn`, `opencode-dcp` | |
| `npx -y skills@<pin>` and the skill sources `owner/repo#<commit>` (the tag while a commit is not recorded) | `skills-cli`, `caveman`, `i-have-adhd`, `lean-update`, `setup-doctor`, `clean-slate`, `lean-team`, `orca-cli` | |
| `curl` for the terminal app installers | `orca-app`, `warp-app` | |
| `@dietrichgebert/ponytail@<pin>` (npm) and the Ponytail plugin (tag), `warp-opencode` | `ponytail`, `ponytail-plugin`, `warp-opencode` | |
| Warp Claude Code plugin marketplace (`warpdotdev/claude-code-warp#<commit>`) | `warp-claude-plugin` | |
| Google EGM plugin marketplace | `egm` (`v0.2.0`, pinned source commit) | prompt-only skills; manifests show no hooks or MCP servers. Network behavior and Claude uninstall/marketplace removal are **VERIFY**. Antigravity is manual-only because lean-agents cannot pin it. |
| Serena (`uvx --from git+https://github.com/oraios/serena@<commit>`) | `serena` | |
| Bun zip, the Antigravity CLI Windows zip and the agent installers (claude.ai, opencode.ai, antigravity.google, cursor.com, also its Windows script), the Homebrew installer (pinned by commit, run only on a Mac without Homebrew), checked by SHA256. Cursor's installer downloads a tarball that is not checked (#206) | `bun`, `antigravity-cli-win`, `claude-installer`, `claude-installer-win`, `opencode-installer`, `antigravity-installer`, `cursor-installer`, `cursor-installer-win`, `homebrew-installer` | |
| Agent CLIs from experimental `--install-harness`; CI-only harness CLIs | `claude-code`, `opencode-v2`, `antigravity-cli-win` | npm undo commands and Homebrew cask management are **VERIFY** |
| jq, RTK, `gh` (brew, winget), `uv` | `jq`, `rtk`, `uv`, `gh` | latest from their source; the pin is a known-good version and a minimum, never forced (#182) |
| Antigravity CLI cask (`brew install --cask antigravity-cli`) | `antigravity-cask` | Homebrew cannot pin or hash-check it (#147); the pin records the version checked, reported only |
| Antigravity App cask (`brew install --cask antigravity`, opt-in `--antigravity-app`) | `antigravity-app-cask` | Same as the CLI cask: the current cask, reported only; never run on a managed machine or over an installed App (#898). Windows: winget `Google.Antigravity`, unpinned |

A green `ci-latest` run opens one pin-bump PR when upstream ships a newer version; pins change only after you merge it (`skills/update-models`, section "Tool versions").

## Network hosts

At install time, through your proxy if one is set (the `real-proxy` CI job prints every host it saw):

| Host | Used by |
| --- | --- |
| `github.com`, `raw.githubusercontent.com`, `codeload.github.com`, `objects.githubusercontent.com` | this repository, Claude plugin marketplaces (including EGM), Skills CLI, i-have-adhd, Serena source, GitHub release downloads |
| `registry.npmjs.org` | npm and npx packages |
| `ghcr.io`, `formulae.brew.sh` | Homebrew bottles (macOS, Linux) |
| `cdn.winget.microsoft.com` and each package's own download host | winget (Windows) |
| `pypi.org`, `files.pythonhosted.org` | uv when it first runs Serena |

When the agents run, they also reach their own model providers, and MCP servers start with `npx` or `uvx` (which may download again). Playwright MCP downloads a browser the first time it needs one. **VERIFY:** the exact winget and Playwright download hosts.

## Third-party tools

Each one comes from its upstream source; the README "Credits" paragraph links each one's repository or package. Upstream licenses are not vendored here: check each project's repository before redistributing it.

| Tool | Default | Phones home? |
| --- | --- | --- |
| RTK | always | telemetry is opt-in (`rtk telemetry enable`) |
| Context Mode | always | none documented |
| Serena, Playwright MCP, Ponytail, Caveman, i-have-adhd, Codeburn | optional | Caveman telemetry is on by default (off with `DO_NOT_TRACK=1`); others: see [compatibility.md](compatibility.md#outbound-switches) |
| DCP | optional, OpenCode 2 only | **VERIFY** |
| EGM | optional | prompt-only skills; manifests show no hooks/MCP; network behavior **VERIFY** |
| GitHub CLI | only when asked | telemetry: `GH_TELEMETRY=false` |

OpenCode 2 is installed by lean-agents only when explicitly requested with experimental `--install-harness`; otherwise, install it yourself with upstream's `curl https://opencode.ai/v2/install | bash`. On Windows the upstream installer downloads an npm tarball (`@opencode/cli-windows-x64`) over HTTPS and checks no checksum: the registry's `dist.integrity` is not compared. On a work PC, review the script first (real install, #32, 2026-11-05).

lean-agents never asks for, stores or prints API keys, tokens or proxy passwords. Logins (`gh auth login`, `/login`, `/connect`) stay with you.
