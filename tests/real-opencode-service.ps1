# Proves the real OpenCode 2 service is not left running by lean-agents on Windows (#548, #592).
# Throwaway HOME/USERPROFILE, OpenCode 2 already installed by CI: stop any service, record the
# opencode.exe PIDs, then run a real install, --doctor and --update through the engine and fail
# if any opencode.exe PID appears that was not in the recorded set.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot

if (-not (Get-Command opencode -ErrorAction SilentlyContinue)) { throw 'opencode not on PATH' }

function Get-OpenCodeProcess {
  @(Get-CimInstance Win32_Process -Filter "Name='opencode.exe'" -ErrorAction SilentlyContinue)
}

function Format-PidSet($processes) {
  if (-not $processes) { return 'none' }
  return (@($processes) | ForEach-Object { [string]$_.ProcessId }) -join ','
}

function Invoke-OpenCodeServiceStop {
  & opencode service stop *> $null
  for ($i = 0; $i -lt 20; $i++) {
    if (@(Get-OpenCodeProcess).Count -eq 0) { return }
    Start-Sleep -Milliseconds 500
  }
  # A service orphaned by a previous job step has no service.json left, so `service stop` cannot find it.
  # Kill only the background service command, never an interactive OpenCode window.
  Get-OpenCodeProcess | Where-Object { $_.CommandLine -match 'serve\s+--service' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
}

function Write-OpenCodeProcess([string]$label) {
  $processes = Get-OpenCodeProcess
  Write-Output "== ${label}: opencode pids: $(Format-PidSet $processes)"
  foreach ($process in $processes) {
    Write-Output ("   pid {0} {1}" -f $process.ProcessId, $process.CommandLine)
  }
}

function Invoke-LeanStep([string]$name, [string[]]$arguments, [bool]$mustSucceed = $true) {
  Write-OpenCodeProcess "before: $name"
  & node "$repo\scripts\lean.mjs" @arguments
  $code = $LASTEXITCODE
  # Doctor's probe starts a service and stops it on exit; give that shutdown a moment so the check below
  # cannot race a process that is already going away. A process the run really left stays and fails.
  $deadline = [DateTime]::UtcNow.AddSeconds(2)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (@(Get-OpenCodeProcess | Where-Object { $script:baselineIds -notcontains $_.ProcessId }).Count -eq 0) { break }
    Start-Sleep -Milliseconds 250
  }
  Write-OpenCodeProcess "after: $name"
  # Compare with the recorded baseline, so a service left by an earlier step also fails the later one.
  $leftover = @(Get-OpenCodeProcess | Where-Object { $script:baselineIds -notcontains $_.ProcessId })
  if ($leftover.Count -gt 0) {
    $details = ($leftover | ForEach-Object { "pid $($_.ProcessId): $($_.CommandLine)" }) -join "`n"
    throw "FAIL  $name left opencode.exe process(es) that were not running before:`n$details"
  }
  if ($mustSucceed -and $code -ne 0) { throw "FAIL  $name exited $code" }
}

$runnerTemp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
$tempHome = Join-Path $runnerTemp ("opencode-service-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tempHome -Force | Out-Null

# Not $home: that shadows PowerShell's own read-only automatic $HOME variable.
$savedHome = $env:HOME; $savedProfile = $env:USERPROFILE; $savedXdg = $env:XDG_CONFIG_HOME
try {
  # A previous job step may have left its service under the runner's real HOME; stop that one first.
  Invoke-OpenCodeServiceStop

  $env:HOME = $tempHome
  $env:USERPROFILE = $tempHome
  $env:XDG_CONFIG_HOME = Join-Path $tempHome '.config'

  # Clear whatever the version probe or this throwaway HOME started, then record the only PIDs allowed to remain.
  Invoke-OpenCodeServiceStop
  $script:baselineIds = @(Get-OpenCodeProcess | ForEach-Object { $_.ProcessId })
  Write-OpenCodeProcess 'baseline after: opencode service stop'

  # Seed saved choices for a real --update without running any tool installer (matches the macOS first run).
  Invoke-LeanStep -name 'install --no-exec' -arguments @('--home', $tempHome, '--yes', '--no-exec', '--agents', 'opencode-v2', '--tools', 'rtk')
  # #592: --doctor's probe starts the OpenCode 2 service; the PID check below fails if it leaves one.
  Invoke-LeanStep -name 'doctor' -arguments @('--home', $tempHome, '--yes', '--doctor') -mustSucceed $false
  # A real --update with one already-installed tool: it runs the adapter and must stop the service.
  Invoke-LeanStep -name 'update' -arguments @('--home', $tempHome, '--update', '--yes', '--tools', 'rtk')
} finally {
  Invoke-OpenCodeServiceStop
  $env:HOME = $savedHome; $env:USERPROFILE = $savedProfile; $env:XDG_CONFIG_HOME = $savedXdg
  Remove-Item $tempHome -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Output 'ok    no OpenCode 2 service left after --doctor and --update'