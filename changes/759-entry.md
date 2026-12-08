### Fixed
- A failed undo during `--update --node` (removing the copy under the old Node) prints its output with the home path and user name masked, in the terminal, `--verbose` and `--json`; the closing `Backups:` line and the `--json` command list are masked the same way (#759)
- `scripts/check.mjs` fails when every check was skipped (nothing ran is not green), treats Node as always present since its steps run through `process.execPath` (`availableTools`), and its success line names how many checks were skipped (#759)

### Docs
- The `--project` help line, the `--remove-tools` section of the lean-update skill, the DCP/Codeburn/Ponytail/i-have-adhd pin notes and the `core/tiers.json` comment now match the code (#759)
- The `install.sh` header describes when `NODE_EXTRA_CA_CERTS` reaches curl; a dry run from a temp copy on Windows prints the folder the engine runs from, and release notes say so when a shallow clone has no tags to list tool versions from (#759)
