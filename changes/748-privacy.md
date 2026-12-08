### Security
- With outbound off, lean-agents grants no web tool to the subagents it writes: Antigravity `research` drops `search_web` and `read_url_content`, and every OpenCode 2 subagent denies `webfetch` and `websearch`. Agents without a tool list keep their harness defaults; the full denial is tracked in https://github.com/estebanmr99/lean-agents/issues/765 (#748)
