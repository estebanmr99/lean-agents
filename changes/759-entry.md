### Fixed
- A failed `--uninstall`, `--remove-tools` or `--update` prints its output, and the closing backup folder lines, with the home path and user name redacted (#759)
- `--remove-tools egm|codeburn` on a saved stateless tool drops it from the setup instead of offering an empty "0 files, 0 commands" removal (#759)
- `scripts/check.mjs` fails when every check was skipped, and its success line names how many were skipped (#759)

### Docs
- The `--project` help line, the `--remove-tools` section of the lean-update skill, the DCP/Codeburn/Ponytail/i-have-adhd pin notes and the `core/tiers.json` comment now match the code (#759)
- The `install.sh` header describes when `NODE_EXTRA_CA_CERTS` reaches curl; a dry run from a temp copy on Windows prints the folder the engine runs from, and release notes say so when a shallow clone has no tags to list tool versions from (#759)
