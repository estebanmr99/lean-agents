// Detect, adopt, and optionally install the agent harness binaries.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PINS } from './pins.mjs';
import { quiet, sys32, dropCwd, vscodeInstallVersion } from './system.mjs';
import { CURL_RETRY } from './retry.mjs';
import { compare } from './node-runtime.mjs';
import { detectTerminals, installedAppPath, installedAppVersions } from './terminals.mjs';

export const INSTALLABLE_HARNESSES = ['claude', 'opencode-v2', 'antigravity'];
const PIN_KEY = { claude: 'claude-code', 'opencode-v2': 'opencode-v2', antigravity: 'antigravity-cli-win' };
const pinFor = (id, platform) => PINS[id === 'antigravity' && platform === 'darwin' ? 'antigravity-cask' : PIN_KEY[id]];
const BINS = { claude: ['claude'], 'opencode-v2': ['opencode'], antigravity: ['agy'], vscode: ['code'], 'vscode-insiders': ['code-insiders'] };
const managedSettings = (platform) => platform === 'win32'
  ? 'C:\\Program Files\\ClaudeCode\\managed-settings.json'
  : '/Library/Application Support/ClaudeCode/managed-settings.json';

function firstLine(out) { return String(out ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? ''; }
function versionFrom(out) { return String(out ?? '').match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?/)?.[0] ?? null; }
// The probe is kept for Linux only, and only when no package.json is found.
function vscodeVersion(p, platform, q) {
  const fromInstall = vscodeInstallVersion(p, platform);
  if (fromInstall || platform !== 'linux') return fromInstall;
  const r = q([p, '--version']);
  return r.ok ? versionFrom(r.out) : null;
}
function pathSource(id, file, platform, brewPrefix, realpath) {
  const values = [String(file ?? '')];
  if (file) { try { values.push(realpath(file)); } catch { /* not a filesystem path */ } }
  const paths = values.map((value) => value.replace(/\\/g, '/').toLowerCase());
  if (values.some((value) => /node_modules|\/\.npm(?:-global)?\/|\/npm\/|\\npm\\/i.test(value))) return 'npm';
  const brew = String(brewPrefix ?? '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
  if ((brew && paths.some((p) => p === brew || p.startsWith(`${brew}/`))) || paths.some((p) => /\/cellar\/|\/homebrew\/|\/linuxbrew\//.test(p))) return 'brew';
  if (platform === 'win32' && paths.some((p) => /\/windowsapps\/|\/winget\//.test(p))) return 'winget';
  if (id === 'antigravity' && paths.some((p) => /\/agy\/bin\/|\/\.gemini\/bin\//.test(p))) return 'zip';
  if (paths.some((value) => /\.app\/contents\/|\/applications\/|\/\.local\/bin\/|\/\.opencode\/bin\/|\/program files\/|\/programs\//.test(value))) return 'native';
  return 'unknown';
}

export function locate(bin, { platform = process.platform, system = true, q = quiet, cwd = process.cwd() } = {}) {
  if (!system) return null;
  const r = q(platform === 'win32' ? [sys32('where.exe'), bin] : ['which', bin]);
  if (!r.ok) return null;
  let hits = String(r.out ?? '').split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  if (platform === 'win32') {
    hits = dropCwd(hits, cwd, '');
    return hits.find((value) => /\.(exe|cmd|bat)$/i.test(value)) ?? null;
  }
  return hits[0] ?? null;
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
      hit = { version, path: p, source: id === 'claude' && system && managed && exists(managed) ? 'managed' : pathSource(id, p, platform, brewPrefix, realpath) };
      break;
    }
    if (hit) found[id] = { ...hit, owner: state[id]?.owner === 'lean' && state[id]?.source === hit.source ? 'lean' : 'yours' };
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

function winZipCommands({ arch, update = false }) {
  const pin = PINS['antigravity-cli-win'];
  const sha = pin.sha256[arch];
  if (!sha) return { desc: 'Antigravity CLI has no pinned Windows ' + arch + ' archive', run: [], undo: [], manual: true, harness: 'antigravity' };
  const url = 'https://github.com/google-antigravity/antigravity-cli/releases/download/' + pin.version + '/agy_cli_windows_' + arch + '.zip';
  const ownerGuard = update
    ? "if(!(Test-Path -LiteralPath $owner) -or !(Test-Path -LiteralPath (Join-Path $d 'agy.exe'))){throw 'Antigravity CLI owner marker or binary is missing'}; $ownedHash=([string](Get-Content -Raw -LiteralPath $owner)).Trim(); $currentHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'agy.exe')).Hash.ToLower(); if(-not $ownedHash -or $ownedHash -ne $currentHash){throw 'Antigravity CLI was changed outside lean-agents; left unchanged'};"
    : "if((Test-Path -LiteralPath $owner)){throw 'Antigravity CLI owner marker already exists'}; if((Test-Path -LiteralPath (Join-Path $d 'agy.exe'))){throw 'Antigravity CLI already exists; left unchanged'};";
  const writePath = "$rk=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true); try {$u=[string]$rk.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)} finally {$rk.Close()}; $present=$false; foreach($e in ($u -split ';')){if(([Environment]::ExpandEnvironmentVariables($e)).TrimEnd([char]92) -ieq $d.TrimEnd([char]92)){$present=$true}}; if(-not $present){$next=if([string]::IsNullOrEmpty($u)){$d}else{$u.TrimEnd(';')+';'+$d}; $rk=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true); try {$rk.SetValue('Path',$next,[Microsoft.Win32.RegistryValueKind]::ExpandString)} finally {$rk.Close()}; if(-not (Test-Path -LiteralPath $marker)){[IO.File]::WriteAllText($marker,'managed by lean-agents')}};";
  const install = "$ErrorActionPreference='Stop'; $d=Join-Path $env:LOCALAPPDATA 'agy\\bin'; $root=Join-Path $env:LOCALAPPDATA 'agy'; $z=Join-Path $root 'agy_cli_windows.zip'; $t=Join-Path $root 'extract'; $marker=Join-Path $root '.lean-path'; $owner=Join-Path $root '.lean-owner'; " + ownerGuard + " if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -ne 'managed by lean-agents'){throw 'Antigravity PATH ownership marker is not managed by lean-agents'}; New-Item -ItemType Directory -Force $root | Out-Null; & curl.exe -fsSL " + CURL_RETRY.join(' ') + " -o $z '" + url + "'; if($LASTEXITCODE -ne 0){throw 'Antigravity CLI download failed'}; $h=(Get-FileHash -Algorithm SHA256 -LiteralPath $z).Hash.ToLower(); if($h -ne '" + sha + "'){Remove-Item -Force $z; throw 'Antigravity CLI archive SHA256 mismatch'}; Add-Type -AssemblyName System.IO.Compression.FileSystem; if(Test-Path -LiteralPath $t){Remove-Item -Recurse -Force -LiteralPath $t}; [System.IO.Compression.ZipFile]::ExtractToDirectory($z,$t); New-Item -ItemType Directory -Force $d | Out-Null; Move-Item -Force (Join-Path $t 'antigravity.exe') (Join-Path $d 'agy.exe'); $binaryHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'agy.exe')).Hash.ToLower(); [IO.File]::WriteAllText($owner,$binaryHash); Remove-Item -Recurse -Force $t; " + writePath + " Remove-Item -Force $z;";
  const removePath = "$rk=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true); try {$u=[string]$rk.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $entries=@($u -split ';' | Where-Object { $_ -and ([Environment]::ExpandEnvironmentVariables($_)).TrimEnd([char]92) -ine $d.TrimEnd([char]92) }); $rk.SetValue('Path',($entries -join ';'),[Microsoft.Win32.RegistryValueKind]::ExpandString)} finally {$rk.Close()};";
  const undo = "$ErrorActionPreference='Stop'; $d=Join-Path $env:LOCALAPPDATA 'agy\\bin'; $f=Join-Path $d 'agy.exe'; $root=Join-Path $env:LOCALAPPDATA 'agy'; $marker=Join-Path $root '.lean-path'; $owner=Join-Path $root '.lean-owner'; $keep=Test-Path -LiteralPath $f; if($keep){$h=(Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLower(); $owned=if(Test-Path -LiteralPath $owner){([string](Get-Content -Raw -LiteralPath $owner)).Trim()}else{''}; if($owned -and $h -eq $owned){Remove-Item -Force -LiteralPath $f; $keep=$false}}; if($keep){if(Test-Path -LiteralPath $owner){Remove-Item -Force -LiteralPath $owner}; if(Test-Path -LiteralPath $marker){Remove-Item -Force -LiteralPath $marker}}else{if(Test-Path -LiteralPath $owner){Remove-Item -Force -LiteralPath $owner}; if((Test-Path -LiteralPath $marker) -and ([string](Get-Content -Raw -LiteralPath $marker)).Trim() -eq 'managed by lean-agents'){" + removePath + " Remove-Item -Force -LiteralPath $marker}}; foreach($x in @($d,$root)){if((Test-Path -LiteralPath $x) -and @(Get-ChildItem -Force -LiteralPath $x).Count -eq 0){Remove-Item -Force -LiteralPath $x}};";
  return { desc: (update ? 'update' : 'install') + ' Antigravity CLI ' + pin.version + ' (pinned Windows zip)', run: [['powershell', '-NoProfile', '-NonInteractive', '-Command', install]], undo: [['powershell', '-NoProfile', '-NonInteractive', '-Command', undo]], harness: 'antigravity', harnessSource: 'zip' };
}
function installCommand(id, { platform, arch, update = false }) {
  const pin = pinFor(id, platform);
  if (id === 'claude' || id === 'opencode-v2') {
    return { desc: `install ${id} ${pin.version}`, run: [['npm', 'i', '-g', `${pin.source}@${pin.version}`]], undo: [['npm', 'rm', '-g', pin.source]], harness: id, harnessSource: 'npm' };
  }
  if (platform === 'darwin') return { desc: `${update ? 'update' : 'install'} Antigravity CLI (${pin.version} cask; Homebrew follows its current version)`, run: [['brew', update ? 'upgrade' : 'install', '--cask', 'antigravity-cli']], undo: [['brew', 'uninstall', '--cask', 'antigravity-cli']], harness: id, harnessSource: 'brew' };
  if (platform === 'win32') return winZipCommands({ arch, update });
  return { desc: 'Antigravity CLI install is supported only on macOS and Windows', run: [], undo: [], manual: true, harness: id };
}

export function planHarnesses({ requested = [], installed = {}, saved = {}, update = false, platform = process.platform, home = os.homedir(), arch = process.arch } = {}) {
  const commands = [];
  const notes = [];
  const add = (id, updating = false) => {
    if (commands.some((command) => command.harness === id)) return;
    commands.push(installCommand(id, { platform, arch, update: updating }));
  };
  for (const id of new Set(requested)) {
    if (!INSTALLABLE_HARNESSES.includes(id)) throw new Error(`unknown harness "${id}" (available: ${INSTALLABLE_HARNESSES.join(', ')})`);
    if (installed[id]) {
      if (!(update && installed[id].owner === 'lean' && saved[id]?.owner === 'lean')) {
        const owner = installed[id].owner === 'lean' ? 'managed by lean-agents' : 'yours';
        notes.push(`${id} ${installed[id].version ?? 'unknown'} is already installed; it is ${owner}, so --install-harness skipped it.`);
      }
    } else add(id);
  }
  if (update) {
    for (const [id, entry] of Object.entries(saved)) {
      if (entry?.owner !== 'lean' || !INSTALLABLE_HARNESSES.includes(id) || (installed[id] && installed[id].owner !== 'lean')) continue;
      const pin = pinFor(id, platform);
      const currentVersion = /^\d+\.\d+\.\d+/.test(installed[id]?.version ?? '');
      if (id === 'antigravity' && currentVersion && compare(installed[id].version, pin.version) > 0) {
        notes.push(`agy updated itself to ${installed[id].version} (newer than pin ${pin.version}): left as it is`);
        continue;
      }
      if (!installed[id] || installed[id].version !== pin.version) add(id, Boolean(installed[id]));
    }
  }
  return { actions: [], commands, notes };
}

export function harnessDoctorRows(harnesses = {}, pins = PINS, required = new Set(), platform = process.platform) {
  return Object.entries(harnesses).map(([id, h]) => {
    const pin = pins[id === 'antigravity' && platform === 'darwin' ? 'antigravity-cask' : PIN_KEY[id]];
    if (!h.version && required.has(id)) return { item: id, status: 'error', detail: `not found, required harness${pin ? `, CI tested ${pin.version}` : ''}` };
    if (!pin) return { item: id, status: 'ok', detail: `${h.version ?? 'unknown'}, ${h.source ?? 'unknown'}, ${h.owner ?? 'yours'}` };
    const delta = /^\d+\.\d+\.\d+/.test(h.version ?? '') ? compare(h.version, pin.version) : null;
    if (id === 'antigravity' && h.owner === 'lean' && delta !== null && delta > 0) {
      return { item: id, status: 'ok', detail: `agy updated itself to ${h.version} (newer than pin ${pin.version}): left as it is` };
    }
    const relation = delta === null ? 'unknown' : delta > 0 ? 'newer' : delta < 0 ? 'older' : 'same';
    return {
      item: id,
      status: delta ? 'note' : 'ok',
      detail: `${h.version ?? 'not found'}, ${h.source ?? 'unknown'}, ${h.owner ?? 'yours'}, CI tested ${pin.version} (${relation})`,
    };
  });
}
