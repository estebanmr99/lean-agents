### Fixed
- `state.json` is now replaced atomically, so a crash or full disk mid-write no longer truncates the undo record (#748)
- a JSON or JSONC settings file that does not parse is skipped and reported instead of being rewritten as `{}` (#748)
