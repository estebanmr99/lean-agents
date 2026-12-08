### Fixed
- The Orca update tests no longer skip on Windows: they run the same POSIX script through `bash` (Git Bash there) (#759)
- The OpenCode undo test stops rewriting `os.homedir()`, which the spawned undo script never saw (#759)
- Tests read the tool Node version from `core/pins.json` instead of copying `24.22.2` into every file (#759)
- `skills-frontmatter` accepts an `## Examples` heading in a CRLF checkout, and `outbound-off-agents` removes its temp homes (#759)
- `real-interactive.py` reads the Context Mode Node floor from the pins instead of a hard-coded copy (#759)
- `fsops-only` counts `openSync` calls that write, so a direct write cannot slip past the fsops rule (#760)
