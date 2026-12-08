### Fixed
- Windows with `--home`: `%APPDATA%` is compared against the real home captured at import, so a temp run no longer writes ponytail and VS Code settings to the real `%APPDATA%` (#759)
- OpenCode: `--doctor` no longer reports a path that does not exist for a stale copilot-usage meter whose target file was deleted (#759)
