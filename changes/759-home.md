### Fixed
- `--doctor`'s project Node check now stops at home even when the cwd reaches it through a symlink or realpath (macOS `/var` -> `/private/var`); a `package.json` in home itself, or above it, is not used (#759)
- Windows Bun undo removes the copy in the `--home` directory, never the real home's `~/.bun` (#759)
- A `~` plugin entry is resolved with the engine's home, not `process.env.HOME` (#759)
