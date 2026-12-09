# Rendered by .github/workflows/assets.yml in a throwaway HOME; install then uninstall.
Output docs/assets/demo-uninstall.gif

Set Shell "bash"
Set Theme "Catppuccin Mocha"
Set FontSize 16
Set Width 1200
Set Height 720
Set Padding 20
Set TypingSpeed 35ms

Hide
Type 'export HOME="$(mktemp -d)"; unset XDG_CONFIG_HOME; node scripts/lean.mjs --home "$HOME" --yes --no-exec --agents claude >/dev/null && clear'
Enter
Sleep 6s
Show

Sleep 500ms
Type 'node scripts/lean.mjs --home "$HOME" --uninstall --yes --no-exec'
Sleep 800ms
Enter
Sleep 8s