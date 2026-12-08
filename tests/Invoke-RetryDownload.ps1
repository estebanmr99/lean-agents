# Downloads a URL with Invoke-WebRequest; a 5xx is retried three times (1s, 2s, 4s), a 4xx or a network error fails at once.
# -UseBasicParsing keeps Windows PowerShell 5.1 working without the IE engine; it is a no-op in PowerShell 7.
function Invoke-RetryDownload($Uri, $Out) {
  $ProgressPreference = 'SilentlyContinue'
  for ($attempt = 0; ; $attempt++) {
    try { Invoke-WebRequest $Uri -UseBasicParsing -OutFile $Out; return }
    catch {
      $status = 0
      if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
      if ($status -lt 500 -or $attempt -ge 3) { throw }
      Start-Sleep -Seconds ([math]::Pow(2, $attempt))
    }
  }
}

# Verifies a downloaded file against a pinned SHA256 (#748): Get-FileHash prints uppercase hex, the pin is lowercase,
# so both sides are lowercased before comparing (a 5.1 -eq string compare is already case-insensitive).
function Assert-FileSha256($Path, $Expected) {
  # A folder, a missing path, a null argument or a non-hash pin must throw before Get-FileHash sees it (5.1 has no -LiteralPath on it).
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "$Path is missing or not a file" }
  if ($Expected -notmatch '^[0-9a-fA-F]{64}$') { throw "expected sha256 is not 64 hex chars: '$Expected'" }
  $actual = (Get-FileHash $Path -Algorithm SHA256).Hash
  if ($actual.ToLowerInvariant() -ne $Expected.ToLowerInvariant()) { throw "$Path sha256 $actual does not match $Expected" }
}