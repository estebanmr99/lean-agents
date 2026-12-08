### Fixed
- OpenCode and VS Code Copilot: `winAppData` follows the real home instead of a path captured at import, so a Windows `--home` run never writes to `%APPDATA%` (#759)
- OpenCode: `--doctor` no longer reports a path that does not exist for a stale copilot-usage meter whose target file was deleted (#759)
- OpenCode, Antigravity and Cursor: serena always gets `--context <value>` from the core command; the adapter no longer depends on the caller passing a client (#759)
