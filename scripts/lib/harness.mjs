// Detect, adopt, and optionally install the agent harness binaries.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PINS } from './pins.mjs';
import { quiet, sys32, dropCwd, vscodeInstallVersion } from './system.mjs';
import { homeRel } from './fsops.mjs';
import { CURL_RETRY } from './retry.mjs';
import { compare } from './node-runtime.mjs';
import { detectTerminals, installedAppPath, installedAppVersions } from './terminals.mjs';

export const INSTALLABLE_HARNESSES = ['claude', 'opencode-v2', 'antigravity'];
const PIN_KEY = { claude: 'claude-code', 'opencode-v2': 'opencode-v2', antigravity: 'antigravity-cli-win' };
export const NPM_HARNESS_PACKAGES = { claude: '@anthropic-ai/claude-code', 'opencode-v2': '@opencode/cli' };
const pinFor = (id, platform) => PINS[id === 'antigravity' && platform === 'darwin' ? 'antigravity-cask' : PIN_KEY[id]];
const BINS = { claude: ['claude'], 'opencode-v2': ['opencode'], antigravity: ['agy'], vscode: ['code'], 'vscode-insiders': ['code-insiders'] };
const managedSettings = (platform) => platform === 'win32'
  ? 'C:\\Program Files\\ClaudeCode\\managed-settings.json'
  : '/Library/Application Support/ClaudeCode/managed-settings.json';

function firstLine(out) { return String(out ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? ''; }
function versionFrom(out) { return String(out ?? '').match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?/)?.[0] ?? null; }
// VS Code reads its install's package.json: `code --version` can start the editor on Windows (#3, #10). Only Linux, where
// no package.json is found, asks the binary, matching detectAgents in system.mjs.
function vscodeVersion(p, platform, q) {
  const fromInstall = vscodeInstallVersion(p, platform);
  if (fromInstall || platform !== 'linux') return fromInstall;
  const r = q([p, '--version']);
  return r.ok ? versionFrom(r.out) : null;
}
function pathSource(id, file, platform, brewPrefix, realpath, exists = fs.existsSync) {
  const values = [String(file ?? '')];
  if (file) { try { values.push(realpath(file)); } catch { /* not a filesystem path */ } }
  const paths = values.map((value) => value.replace(/\\/g, '/').toLowerCase());
  if (values.some((value) => /node_modules|\/\.npm(?:-global)?\/|\/npm\/|\\npm\\/i.test(value))) return 'npm';
  // nvm-windows (C:\nvm4w\nodejs\claude.cmd): npm puts the shim next to node_modules, with no npm in the path (#711).
  const pkg = NPM_HARNESS_PACKAGES[id];
  if (platform === 'win32' && file && pkg && exists(path.win32.join(path.win32.dirname(String(file)), 'node_modules', ...pkg.split('/')))) return 'npm';
  const brew = String(brewPrefix ?? '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
  if ((brew && paths.some((p) => p === brew || p.startsWith(`${brew}/`))) || paths.some((p) => /\/cellar\/|\/homebrew\/|\/linuxbrew\//.test(p))) return 'brew';
  if (platform === 'win32' && paths.some((p) => /\/windowsapps\/|\/winget\//.test(p))) return 'winget';
  if (id === 'antigravity' && paths.some((p) => /\/agy\/bin\/|\/\.gemini\/bin\//.test(p))) return 'zip';
  if (id === 'opencode-v2' && paths.some((p) => /\/\.opencode\/bin\//.test(p))) return 'zip';
  if (paths.some((value) => /\.app\/contents\/|\/applications\/|\/\.local\/bin\/|\/\.opencode\/bin\/|\/program files\/|\/programs\//.test(value))) return 'native';
  return 'unknown';
}

// A pwsh 7 parent puts its own module folders (...\\PowerShell\\...) first in PSModulePath; powershell.exe 5.1 then loads the
// wrong Utility module and Get-FileHash (also used by Claude's install.ps1) is missing. Only these commands drop them.
const PS_STOP = "$ErrorActionPreference='Stop'; $env:PSModulePath=(($env:PSModulePath -split ';') | Where-Object { $_ -and $_ -notmatch '(^|\\\\)PowerShell(\\\\|$)' }) -join ';'; ";

// `all` returns every PATH hit in order (the first one wins); the default stays the winner only.
export function locate(bin, { platform = process.platform, system = true, q = quiet, cwd = process.cwd(), all = false } = {}) {
  const none = all ? [] : null;
  if (!system) return none;
  const r = q(platform === 'win32' ? [sys32('where.exe'), bin] : ['which', ...(all ? ['-a'] : []), bin]);
  if (!r.ok) return none;
  let hits = String(r.out ?? '').split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  if (platform === 'win32') {
    hits = dropCwd(hits, cwd, '').filter((value) => /\.(exe|cmd|bat)$/i.test(value));
  }
  const key = (value) => (platform === 'win32' ? value.toLowerCase() : value);
  return all ? hits.filter((value, i) => hits.findIndex((other) => key(other) === key(value)) === i) : hits[0] ?? null;
}

function candidates(id, home, platform, env, system) {
  const W = path.win32;
  if (platform === 'win32') {
    if (id === 'claude') return [W.join(home, '.local', 'bin', 'claude.exe'), ...(system ? ['C:\\Program Files\\ClaudeCode\\claude.exe'] : [])];
    if (id === 'opencode-v2') return [W.join(home, '.opencode', 'bin', 'opencode.exe')];
    if (id === 'antigravity') return [system && env.LOCALAPPDATA && W.join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe'), W.join(home, '.gemini', 'bin', 'agy.exe')].filter(Boolean);
    if (id === 'vscode') return [system && env.LOCALAPPDATA && W.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd')].filter(Boolean);
    if (id === 'vscode-insiders') return [system && env.LOCALAPPDATA && W.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code Insiders', 'bin', 'code-insiders.cmd')].filter(Boolean);
  } else {
    if (id === 'claude') return [path.join(home, '.local', 'bin', 'claude')];
    if (id === 'opencode-v2') return [path.join(home, '.opencode', 'bin', 'opencode')];
    if (id === 'antigravity') return [path.join(home, '.local', 'bin', 'agy')];
    if (id === 'vscode') return [path.join(home, 'Applications', 'Visual Studio Code.app', 'Contents', 'Resources', 'app', 'bin', 'code'), ...(system ? ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'] : [])];
    if (id === 'vscode-insiders') return [path.join(home, 'Applications', 'Visual Studio Code - Insiders.app', 'Contents', 'Resources', 'app', 'bin', 'code-insiders'), ...(system ? ['/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders'] : [])];
  }
  return [];
}

export function detectHarnesses({ home = os.homedir(), platform = process.platform, q = quiet, exists = fs.existsSync, env = process.env, state = {}, system = home === os.homedir(), realpath = (file) => fs.realpathSync.native(file) } = {}) {
  const found = {};
  let brewPrefix = null;
  if (system && platform !== 'win32') {
    const r = q(['brew', '--prefix']);
    if (r.ok) brewPrefix = firstLine(r.out);
  }
  const find = (bin) => locate(bin, { platform, system, q, env });
  const managed = platform === 'win32' || platform === 'darwin' ? managedSettings(platform) : null;
  for (const [id, bins] of Object.entries(BINS)) {
    let hit = null;
    for (const bin of bins) {
      const located = find(bin);
      const candidate = located ?? candidates(id, home, platform, env, system).find((file) => exists(file)) ?? null;
      const p = platform === 'win32' && candidate ? (dropCwd([candidate], process.cwd(), '')[0] ?? null) : candidate;
      if (!p) continue;
      // VS Code reads its install's package.json: `code --version` can start the editor on Windows (#3, #10).
      const r = id.startsWith('vscode') ? null : q([p, '--version']);
      const version = r ? (r.ok ? versionFrom(r.out) : null) : vscodeVersion(p, platform, q);
      hit = { version, path: p, source: id === 'claude' && system && managed && exists(managed) ? 'managed' : pathSource(id, p, platform, brewPrefix, realpath, exists) };
      // The organization's Claude Code package stays yours; --doctor says why lean skipped it (#877).
      if (id === 'claude' && platform === 'win32' && String(p).replace(/\\/g, '/').toLowerCase() === 'c:/program files/claudecode/claude.exe') hit.org = true;
      // A PATH folder listed twice, or a link to the winner, is not a second copy (#722).
      const fileKey = (file) => {
        let real = file;
        try { real = realpath(file); } catch { /* keep the PATH spelling */ }
        return platform === 'win32' ? real.toLowerCase() : real;
      };
      const seen = new Set([fileKey(p)]);
      const hits = located ? locate(bin, { platform, system, q, env, all: true }) : [];
      const shadowed = hits.filter((file) => !seen.has(fileKey(file)) && seen.add(fileKey(file)));
      if (shadowed.length) hit.shadowed = shadowed;
      break;
    }
    // 2.2.0 and older recorded an nvm-windows npm copy as source unknown: the same path keeps it lean's (#711).
    // An organization's installer dropping the local managed-settings.json switches managed to native at the same path: still lean's (#878).
    const samePath = (h) => Boolean(state[id]?.path) && String(state[id].path).toLowerCase() === String(h.path).toLowerCase();
    const sameRecord = (h) => state[id]?.source === h.source
      || (state[id]?.source === 'unknown' && h.source === 'npm' && samePath(h))
      || ((state[id]?.source === 'managed' || state[id]?.source === 'native') && (h.source === 'managed' || h.source === 'native') && samePath(h));
    if (hit) { hit.owner = state[id]?.owner === 'lean' && sameRecord(hit) ? 'lean' : 'yours'; found[id] = hit; }
  }
  const terminals = detectTerminals(home, { platform, env, system, exists, find });
  const appVersions = installedAppVersions({ home, platform, system, run: q, exists, env });
  for (const id of terminals) {
    const bin = id === 'warp' ? 'warp-terminal' : 'orca';
    const cli = find(bin);
    const app = installedAppPath({ home, app: id, platform, system, exists });
    const winApp = platform === 'win32' && env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Programs', id === 'warp' ? 'Warp' : 'Orca') : null;
    const file = cli ?? app ?? winApp;
    const r = cli ? q([cli, '--version']) : { ok: false, out: '' };
    const source = pathSource(id, file, platform, brewPrefix, realpath);
    found[id] = { version: (r.ok ? versionFrom(r.out) : null) ?? appVersions[id] ?? null, path: file, source, owner: state[id]?.owner === 'lean' && state[id]?.source === source ? 'lean' : 'yours' };
  }
  return found;
}

const WIN_WRITE_PATH = "$rk=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true); try {$u=[string]$rk.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)} finally {$rk.Close()}; $present=$false; foreach($e in ($u -split ';')){if(([Environment]::ExpandEnvironmentVariables($e)).TrimEnd([char]92) -ieq $d.TrimEnd([char]92)){$present=$true}}; if(-not $present){$next=if([string]::IsNullOrEmpty($u)){$d}else{$u.TrimEnd(';')+';'+$d}; $rk=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true); try {$rk.SetValue('Path',$next,[Microsoft.Win32.RegistryValueKind]::ExpandString)} finally {$rk.Close()}; if(-not (Test-Path -LiteralPath $marker)){[IO.File]::WriteAllText($marker,'managed by lean-agents')}};";
export const WIN_REMOVE_PATH = "$rk=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true); try {$u=[string]$rk.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $entries=@($u -split ';' | Where-Object { $_ -and ([Environment]::ExpandEnvironmentVariables($_)).TrimEnd([char]92) -ine $d.TrimEnd([char]92) }); $rk.SetValue('Path',($entries -join ';'),[Microsoft.Win32.RegistryValueKind]::ExpandString)} finally {$rk.Close()};";

function winZipCommands({ arch, update = false }) {
  const pin = PINS['antigravity-cli-win'];
  const sha = pin.sha256[arch];
  if (!sha) return { desc: 'Antigravity CLI has no pinned Windows ' + arch + ' archive', run: [], undo: [], manual: true, harness: 'antigravity' };
  const url = 'https://github.com/google-antigravity/antigravity-cli/releases/download/' + pin.version + '/agy_cli_windows_' + arch + '.zip';
  const ownerGuard = update
    ? "if(!(Test-Path -LiteralPath $owner) -or !(Test-Path -LiteralPath (Join-Path $d 'agy.exe'))){throw 'Antigravity CLI owner marker or binary is missing'}; $ownedHash=([string](Get-Content -Raw -LiteralPath $owner)).Trim(); $currentHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'agy.exe')).Hash.ToLower(); if(-not $ownedHash -or $ownedHash -ne $currentHash){throw 'Antigravity CLI was changed outside lean-agents; left unchanged'};"
    : "if((Test-Path -LiteralPath $owner)){throw 'Antigravity CLI owner marker already exists'}; if((Test-Path -LiteralPath (Join-Path $d 'agy.exe'))){throw 'Antigravity CLI already exists; left unchanged'};";
  const install = PS_STOP + "$d=Join-Path $env:LOCALAPPDATA 'agy\\bin'; $root=Join-Path $env:LOCALAPPDATA 'agy'; $z=Join-Path $root 'agy_cli_windows.zip'; $t=Join-Path $root 'extract'; $marker=Join-Path $root '.lean-path'; $owner=Join-Path $root '.lean-owner'; " + ownerGuard + " if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -ne 'managed by lean-agents'){throw 'Antigravity PATH ownership marker is not managed by lean-agents'}; New-Item -ItemType Directory -Force $root | Out-Null; & curl.exe -fsSL " + CURL_RETRY.join(' ') + " -o $z '" + url + "'; if($LASTEXITCODE -ne 0){throw 'Antigravity CLI download failed'}; $h=(Get-FileHash -Algorithm SHA256 -LiteralPath $z).Hash.ToLower(); if($h -ne '" + sha + "'){Remove-Item -Force $z; throw 'Antigravity CLI archive SHA256 mismatch'}; Add-Type -AssemblyName System.IO.Compression.FileSystem; if(Test-Path -LiteralPath $t){Remove-Item -Recurse -Force -LiteralPath $t}; [System.IO.Compression.ZipFile]::ExtractToDirectory($z,$t); New-Item -ItemType Directory -Force $d | Out-Null; Move-Item -Force (Join-Path $t 'antigravity.exe') (Join-Path $d 'agy.exe'); $binaryHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'agy.exe')).Hash.ToLower(); [IO.File]::WriteAllText($owner,$binaryHash); Remove-Item -Recurse -Force $t; " + WIN_WRITE_PATH + " Remove-Item -Force $z;";
  const undo = PS_STOP + "$d=Join-Path $env:LOCALAPPDATA 'agy\\bin'; $f=Join-Path $d 'agy.exe'; $root=Join-Path $env:LOCALAPPDATA 'agy'; $marker=Join-Path $root '.lean-path'; $owner=Join-Path $root '.lean-owner'; $keep=Test-Path -LiteralPath $f; if($keep){$h=(Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLower(); $owned=if(Test-Path -LiteralPath $owner){([string](Get-Content -Raw -LiteralPath $owner)).Trim()}else{''}; if($owned -and $h -eq $owned){Remove-Item -Force -LiteralPath $f; $keep=$false}}; if($keep){if(Test-Path -LiteralPath $owner){Remove-Item -Force -LiteralPath $owner}; if(Test-Path -LiteralPath $marker){Remove-Item -Force -LiteralPath $marker}}else{if(Test-Path -LiteralPath $owner){Remove-Item -Force -LiteralPath $owner}; if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -eq 'managed by lean-agents'){" + WIN_REMOVE_PATH + " Remove-Item -Force -LiteralPath $marker}}; foreach($x in @($d,$root)){if((Test-Path -LiteralPath $x) -and @(Get-ChildItem -Force -LiteralPath $x).Count -eq 0){Remove-Item -Force -LiteralPath $x}};";
  return { desc: (update ? 'update' : 'install') + ' Antigravity CLI ' + pin.version + ' (pinned Windows zip)', run: [['powershell', '-NoProfile', '-NonInteractive', '-Command', install]], undo: [['powershell', '-NoProfile', '-NonInteractive', '-Command', undo]], harness: 'antigravity', harnessSource: 'zip' };
}

function claudeNativeCommands({ platform, update = false }) {
  const pin = PINS['claude-code'];
  const desc = `${update ? 'update' : 'install'} claude ${pin.version} (native)`;
  if (platform === 'darwin') {
    const guard = update ? '' : '[ ! -e "$HOME/.local/bin/claude" ] || { echo "Claude Code already exists; left unchanged" >&2; exit 1; }; ';
    const install = `set -o pipefail; ${guard}curl -fsSL ${CURL_RETRY.join(' ')} https://claude.ai/install.sh | bash -s ${pin.version}`;
    const undo = 'rm -f "$HOME/.local/bin/claude" && rm -rf "$HOME/.local/share/claude"';
    return { desc, run: [['bash', '-c', install]], undo: [['bash', '-c', undo]], harness: 'claude', harnessSource: 'native' };
  }
  if (platform === 'win32') {
    const guard = update ? '' : "if(Test-Path -LiteralPath (Join-Path $d 'claude.exe')){throw 'Claude Code already exists; left unchanged'}; ";
    const install = PS_STOP + "$d=Join-Path $env:USERPROFILE '.local\\bin'; $root=Join-Path $env:USERPROFILE '.local\\share\\claude'; $marker=Join-Path $root '.lean-path'; " + guard + "& ([scriptblock]::Create((irm https://claude.ai/install.ps1))) " + pin.version + "; New-Item -ItemType Directory -Force $root | Out-Null; if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -ne 'managed by lean-agents'){throw 'Claude Code PATH ownership marker is not managed by lean-agents'}; " + WIN_WRITE_PATH;
    const undo = PS_STOP + "$d=Join-Path $env:USERPROFILE '.local\\bin'; $f=Join-Path $d 'claude.exe'; $root=Join-Path $env:USERPROFILE '.local\\share\\claude'; $marker=Join-Path $root '.lean-path'; if(Test-Path -LiteralPath $f){Remove-Item -Force -LiteralPath $f}; if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -eq 'managed by lean-agents'){" + WIN_REMOVE_PATH + "}; if(Test-Path -LiteralPath $root){Remove-Item -Recurse -Force -LiteralPath $root};";
    return { desc, run: [['powershell', '-NoProfile', '-NonInteractive', '-Command', install]], undo: [['powershell', '-NoProfile', '-NonInteractive', '-Command', undo]], harness: 'claude', harnessSource: 'native' };
  }
  return { desc: 'Claude Code native install is supported only on macOS and Windows', run: [], undo: [], manual: true, harness: 'claude' };
}

function opencodeZipCommands({ platform, arch, update = false }) {
  const pin = PINS['opencode-v2'];
  const osKey = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : null;
  const asset = osKey && `${osKey}-${arch}`;
  const sha = asset && pin.sha256?.[asset];
  if (!sha) return { desc: `OpenCode 2 has no pinned ${platform} ${arch} archive`, run: [], undo: [], manual: true, harness: 'opencode-v2' };
  const url = `https://github.com/${pin.source}/releases/download/v${pin.version}/opencode-${asset}.zip`;
  const desc = `${update ? 'update' : 'install'} opencode-v2 ${pin.version} (pinned zip)`;
  if (platform === 'win32') {
    const ownerGuard = update
      ? "if(!(Test-Path -LiteralPath $owner) -or !(Test-Path -LiteralPath (Join-Path $d 'opencode.exe'))){throw 'OpenCode owner marker or binary is missing'}; $ownedHash=([string](Get-Content -Raw -LiteralPath $owner)).Trim(); $currentHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'opencode.exe')).Hash.ToLower(); if(-not $ownedHash -or $ownedHash -ne $currentHash){throw 'OpenCode was changed outside lean-agents; left unchanged'};"
      : "if((Test-Path -LiteralPath $owner)){throw 'OpenCode owner marker already exists'}; if((Test-Path -LiteralPath (Join-Path $d 'opencode.exe'))){throw 'OpenCode already exists; left unchanged'};";
    const install = PS_STOP + "$d=Join-Path $env:USERPROFILE '.opencode\\bin'; $root=Join-Path $env:USERPROFILE '.opencode'; $z=Join-Path $root 'opencode.zip'; $t=Join-Path $root 'extract'; $marker=Join-Path $root '.lean-path'; $owner=Join-Path $root '.lean-owner'; " + ownerGuard + " if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -ne 'managed by lean-agents'){throw 'OpenCode PATH ownership marker is not managed by lean-agents'}; New-Item -ItemType Directory -Force $root | Out-Null; & curl.exe -fsSL " + CURL_RETRY.join(' ') + " -o $z '" + url + "'; if($LASTEXITCODE -ne 0){throw 'OpenCode download failed'}; $h=(Get-FileHash -Algorithm SHA256 -LiteralPath $z).Hash.ToLower(); if($h -ne '" + sha + "'){Remove-Item -Force $z; throw 'OpenCode archive SHA256 mismatch'}; Add-Type -AssemblyName System.IO.Compression.FileSystem; if(Test-Path -LiteralPath $t){Remove-Item -Recurse -Force -LiteralPath $t}; [System.IO.Compression.ZipFile]::ExtractToDirectory($z,$t); New-Item -ItemType Directory -Force $d | Out-Null; Move-Item -Force (Join-Path $t 'opencode.exe') (Join-Path $d 'opencode.exe'); $binaryHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'opencode.exe')).Hash.ToLower(); [IO.File]::WriteAllText($owner,$binaryHash); Remove-Item -Recurse -Force $t; " + WIN_WRITE_PATH + " Remove-Item -Force $z;";
    const undo = PS_STOP + "$d=Join-Path $env:USERPROFILE '.opencode\\bin'; $f=Join-Path $d 'opencode.exe'; $root=Join-Path $env:USERPROFILE '.opencode'; $marker=Join-Path $root '.lean-path'; $owner=Join-Path $root '.lean-owner'; $keep=Test-Path -LiteralPath $f; if($keep){$h=(Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLower(); $owned=if(Test-Path -LiteralPath $owner){([string](Get-Content -Raw -LiteralPath $owner)).Trim()}else{''}; if($owned -and $h -eq $owned){Remove-Item -Force -LiteralPath $f; $keep=$false}}; if($keep){if(Test-Path -LiteralPath $owner){Remove-Item -Force -LiteralPath $owner}; if(Test-Path -LiteralPath $marker){Remove-Item -Force -LiteralPath $marker}}else{if(Test-Path -LiteralPath $owner){Remove-Item -Force -LiteralPath $owner}; if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -eq 'managed by lean-agents'){" + WIN_REMOVE_PATH + " Remove-Item -Force -LiteralPath $marker}}; foreach($x in @($d,$root)){if((Test-Path -LiteralPath $x) -and @(Get-ChildItem -Force -LiteralPath $x).Count -eq 0){Remove-Item -Force -LiteralPath $x}};";
    return { desc, run: [['powershell', '-NoProfile', '-NonInteractive', '-Command', install]], undo: [['powershell', '-NoProfile', '-NonInteractive', '-Command', undo]], harness: 'opencode-v2', harnessSource: 'zip' };
  }
  const guard = update
    ? '[ -f "$owner" ] && [ -f "$f" ] || { echo "OpenCode owner marker or binary is missing" >&2; exit 1; }; owned="$(tr -d "[:space:]" < "$owner")"; cur="$(shasum -a 256 "$f" | awk \'{print $1}\')"; [ -n "$owned" ] && [ "$owned" = "$cur" ] || { echo "OpenCode was changed outside lean-agents; left unchanged" >&2; exit 1; }'
    : '[ ! -e "$owner" ] || { echo "OpenCode owner marker already exists" >&2; exit 1; }; [ ! -e "$f" ] || { echo "OpenCode already exists; left unchanged" >&2; exit 1; }';
  const install = `set -euo pipefail; d="$HOME/.opencode/bin"; root="$HOME/.opencode"; f="$d/opencode"; z="$root/opencode.zip"; t="$root/extract"; owner="$root/.lean-owner"; ${guard}; mkdir -p "$root"; curl -fsSL ${CURL_RETRY.join(' ')} -o "$z" '${url}'; h="$(shasum -a 256 "$z" | awk '{print $1}')"; [ "$h" = '${sha}' ] || { rm -f "$z"; echo "OpenCode archive SHA256 mismatch" >&2; exit 1; }; rm -rf "$t"; unzip -qo "$z" -d "$t"; mkdir -p "$d"; mv -f "$t/opencode" "$f"; chmod +x "$f"; shasum -a 256 "$f" | awk '{print $1}' > "$owner"; rm -rf "$t" "$z"`;
  const undo = 'set -euo pipefail; d="$HOME/.opencode/bin"; root="$HOME/.opencode"; f="$d/opencode"; owner="$root/.lean-owner"; if [ -f "$f" ] && [ -f "$owner" ]; then cur="$(shasum -a 256 "$f" | awk \'{print $1}\')"; owned="$(tr -d "[:space:]" < "$owner")"; if [ -n "$owned" ] && [ "$cur" = "$owned" ]; then rm -f "$f"; fi; fi; rm -f "$owner"; rmdir "$d" 2>/dev/null || true; rmdir "$root" 2>/dev/null || true';
  return { desc, run: [['bash', '-c', install]], undo: [['bash', '-c', undo]], harness: 'opencode-v2', harnessSource: 'zip' };
}

function installCommand(id, { platform, arch, update = false }) {
  const pin = pinFor(id, platform);
  if (id === 'claude') return claudeNativeCommands({ platform, update });
  if (id === 'opencode-v2') return opencodeZipCommands({ platform, arch, update });
  if (platform === 'darwin') return { desc: `${update ? 'update' : 'install'} Antigravity CLI (${pin.version} cask; Homebrew follows its current version)`, run: [['brew', update ? 'upgrade' : 'install', '--cask', 'antigravity-cli']], undo: [['brew', 'uninstall', '--cask', 'antigravity-cli']], harness: id, harnessSource: 'brew' };
  if (platform === 'win32') return winZipCommands({ arch, update });
  return { desc: 'Antigravity CLI install is supported only on macOS and Windows', run: [], undo: [], manual: true, harness: id };
}

function npmMigration(id, entry, { platform, exists }) {
  const pkg = NPM_HARNESS_PACKAGES[id];
  if (!pkg) return { command: null, note: null };
  const refPath = entry?.node || entry?.path;
  if (refPath) {
    const binDir = path.dirname(refPath);
    const env = { PATH: [binDir, process.env.PATH].filter(Boolean).join(path.delimiter) };
    if (entry?.node) {
      const npmCli = platform === 'win32'
        ? path.join(binDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
        : path.join(binDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (exists(entry.node) && exists(npmCli)) {
        return { command: { desc: `remove old npm ${id} (${pkg})`, run: [[entry.node, npmCli, 'rm', '-g', pkg]], undo: [], env, migratedFromNpm: id }, note: null };
      }
    }
    const npmBin = path.join(binDir, platform === 'win32' ? 'npm.cmd' : 'npm');
    if (exists(npmBin)) {
      return { command: { desc: `remove old npm ${id} (${pkg})`, run: [[npmBin, 'rm', '-g', pkg]], undo: [], env, migratedFromNpm: id }, note: null };
    }
  }
  return { command: null, note: `old npm ${id} copy could not be removed automatically; run \`npm rm -g ${pkg}\` on the Node where it was installed.` };
}

export function planHarnesses({ requested = [], installed = {}, saved = {}, update = false, platform = process.platform, home = os.homedir(), arch = process.arch, exists = fs.existsSync } = {}) {
  const commands = [];
  const notes = [];
  const add = (id, updating = false) => {
    if (commands.some((command) => command.harness === id)) return;
    commands.push(installCommand(id, { platform, arch, update: updating }));
  };
  const addMigration = (id) => {
    if (commands.some((command) => command.migratedFromNpm === id)) return;
    const { command, note } = npmMigration(id, saved[id], { platform, exists });
    if (command) commands.push(command);
    if (note) notes.push(note);
  };
  const isLeanNpm = (id) => saved[id]?.owner === 'lean' && (saved[id]?.source === 'npm' || (saved[id]?.source === 'unknown' && installed[id]?.source === 'npm')) && (!installed[id] || installed[id].owner === 'lean');
  for (const id of new Set(requested)) {
    if (!INSTALLABLE_HARNESSES.includes(id)) throw new Error(`unknown harness "${id}" (available: ${INSTALLABLE_HARNESSES.join(', ')})`);
    if (isLeanNpm(id)) {
      add(id, false);
      addMigration(id);
    } else if (installed[id]) {
      if (!(update && installed[id].owner === 'lean' && saved[id]?.owner === 'lean')) {
        const owner = installed[id].owner === 'lean' ? 'managed by lean-agents' : 'yours';
        notes.push(`${id} ${installed[id].version ?? 'unknown'} is already installed; it is ${owner}, so --install-harness skipped it.`);
      }
    } else add(id);
  }
  if (update) {
    for (const [id, entry] of Object.entries(saved)) {
      if (entry?.owner !== 'lean' || !INSTALLABLE_HARNESSES.includes(id) || (installed[id] && installed[id].owner !== 'lean')) continue;
      if (isLeanNpm(id)) {
        add(id, false);
        addMigration(id);
        continue;
      }
      const pin = pinFor(id, platform);
      const currentVersion = /^\d+\.\d+\.\d+/.test(installed[id]?.version ?? '');
      if (currentVersion && compare(installed[id].version, pin.version) > 0) {
        notes.push(`${id === 'antigravity' ? 'agy' : id} updated itself to ${installed[id].version} (newer than pin ${pin.version}): left as it is`);
        continue;
      }
      if (!installed[id] || installed[id].version !== pin.version) add(id, Boolean(installed[id]));
    }
  }
  const actions = [];
  if (platform === 'darwin') {
    const hasClaude = commands.some((c) => c.harness === 'claude' && !c.manual) || (saved.claude?.owner === 'lean' && (installed.claude?.source === 'native' || saved.claude?.source === 'native'));
    const hasOpencode = commands.some((c) => c.harness === 'opencode-v2' && !c.manual) || (saved['opencode-v2']?.owner === 'lean' && (installed['opencode-v2']?.source === 'zip' || saved['opencode-v2']?.source === 'zip'));
    const pathLines = [];
    if (hasClaude) pathLines.push('case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac');
    if (hasOpencode) pathLines.push('case ":$PATH:" in *":$HOME/.opencode/bin:"*) ;; *) export PATH="$HOME/.opencode/bin:$PATH" ;; esac');
    if (pathLines.length) {
      const body = pathLines.join('\n');
      for (const rc of ['.zshrc', '.bashrc']) {
        actions.push({ kind: 'block', id: 'harness-path', path: path.join(home, rc), body });
      }
    }
  }
  return { actions, commands, notes };
}

export function harnessDoctorRows(harnesses = {}, pins = PINS, required = new Set(), platform = process.platform, home = os.homedir()) {
  const rows = Object.entries(harnesses).map(([id, h]) => {
    const pin = pins[id === 'antigravity' && platform === 'darwin' ? 'antigravity-cask' : PIN_KEY[id]];
    if (!h.version && required.has(id)) return { item: id, status: 'error', detail: `not found, required harness${pin ? `, CI tested ${pin.version}` : ''}` };
    if (!pin) return { item: id, status: 'ok', detail: `${h.version ?? 'unknown'}, ${h.source ?? 'unknown'}, ${h.owner ?? 'yours'}` };
    // #877: say why lean skipped an organization's Claude Code system package, and when a lean-owned one moved past its pin.
    if (h.org && h.owner !== 'lean') return { item: id, status: 'note', detail: `${h.version ?? 'unknown'}, yours: managed by your organization (system install); lean keeps managing ~/.claude` };
    // A lean-owned harness that updated itself past the pin (#877): say so plainly, never a failure.
    if (INSTALLABLE_HARNESSES.includes(id) && h.owner === 'lean' && /^\d+\.\d+\.\d+/.test(h.version ?? '') && compare(h.version, pin.version) > 0) {
      return { item: id, status: 'ok', detail: `${h.version}, newer than the pin (${pin.version}): updated itself` };
    }
    const delta = /^\d+\.\d+\.\d+/.test(h.version ?? '') ? compare(h.version, pin.version) : null;
    if (INSTALLABLE_HARNESSES.includes(id) && h.owner === 'lean' && delta !== null && delta > 0) {
      return { item: id, status: 'ok', detail: `${id === 'antigravity' ? 'agy' : id} updated itself to ${h.version} (newer than pin ${pin.version}): left as it is` };
    }
    const relation = delta === null ? 'unknown' : delta > 0 ? 'newer' : delta < 0 ? 'older' : 'same';
    return {
      item: id,
      status: delta ? 'note' : 'ok',
      detail: `${h.version ?? 'not found'}, ${h.source ?? 'unknown'}, ${h.owner ?? 'yours'}, CI tested ${pin.version} (${relation})`,
    };
  });
  const rel = (p) => homeRel(p, home, platform);
  return rows.flatMap((row) => {
    const h = harnesses[row.item];
    if (!h.path || !h.shadowed?.length) return [row];
    return [row, { item: `${row.item} copies`, status: 'note', detail: `PATH runs ${rel(h.path)}; shadowed: ${h.shadowed.map(rel).join(', ')}` }];
  });
}
