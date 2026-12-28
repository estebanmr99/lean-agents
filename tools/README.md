# Third-party tools

lean-agents installs these from upstream and never vendors them. Each one is optional except RTK and Context Mode. The exact commands per agent live in `scripts/lib/adapters/` and are listed in [docs/manual-install.md](../docs/manual-install.md). To propose a new tool, see [CONTRIBUTING.md](../CONTRIBUTING.md#proposing-a-tool).

| Tool | What it does | License | Upstream |
| --- | --- | --- | --- |
| RTK | Compresses shell output before the agent reads it | see repo (OSS edition: Apache-2.0) | [rtk-ai/rtk](https://github.com/rtk-ai/rtk) |
| Context Mode | Keeps large tool outputs out of the context window | Elastic License 2.0 | [mksglu/context-mode](https://github.com/mksglu/context-mode) |
| Serena | Symbol-level code navigation via language servers | see repo | [oraios/serena](https://github.com/oraios/serena) |
| Playwright CLI | Browser automation from the terminal, with its `playwright-cli` skill | see repo | [microsoft/playwright-cli](https://github.com/microsoft/playwright-cli) |
| Ponytail | Code-quality guidance each turn, `/ponytail-audit` | see repo | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) |
| i-have-adhd | Skimmable, action-first answers | see repo | [ayghri/i-have-adhd](https://github.com/ayghri/i-have-adhd) |
| Caveman | Extra-compressed answers on request | see repo | [juliusbrussee/caveman](https://github.com/juliusbrussee/caveman) |
| DCP | Prunes stale tool output to keep OpenCode 2 sessions short | AGPL-3.0 | [Opencode-DCP/opencode-dynamic-context-pruning](https://github.com/Opencode-DCP/opencode-dynamic-context-pruning) |
| Codeburn | Usage and cost report across agents, run with `npx` | MIT | [getagentseal/codeburn](https://github.com/getagentseal/codeburn) |

i-have-adhd ships with `disable-model-invocation: true`, so a prompt cannot load it: only `/i-have-adhd` or the always-on flag (`--adhd-always`) can. lean-agents sets it to `false` in the installed copies, so an agent can load it when asked. A plugin update resets it; the doctor reports that, and `--update` applies it again. `--uninstall` restores it.
