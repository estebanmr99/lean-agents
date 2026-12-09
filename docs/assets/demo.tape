# Rendered by .github/workflows/assets.yml in a throwaway HOME; dry run only.
Output docs/assets/demo-dry-run.gif

Set Shell "bash"
Set Theme "Catppuccin Mocha"
Set FontSize 16
Set Width 1200
Set Height 720
Set Padding 20
Set TypingSpeed 35ms

Hide
Type 'export HOME="$(mktemp -d)"; unset XDG_CONFIG_HOME; clear'
Enter
Sleep 500ms
Show

Sleep 500ms
Type 'node scripts/lean.mjs --home "$HOME" --dry-run --yes --no-exec --agents claude,opencode-v2 --tools serena,caveman'
Sleep 800ms
Enter
Sleep 8s