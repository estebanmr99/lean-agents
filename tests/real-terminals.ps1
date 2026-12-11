# Orca user-env writes on Windows with the real engine, throwaway USERPROFILE: telemetry env and loopback NO_PROXY
# go to the runner's real user env, so every touched variable is restored in `finally`. `npx` is stubbed
# (no network); the point is the env write and its undo. The optional Orca app is installed from one older
# release, then --update must adopt it, move it to the pin, and --uninstall must leave it alone. Used by CI.
$ErrorActionPreference = 'Stop'
# It writes your real Windows user env (restored in `finally`) and installs Orca: never on a working machine.
if (-not $env:CI) { throw 'real-terminals.ps1 runs in CI only' }
$repo = Split-Path $PSScriptRoot

$dir = Join-Path $(if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }) "lean agents $([guid]::NewGuid())"
New-Item -ItemType Directory -Path "$dir\stub" | Out-Null
Set-Content "$dir\stub\npx.cmd" '@exit /b 0' -Encoding ascii

$names = 'NO_PROXY', 'DO_NOT_TRACK', 'ORCA_TELEMETRY_DISABLED'
function Get-UserEnv($n) { [Environment]::GetEnvironmentVariable($n, 'User') }
function Write-UserEnv($n, $v) { [Environment]::SetEnvironmentVariable($n, $v, 'User') }
function Assert-Eq($what, $got, $want) { if ($got -ne $want) { throw "$what`: expected '$want', got '$got'" } }
$saved = @{}
foreach ($n in $names) { $saved[$n] = Get-UserEnv $n }
$machineNoProxy = [Environment]::GetEnvironmentVariable('NO_PROXY', 'Machine')
$saveProfile = $env:USERPROFILE
$saveLocalAppData = $env:LOCALAPPDATA
$savePath = $env:Path
$saveXdg = $env:XDG_CONFIG_HOME
$saveCopilotHome = $env:COPILOT_HOME
$appdir = $null

function Get-OrcaVersion {
  $keys = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  (Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'Orca' } | Select-Object -First 1).DisplayVersion
}

function Invoke-Lean($rest) {
  node "$repo\scripts\lean.mjs" @rest
  if ($LASTEXITCODE -ne 0) { throw "lean.mjs $($rest -join ' ') failed" }
}
$install = '--yes', '--agents', 'cursor', '--no-tools', '--terminal', 'orca', '--network', 'off', '--lang', 'en'

try {
  $env:USERPROFILE = $dir
  $env:HOME = $dir
  $env:APPDATA = "$dir\AppData\Roaming"
  $env:Path = "$dir\stub;$env:Path"
  # Only what the runner's PATH has is offered: install.ps1 bought OpenCode 2 for the 'install' group, not this one. The fake
  # agent CLIs promise OpenCode 2, so the Orca skills step (claude, opencode2, antigravity, copilot) is in the plan (#842).
  foreach ($a in 'claude', 'agy', 'code') { Set-Content "$dir\stub\$a.cmd" '@echo 2.0.0' -Encoding ascii }
  # Only the engine's process sees the proxy; the stubbed npx never touches the network.
  $env:HTTPS_PROXY = 'http://proxy.invalid:8080'

  # 1. You already have a NO_PROXY and your own ORCA_TELEMETRY_DISABLED: both are kept.
  Write-UserEnv 'NO_PROXY' 'corp.invalid,localhost'
  Write-UserEnv 'DO_NOT_TRACK' $null
  Write-UserEnv 'ORCA_TELEMETRY_DISABLED' '0'
  Invoke-Lean $install
  Assert-Eq 'NO_PROXY after install' (Get-UserEnv 'NO_PROXY') 'corp.invalid,localhost,127.0.0.1,::1'
  Assert-Eq 'DO_NOT_TRACK after install' (Get-UserEnv 'DO_NOT_TRACK') '1'
  Assert-Eq 'ORCA_TELEMETRY_DISABLED after install' (Get-UserEnv 'ORCA_TELEMETRY_DISABLED') '0'

  # Git Bash gets the same loopback entries from its own block, without losing the ones it inherits.
  $bash = "$env:ProgramFiles\Git\bin\bash.exe"
  if (-not (Test-Path $bash)) { throw 'Git Bash is not on the runner' }
  $env:NO_PROXY = 'corp.invalid,localhost'
  $np = (& $bash -ic 'echo "NP=$NO_PROXY"' 2>$null | Select-String '^NP=').Line
  Assert-Eq 'NO_PROXY in Git Bash' $np 'NP=corp.invalid,localhost,127.0.0.1,::1'
  Remove-Item Env:NO_PROXY

  Invoke-Lean '--uninstall', '--yes'
  Assert-Eq 'NO_PROXY after uninstall' (Get-UserEnv 'NO_PROXY') 'corp.invalid,localhost'
  Assert-Eq 'DO_NOT_TRACK after uninstall' (Get-UserEnv 'DO_NOT_TRACK') $null
  Assert-Eq 'ORCA_TELEMETRY_DISABLED after uninstall' (Get-UserEnv 'ORCA_TELEMETRY_DISABLED') '0'
  if (Test-Path "$dir\.bashrc") { throw 'the .bashrc block was not removed' }

  # 2. No NO_PROXY of your own: the variable is created, then removed again.
  if (-not $machineNoProxy) {
    Write-UserEnv 'NO_PROXY' $null
    Write-UserEnv 'ORCA_TELEMETRY_DISABLED' $null
    Invoke-Lean $install
    Assert-Eq 'created NO_PROXY' (Get-UserEnv 'NO_PROXY') 'localhost,127.0.0.1,::1'
    Assert-Eq 'created ORCA_TELEMETRY_DISABLED' (Get-UserEnv 'ORCA_TELEMETRY_DISABLED') '1'
    Invoke-Lean '--uninstall', '--yes'
    Assert-Eq 'NO_PROXY removed' (Get-UserEnv 'NO_PROXY') $null
    Assert-Eq 'ORCA_TELEMETRY_DISABLED removed' (Get-UserEnv 'ORCA_TELEMETRY_DISABLED') $null
  }

  # 3. Optional Orca app: an older release is adopted by --update and moved to the pin; --uninstall leaves it alone.
  # The env test above set HTTPS_PROXY to an unroutable host: drop it so the release download can reach GitHub.
  Remove-Item Env:HTTPS_PROXY -ErrorAction SilentlyContinue
  $appdir = Join-Path $dir 'app'
  New-Item -ItemType Directory -Path "$appdir\AppData\Local" -Force | Out-Null
  $env:USERPROFILE = $appdir
  $env:HOME = $appdir
  $env:APPDATA = "$appdir\AppData\Roaming"
  $env:XDG_CONFIG_HOME = "$appdir\.config"
  $env:COPILOT_HOME = "$appdir\.copilot"
  $env:LOCALAPPDATA = "$appdir\AppData\Local"
  $orcaPin = (Get-Content "$repo\core\pins.json" -Raw | ConvertFrom-Json).pins.'orca-app'.version
  # One release behind the pin: enough for --update to move it.
  $oldOrca = '1.4.257'
  $oldExe = "$dir\orca-old.exe"
  Invoke-WebRequest -Uri "https://github.com/stablyai/orca/releases/download/v$oldOrca/orca-windows-setup.exe" -OutFile $oldExe -UseBasicParsing
  Start-Process -FilePath $oldExe -ArgumentList '/currentuser', '/S' -Wait
  for ($i = 0; $i -lt 30 -and -not (Get-OrcaVersion); $i++) { Start-Sleep 2 }
  Assert-Eq 'seeded Orca version' (Get-OrcaVersion) $oldOrca
  # The installer may start Orca, and --update refuses while it runs.
  Get-Process -Name Orca -ErrorAction SilentlyContinue | Stop-Process -Force

  # #842: as Orca's "Install CLI & Skills" does, put its resources\bin on the PATH: now `orca` is orca.cmd, whose `if /I`
  # a cmd.exe re-parse broke. The printed plan must run the orca.exe beside it and the step must end ok for two or more agents.
  $orcaBin = "$env:LOCALAPPDATA\Programs\orca\resources\bin"
  if (-not (Test-Path "$orcaBin\orca.cmd")) { throw "orca.cmd was not found in $orcaBin" }
  $env:Path = "$orcaBin;$env:Path"
  $dry = node "$repo\scripts\lean.mjs" --home "$dir\dry" --dry-run --json --yes --agents cursor,claude --terminal orca --lang en
  if ($LASTEXITCODE -ne 0) { throw '#842: the --dry-run --json plan failed' }
  $skills = ($dry -join "`n" | ConvertFrom-Json).commands | Where-Object { @($_.run | Where-Object { $_ -contains 'skills' }).Count -gt 0 } | Select-Object -First 1
  if (-not $skills) { throw '#842: the plan has no Orca skills step' }
  $line = $skills.run[0]
  Assert-Eq '#842: the Orca skills step runs orca.exe' (Split-Path $line[0] -Leaf) 'orca.exe'
  $a = [Array]::IndexOf($line, '--agent') + 1
  $n = ($line[$a] -split ',' | Where-Object { $_ }).Count
  if ($n -lt 2) { throw "#842: the Orca skills step names $n agent(s): $($line[$a])" }

  Invoke-Lean '--yes', '--agents', 'cursor,claude', '--no-tools', '--terminal', 'orca', '--privacy', 'standard', '--lang', 'en'
  $out = Join-Path $appdir 'update.out'
  node "$repo\scripts\lean.mjs" --update --install-terminal orca --yes *> $out
  $code = $LASTEXITCODE
  Get-Content $out
  Assert-Eq '#842: the Orca skills step ends ok' $code 0
  $env:Path = $savePath
  Invoke-Lean '--update', '--install-terminal', 'orca', '--yes'
  Assert-Eq 'Orca after --update' (Get-OrcaVersion) $orcaPin
  Invoke-Lean '--uninstall', '--yes'
  Assert-Eq 'adopted Orca kept by --uninstall' (Get-OrcaVersion) $orcaPin
} finally {
  # Remove the seeded Orca even when a check failed, so the runner is left clean.
  if ($appdir) {
    Get-Process -Name Orca -ErrorAction SilentlyContinue | Stop-Process -Force
    $uninstallOrca = "$appdir\AppData\Local\Programs\Orca\Uninstall Orca.exe"
    if (Test-Path $uninstallOrca) {
      Start-Process -FilePath $uninstallOrca -ArgumentList '/S' -Wait
      for ($i = 0; $i -lt 60 -and (Test-Path $uninstallOrca); $i++) { Start-Sleep 2 }
    }
  }
  $env:Path = $savePath
  $env:XDG_CONFIG_HOME = $saveXdg
  $env:COPILOT_HOME = $saveCopilotHome
  foreach ($n in $names) { Write-UserEnv $n $saved[$n] }
  $env:USERPROFILE = $saveProfile
  $env:LOCALAPPDATA = $saveLocalAppData
}
