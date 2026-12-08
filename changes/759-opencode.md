### Fixed
- Windows: the VS Code and ponytail `%APPDATA%` logic now shares one helper that reads the real home captured at import, so `--home` never reaches the real `%APPDATA%` (#759)
- OpenCode: `--doctor` no longer reports a path that does not exist for a stale copilot-usage meter whose target file was deleted (#759)
