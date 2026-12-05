# Native Claude Code + pinned OpenCode 2 zip + Node switch on Windows (#707), throwaway USERPROFILE. Used by CI.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$pins = (Get-Content (Join-Path $repo 'core\pins.json') -Raw | ConvertFrom-Json).pins
# Native claude + pinned opencode-v2 zip + Node switch (#707).
$nativeDir = Join-Path $env:RUNNER_TEMP "lean-native-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $nativeDir | Out-Null
$savedProfile = $env:USERPROFILE; $savedHome = $env:HOME; $savedXdg = $env:XDG_CONFIG_HOME
$savedLocal = $env:LOCALAPPDATA; $savedAppData = $env:APPDATA; $savedPath = $env:Path
try {
  $env:USERPROFILE = $nativeDir
  $env:HOME = $nativeDir
  $env:XDG_CONFIG_HOME = "$nativeDir\.config"
  $env:LOCALAPPDATA = "$nativeDir\AppData\Local"
  $env:APPDATA = "$nativeDir\AppData\Roaming"
  # The runner's own opencode (job setup) would count as yours and be skipped.
  $env:Path = (($savedPath -split ';') | Where-Object { $_ -and $_ -notmatch '\\\.local\\bin\\?$|\\\.opencode\\bin\\?$' }) -join ';'
  $claudePin = $pins.'claude-code'.version
  $ocPin = $pins.'opencode-v2'.version
  if (-not $claudePin -or -not $ocPin) { throw "missing pin in core/pins.json: claude-code='$claudePin' opencode-v2='$ocPin'" }
  $nativeOut = (& node "$repo\scripts\lean.mjs" --home $nativeDir --yes --install-harness claude,opencode-v2 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { throw "native --install-harness failed ($LASTEXITCODE): $nativeOut" }
  $claudeVer = (& "$nativeDir\.local\bin\claude.exe" --version 2>&1 | Out-String)
  if ($claudeVer -notmatch [regex]::Escape($claudePin)) { throw "claude --version mismatch: $claudeVer" }
  $ocVer = (& "$nativeDir\.opencode\bin\opencode.exe" --version 2>&1 | Out-String)
  if ($ocVer -notmatch [regex]::Escape($ocPin)) { throw "opencode --version mismatch: $ocVer" }
  $npmList = (& npm ls -g @anthropic-ai/claude-code 2>&1 | Out-String)
  if ($LASTEXITCODE -eq 0 -and $npmList -match '@anthropic-ai/claude-code') { throw "claude should not be installed via npm: $npmList" }

  $curNode = (& node -v).Trim()
  $altNodeDir = $null
  foreach ($root in @('C:\hostedtoolcache\windows\node', $env:NVM_HOME)) {
    if ($root -and (Test-Path $root)) {
      foreach ($exe in Get-ChildItem -Path $root -Filter 'node.exe' -Recurse -Depth 3 -ErrorAction SilentlyContinue) {
        $v = (& $exe.FullName -v 2>$null).Trim()
        $parts = ($v -replace '^v','').Split('.')
        $okFloor = $parts.Count -ge 2 -and ([int]$parts[0] -gt 22 -or ([int]$parts[0] -eq 22 -and [int]$parts[1] -ge 20))
        if ($v -and $v -ne $curNode -and $okFloor) { $altNodeDir = $exe.DirectoryName; break }
      }
    }
    if ($altNodeDir) { break }
  }
  if ($altNodeDir) {
    # A new terminal would read the user PATH the installers wrote.
    $env:Path = "$altNodeDir;$nativeDir\.local\bin;$nativeDir\.opencode\bin;$env:Path"
    # npm -g on Windows uses %APPDATA%\npm, so context-mode may be reinstalled on the recorded Node; never on the new one.
    $altVer = (& "$altNodeDir\node.exe" -v).Trim().TrimStart('v')
    $updOut = (& node "$repo\scripts\lean.mjs" --home $nativeDir --update --yes 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { throw "Node-switch --update failed ($LASTEXITCODE): $updOut" }
    $reinstall = ($updOut -split "`n") | Where-Object { $_ -match "install claude|install opencode-v2|install context-mode on Node $altVer" -and $_ -notmatch 'already there, skipped' }
    if ($reinstall) { throw "Node switch triggered unexpected install: $updOut" }
  } else {
    Write-Host 'SKIP  node-switch: only one Node >= 22.20.0 installed'
  }
  $unOut = (& node "$repo\scripts\lean.mjs" --home $nativeDir --uninstall --yes 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { throw "native --uninstall failed ($LASTEXITCODE): $unOut" }
  if (Test-Path "$nativeDir\.local\bin\claude.exe") { throw 'claude.exe was not removed by --uninstall' }
  if (Test-Path "$nativeDir\.opencode\bin\opencode.exe") { throw 'opencode.exe was not removed by --uninstall' }
} finally {
  $env:USERPROFILE = $savedProfile; $env:HOME = $savedHome; $env:XDG_CONFIG_HOME = $savedXdg
  $env:LOCALAPPDATA = $savedLocal; $env:APPDATA = $savedAppData; $env:Path = $savedPath
  Remove-Item -Recurse -Force $nativeDir -ErrorAction SilentlyContinue
}
