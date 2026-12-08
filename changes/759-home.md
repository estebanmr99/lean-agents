### Fixed
- `--doctor`'s project Node check now stops at home even when the cwd reaches it through a realpath (macOS `/var` -> `/private/var`) (#759)
- Windows Bun undo removes the copy in the `--home` directory, never the real home's `~/.bun` (#759)
- A `~` plugin entry is resolved with the engine's home, not `process.env.HOME` (#759)
