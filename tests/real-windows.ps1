# Real tool installs on Windows through install.ps1, with OpenCode 2.x. Used by CI.
# The USERPROFILE has a space on purpose: paths must survive Windows quoting and .cmd shim handling.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
. "$PSScriptRoot\Invoke-RetryDownload.ps1"
$pins = (Get-Content (Join-Path $repo 'core\pins.json') -Raw | ConvertFrom-Json).pins
$rtkVer = $pins.rtk.version
$ctxVer = $pins.'context-mode'.version

$dir = Join-Path $env:RUNNER_TEMP "lean agents $([guid]::NewGuid())"
New-Item -ItemType Directory -Path $dir | Out-Null
$env:USERPROFILE = $dir
$env:HOME = $dir
$env:APPDATA = "$dir\AppData\Roaming"
$env:LOCALAPPDATA = "$dir\AppData\Local"
$env:XDG_CONFIG_HOME = "$dir\.config"
$env:NPM_CONFIG_PREFIX = "$dir\npm"
New-Item -ItemType Directory -Path $env:NPM_CONFIG_PREFIX | Out-Null
$env:Path = "$dir\npm;$env:Path"

opencode --version

# winget is not on the runner image, so this also proves the release zip route.
$rtkDir = "$dir\tools\rtk"
Invoke-RetryDownload "https://github.com/rtk-ai/rtk/releases/download/$rtkVer/rtk-x86_64-pc-windows-msvc.zip" "$dir\rtk.zip"
Expand-Archive "$dir\rtk.zip" $rtkDir
if (-not (Test-Path "$rtkDir\rtk.exe")) { throw 'rtk.exe is not at the top of the release zip' }

# Pre-install context-mode globally so Windows direct node.exe + cli.mjs resolution is exercised too.
npm install -g "context-mode@$ctxVer"
if ($LASTEXITCODE -ne 0) { throw "npm install context-mode@$ctxVer failed" }

function Get-UserPath { [Environment]::GetEnvironmentVariable('Path', 'User') -split ';' }

& "$repo\install.ps1" -Yes -Agents opencode-v2 -Tools caveman, copilot-usage -Privacy standard -Profile github-copilot -Lang en -NoGh -NoBun
if ((Get-UserPath) -notcontains $rtkDir) { throw 'rtk folder was not added to the user PATH' }
if (-not (Test-Path "$dir\.agents\skills\caveman\SKILL.md")) { throw 'Caveman skills did not arrive' }
if (-not (Test-Path "$dir\.config\opencode\plugins\lean-copilot-usage\tui.js")) { throw 'copilot-usage plugin file is missing' }
if (Test-Path "$dir\.config\opencode\tui.json") { throw 'tui.json should not be created on OpenCode 2' }

# Verify Context Mode uses direct node.exe + cli.mjs with --agent opencode (not bare npx).
$cfg = Get-Content "$dir\.config\opencode\opencode.jsonc" -Raw | ConvertFrom-Json
$ctxCmd = $cfg.mcp.servers.'context-mode'.command
if ($ctxCmd[0] -notmatch 'node(\.exe)?$') { throw "Context Mode on Windows should use direct node.exe, got: $($ctxCmd -join ' ')" }
if (($ctxCmd -join ' ') -notmatch '--agent opencode') { throw "Context Mode missing --agent opencode: $($ctxCmd -join ' ')" }

# rtk ignores USERPROFILE and uses the OS profile folder, here the disposable runner's.
$rtkPlugin = "$([Environment]::GetFolderPath('UserProfile'))\.config\opencode\plugins\rtk.ts"
if (-not (Test-Path $rtkPlugin)) { throw 'RTK plugin is missing' }

& "$repo\install.ps1" -Doctor

opencode debug agents | Tee-Object -Variable agents
foreach ($name in 'explore', 'research', 'review', 'debug', 'planner') {
  if (($agents -join "`n") -notmatch $name) { throw "subagent $name not loaded" }
  $md = Get-Content "$dir\.config\opencode\agents\$name.md" -Raw
  if ($md -notmatch '(?m)^model:\s+\S+') { throw "subagent $name is missing model:" }
}

& "$repo\install.ps1" -Uninstall -Yes
if ((Get-UserPath) -contains $rtkDir) { throw 'rtk folder was not removed from the user PATH' }
if (Test-Path $rtkPlugin) { throw 'RTK plugin was not removed' }
if (Test-Path "$dir\.agents\skills\caveman") { throw 'Caveman skills were not removed' }
if (Test-Path "$dir\.config\opencode\plugins\lean-copilot-usage\tui.js") { throw 'copilot-usage plugin was not removed' }

$harnessDir = Join-Path $env:RUNNER_TEMP "lean-harness-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $harnessDir | Out-Null
try {
  $harnessOut = (& node "$repo\scripts\lean.mjs" --home $harnessDir --yes --no-exec --install-harness claude,opencode-v2 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { throw "lean.mjs --install-harness failed ($LASTEXITCODE): $harnessOut" }
  if ($harnessOut -match 'plan for no agents') { throw "unexpected 'plan for no agents' in output: $harnessOut" }
  if (-not (Test-Path "$harnessDir\.claude\CLAUDE.md")) { throw 'Claude Code rules file is missing after --install-harness' }
  if (-not (Test-Path "$harnessDir\.config\opencode\opencode.jsonc")) { throw 'OpenCode 2 config is missing after --install-harness' }
} finally {
  Remove-Item -Recurse -Force $harnessDir -ErrorAction SilentlyContinue
}

# Native claude + pinned opencode-v2 zip + Node switch (#707).
# --update refuses while an opencode process runs; the earlier steps started one.
opencode service stop 2>&1 | Out-Null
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
    $updOut = (& node "$repo\scripts\lean.mjs" --home $nativeDir --update --yes 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { throw "Node-switch --update failed ($LASTEXITCODE): $updOut" }
    $reinstall = ($updOut -split "`n") | Where-Object { $_ -match 'install claude|install opencode-v2|install context-mode' -and $_ -notmatch 'already there, skipped' }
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
