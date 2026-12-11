// Warp and Orca on macOS and Windows: detect the app, plan the agent integrations, and (opt-in with
// --install-terminal) install or update the app itself: a pinned, sha256-checked download, except Warp on macOS (Homebrew cask).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { which, whereFirst, quiet } from './system.mjs';
import { hasProxy, allowedEnv } from './network.mjs';
import { CURL_RETRY } from './retry.mjs';
import { skillSource, skillsCli, PINS } from './pins.mjs';
import { fileURLToPath } from 'node:url';

const VERIFY = fileURLToPath(new URL('./verify-sha256.mjs', import.meta.url));

export const TERMINALS = ['warp', 'orca'];
// Optional apps lean-agents can install and update, and where the installed version is read from.
const APP_INFO = {
  warp: { label: 'Warp', mac: 'Warp.app', win: 'Warp' },
  orca: { label: 'Orca', mac: 'Orca.app', win: 'Orca' },
};
// Orca's own --agent ids (#728, from a real `orca skills install --dry-run --json`).
export const ORCA_SKILL_AGENT = { claude: 'claude', 'opencode-v2': 'opencode2', 'vscode-copilot': 'copilot', cursor: 'cursor', antigravity: 'antigravity' };
// The skills every selected agent needs: orchestration for lean-team, orca-cli for `orca`, orca-computer-use for computer use.
export const ORCA_SKILLS = ['orca-cli', 'orchestration', 'orca-computer-use'];
// Orca's hooks POST status to 127.0.0.1; Windows curl sends loopback to the proxy unless NO_PROXY lists it.
const LOOPBACK = ['localhost', '127.0.0.1', '::1'];
const ORCA_TELEMETRY_ENV = ['DO_NOT_TRACK', 'ORCA_TELEMETRY_DISABLED'];
// #728: this Node's `/bin/sh` answers `command -v` from its own search, not the PATH it is given, so Orca's lookup asks the PATH instead.
const orcaFind = (bin, env) => whereFirst(bin, env);
const ps = (script) => ['powershell', '-NoProfile', '-NonInteractive', '-Command', script];

// `platform` and `env` are parameters so tests can fake an OS without touching the machine.
export function detectTerminals(home, { platform = process.platform, env = process.env, system = true, exists = fs.existsSync, find = which } = {}) {
  const has = (...paths) => paths.some((p) => p && exists(p));
  const found = [];
  // `system` is false for a run with --home: it looks only inside it, so a throwaway HOME behaves the same on every machine.
  const apps = platform === 'darwin' ? [path.join(home, 'Applications'), ...(system ? ['/Applications'] : [])] : [];
  const local = platform === 'win32' && system ? env.LOCALAPPDATA : null;
  // PATH lookups are system-wide, so they follow `system` too. Linux `orca` is the GNOME screen reader: not a signal.
  // Windows: `%LOCALAPPDATA%\Programs\Orca` is a real install (#22); the Warp Windows install folder is not confirmed yet.
  const onPath = (bin) => system && find(bin);
  if (has(...apps.map((d) => path.join(d, 'Warp.app')), local && path.join(local, 'Programs', 'Warp')) || onPath('warp-terminal')) found.push('warp');
  if (has(...apps.map((d) => path.join(d, 'Orca.app')), local && path.join(local, 'Programs', 'Orca')) || (platform !== 'linux' && onPath('orca'))) found.push('orca');
  return found;
}

// The absolute .app path an optional app was found at; null when absent (macOS only).
export function installedAppPath({ home, app, platform = process.platform, system = true, exists = fs.existsSync } = {}) {
  if (platform !== 'darwin' || !APP_INFO[app]) return null;
  const apps = [path.join(home, 'Applications', APP_INFO[app].mac), ...(system ? [path.join('/Applications', APP_INFO[app].mac)] : [])];
  return apps.find(exists) ?? null;
}

// Where an Orca update must write, and why it cannot happen now. A /Applications copy needs no sudo to replace;
// when it does, and when Orca is running, the caller shows a plan row instead of a command.
export function appUpdateTarget({ home, app, platform = process.platform, system = true, exists = fs.existsSync, writable = (d) => { try { fs.accessSync(d, fs.constants.W_OK); return true; } catch { return false; } }, running = false } = {}) {
  if (app !== 'orca') return {};
  if (running) return { blocked: 'Orca is running: quit Orca, then run --update again' };
  if (platform !== 'darwin') return {};
  const found = installedAppPath({ home, app, platform, system, exists });
  if (!found) return {};
  if (path.dirname(found) === path.join(path.sep, 'Applications') && !writable(path.dirname(found))) {
    return { path: found, blocked: `${found} is in /Applications, which needs sudo: move Orca to ~/Applications or update it yourself` };
  }
  return { path: found };
}

// Whether the app is running, so an update never replaces it underneath the user.
export function appRunning({ app, platform = process.platform, run = quiet } = {}) {
  if (!APP_INFO[app]) return false;
  const name = APP_INFO[app].win;
  if (platform === 'darwin') return run(['pgrep', '-x', name]).ok;
  if (platform === 'win32') return run(ps(`if (Get-Process -Name ${name} -ErrorAction SilentlyContinue) { exit 0 }; exit 1`)).ok;
  return false;
}

// Installed optional app versions ({ warp, orca }), read from the platform. `system` is false for a run with --home:
// it never reads the real machine's registry. Null when absent or unreadable.
export function installedAppVersions({ home, platform = process.platform, system = true, run = quiet, exists = fs.existsSync, env = process.env } = {}) {
  const out = {};
  // Test-only: a fake probe keeps engine tests on --no-exec while they exercise the update flow.
  let fake = null;
  try { fake = env.LEAN_AGENTS_APP_VERSIONS ? JSON.parse(env.LEAN_AGENTS_APP_VERSIONS) : null; } catch { fake = null; }
  if (fake) {
    for (const app of Object.keys(APP_INFO)) if (Object.hasOwn(fake, app)) out[app] = String(fake[app]);
    return out;
  }
  if (platform !== 'darwin' && platform !== 'win32') return out;
  for (const [app, info] of Object.entries(APP_INFO)) {
    let version = null;
    if (platform === 'darwin') {
      const apps = [path.join(home, 'Applications', info.mac), ...(system ? [path.join('/Applications', info.mac)] : [])];
      const found = apps.find(exists);
      if (found) {
        const r = run(['defaults', 'read', path.join(found, 'Contents', 'Info.plist'), 'CFBundleShortVersionString']);
        if (r.ok && r.out.trim()) version = r.out.trim();
      }
    } else if (system) {
      const script = `$p = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq '${info.win}' } | Select-Object -First 1; if ($p) { [Console]::Out.Write($p.DisplayVersion) }`;
      const r = run(ps(script));
      if (r.ok && r.out.trim()) version = r.out.trim();
    }
    if (version) out[app] = version;
  }
  return out;
}

// --terminal value to a list; "both" and "none" are shorthands.
export function parseTerminal(v) {
  if (v === 'both') return [...TERMINALS];
  if (v === 'none') return [];
  if (TERMINALS.includes(v)) return [v];
  throw new Error('--terminal takes warp, orca, both or none');
}

// Commands only: OpenCode plugin entries go into the OpenCode adapter's own json edit, because two
// json actions on one file would each start from the unedited text.
// `system` is false for --home runs: Windows user env changes are real-machine only.
export function terminalCommands({ home, terminals = [], installTerminals = [], updateApps = [], adoptedTerminals = [], appPaths = {}, agents = [], network = {}, platform = process.platform, env = process.env, system = true, readEnv = readWindowsEnv, find = orcaFind, exists, run }) {
  const commands = [];

  const arch = platform === 'darwin' ? process.arch : 'x64';
  const warpPin = PINS['warp-app'];
  const orcaPin = PINS['orca-app'];
  const canInstall = system && (platform === 'darwin' || platform === 'win32');

  if (canInstall && installTerminals.includes('warp')) {
    const updating = updateApps.includes('warp');
    const adopted = adoptedTerminals.includes('warp');
    if (platform === 'darwin') {
      commands.push({
        tool: 'warp',
        harness: 'warp',
        harnessSource: 'native',
        // One desc per app for install and update: state.commands is keyed by desc, so --uninstall runs the undo once.
        desc: 'Install Warp app',
        optional: true,
        skipIfExists: updating ? undefined : [path.join(home, 'Applications', 'Warp.app'), '/Applications/Warp.app'],
        // The cask follows upstream, not the Windows pin: `brew install` is a no-op when Warp is already there.
        run: [['bash', '-c', updating
          ? 'if command -v brew >/dev/null 2>&1; then brew upgrade --cask warp; else echo "Error: Homebrew is required to update Warp on macOS. Please update Warp manually from https://warp.dev" >&2; exit 1; fi'
          : 'if command -v brew >/dev/null 2>&1; then brew install --cask warp; else echo "Error: Homebrew is required to install Warp on macOS. Please install Warp manually from https://warp.dev" >&2; exit 1; fi']],
        undo: adopted ? [] : [['bash', '-c', 'if command -v brew >/dev/null 2>&1; then brew uninstall --cask warp; fi']],
      });
    } else if (platform === 'win32') {
      const url = warpPin.url['windows-x64'];
      const sha = warpPin.sha256['windows-x64'];
      const exe = path.join(os.tmpdir(), 'warp-installer.exe');
      const local = env.LOCALAPPDATA;
      // Inno Setup cancels silently while Warp runs: refuse the update instead of reporting a false success.
      const guard = updating ? [ps(`if (Get-Process -Name warp -ErrorAction SilentlyContinue) { Write-Error 'Warp is running: quit Warp, then run --update again'; exit 1 }`)] : [];
      commands.push({
        tool: 'warp',
        harness: 'warp',
        harnessSource: 'native',
        desc: 'Install Warp app',
        optional: true,
        skipIfExists: updating ? undefined : [`${local}\\Programs\\Warp`],
        run: [
          ...guard,
          ['curl', '-fsSL', '-o', exe, ...CURL_RETRY, url],
          ['node', VERIFY, exe, sha],
          [exe, '/CURRENTUSER', '/VERYSILENT']
        ],
        always: [
          ps(`if (Test-Path "${exe}") { Remove-Item "${exe}" }`)
        ],
        // Inno Setup cancels silently while Warp runs and relaunches from %TEMP%; refuse, then wait for it.
        undo: adopted ? [] : [ps(`$u = "$env:LOCALAPPDATA\\Programs\\Warp\\unins000.exe"; if (-not (Test-Path $u)) { exit 0 }; if (Get-Process -Name warp -ErrorAction SilentlyContinue) { Write-Error 'Warp is running: close it, then run --uninstall again'; exit 1 }; $p = Start-Process -FilePath $u -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -Wait -PassThru; for ($i = 0; $i -lt 30 -and (Test-Path $u); $i++) { Start-Sleep 2 }; if (Test-Path $u) { Write-Error "Warp uninstaller exit code $($p.ExitCode)"; exit 1 }`)],
      });
    }
  }

  if (canInstall && installTerminals.includes('orca')) {
    const updating = updateApps.includes('orca');
    const adopted = adoptedTerminals.includes('orca');
    if (platform === 'darwin') {
      const key = arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
      const url = orcaPin.url[key];
      const sha = orcaPin.sha256[key];
      // Update in place: a stale /Applications copy must not stay next to a new ~/Applications one.
      const target = updating ? (appPaths.orca ?? path.join(home, 'Applications', 'Orca.app')) : path.join(home, 'Applications', 'Orca.app');
      const guard = updating ? 'if pgrep -x Orca >/dev/null 2>&1; then echo "Orca is running: quit Orca, then run --update again" >&2; exit 1; fi\n' : '';
      // Paths, url and sha arrive as positional args, never spliced into the script text.
      const script = `set -e
TARGET="$1"
URL="$2"
SHA="$3"
VERIFY="$4"
${guard}DIR=$(mktemp -d)
MOUNT="$DIR/mount"
MOUNTED=0
cleanup() {
  if [ "$MOUNTED" -eq 1 ]; then
    hdiutil detach "$MOUNT" -force >/dev/null 2>&1 || true
  fi
  rm -rf "$DIR"
  if [ "\${SWAPPING:-0}" != 1 ]; then rm -rf "$TARGET.new"; fi
}
trap cleanup EXIT
curl -fsSL ${CURL_RETRY.join(' ')} -o "$DIR/orca.dmg" "$URL"
node "$VERIFY" "$DIR/orca.dmg" "$SHA"
hdiutil attach -nobrowse -readonly -mountpoint "$MOUNT" "$DIR/orca.dmg"
MOUNTED=1
mkdir -p "$(dirname "$TARGET")"
rm -rf "$TARGET.new"
ditto "$MOUNT/Orca.app" "$TARGET.new"
SWAPPING=1
rm -rf "$TARGET"
mv "$TARGET.new" "$TARGET"
`;
      commands.push({
        tool: 'orca',
        harness: 'orca',
        harnessSource: 'native',
        desc: 'Install Orca app',
        optional: true,
        skipIfExists: updating ? undefined : [path.join(home, 'Applications', 'Orca.app'), '/Applications/Orca.app'],
        run: [
          ['bash', '-c', script, 'lean-agents-orca', target, url, sha, VERIFY]
        ],
        undo: adopted ? [] : [['rm', '-rf', target]],
      });
    } else if (platform === 'win32') {
      const url = orcaPin.url['windows-x64'];
      const sha = orcaPin.sha256['windows-x64'];
      const exe = path.join(os.tmpdir(), 'orca-installer.exe');
      const local = env.LOCALAPPDATA;
      const guard = updating ? [ps(`if (Get-Process -Name Orca -ErrorAction SilentlyContinue) { Write-Error 'Orca is running: quit Orca, then run --update again'; exit 1 }`)] : [];
      commands.push({
        tool: 'orca',
        harness: 'orca',
        harnessSource: 'native',
        desc: 'Install Orca app',
        optional: true,
        skipIfExists: updating ? undefined : [`${local}\\Programs\\Orca`],
        run: [
          ...guard,
          ['curl', '-fsSL', '-o', exe, ...CURL_RETRY, url],
          ['node', VERIFY, exe, sha],
          [exe, '/currentuser', '/S']
        ],
        always: [
          ps(`if (Test-Path "${exe}") { Remove-Item "${exe}" }`)
        ],
        // The NSIS uninstaller relaunches itself from %TEMP% and returns at once: wait until it has removed itself.
        undo: adopted ? [] : [ps(`$u = "$env:LOCALAPPDATA\\Programs\\Orca\\Uninstall Orca.exe"; if (-not (Test-Path $u)) { exit 0 }; Start-Process -FilePath $u -ArgumentList '/S' -Wait; for ($i = 0; $i -lt 60 -and (Test-Path $u); $i++) { Start-Sleep 2 }; if (Test-Path $u) { Write-Error 'Orca uninstaller did not finish in 120 s'; exit 1 }`)],
      });
    }
  }

  if (terminals.includes('orca')) {
    const as = [...new Set(agents.map((a) => ORCA_SKILL_AGENT[a]).filter(Boolean))];
    if (as.length) {
      // #728: no `orca` on the PATH the step would run with means every Orca step is skipped, with one row saying so: a bare
      // `orca` is never spawned (there is nothing to run, and the tips say where the binary lives).
      const bin = orcaCliPath({ platform, env, find, exists });
      if (!bin) { commands.push({ tool: 'orca', desc: ORCA_MISSING_DESC, run: [], undo: [], manual: true, optional: true }); }
      else {
        // A failed dry run says nothing about a foreign copy, so the plain step stays: no --force on a guess.
        // `find` is handed on: the probe must look where the step will run, or a test's PATH decides nothing.
        // `run` (when a caller injects one) reaches the dry-run probe too: the probe must ask the same Orca the step will run.
        const foreign = orcaSkillsToReplace({ home, agents: as, platform, env, find, exists, ...(run !== undefined && { run }) });
        // One install command, never two: with a foreign copy the same `orca skills install` runs with --force, which moves
        // the other tool's copy to ~/.agents/.orca-skill-backups and then installs. Without one, the plain step (a dry run that
        // failed says nothing about a foreign copy, so it never forces on a guess).
        const force = foreign.length > 0;
        commands.push({ ...orcaSkillCommands({ bin, agents: as, force })[0], ...(force && { desc: ORCA_MIGRATION_DESC }), ...(home && { env: orcaHome(home) }) });
      }
    }
    if (platform === 'win32' && system) commands.push(...orcaWindowsCommands({ network, env, readEnv }));
  }
  return commands;
}

// #728: Orca's own installer writes its bundled copy into ~/.agents/skills and links it into each selected agent folder
// (Antigravity included), and Orca's "Update skills" only refreshes copies Orca wrote.
// Orca has no home flag: it takes the folder from the environment, so --home must set it for every Orca child.
const orcaHome = (home) => ({ HOME: home, USERPROFILE: home });
const orcaSkillArgv = (bin, agents, { force = false } = {}) => [bin, 'skills', 'install',
  ...ORCA_SKILLS.flatMap((s) => ['--skill', s]), '--agent', agents.join(','), ...(force ? ['--force'] : []), '--json'];

export function orcaSkillCommands({ bin, agents = [], force = false } = {}) {
  return [{
    tool: 'orca',
    desc: 'Orca skills (orca-cli, orchestration, orca-computer-use) for the selected agents, via `orca skills install`',
    run: [orcaSkillArgv(bin, agents, { force })],
    filesOnly: true, // #546: the install only copies skill files; no running OpenCode to wait for
    // What Orca reported (its whole stdout) becomes file rows in state.json (lean.mjs): --uninstall removes those digests only.
    orcaPlan: true,
    undo: [],
  }];
}

// The step --uninstall cannot take back itself: a step of its own so the plan says why it runs (--update re-runs it too).
export const ORCA_MISSING_DESC = 'Orca skills skipped: the `orca` CLI was not found (open Orca and run its "Install CLI & Skills", then --update)';
export const ORCA_MIGRATION_DESC = 'Replace the copies in ~/.agents/skills another tool wrote (Orca moves them to ~/.agents/.orca-skill-backups first)';

// The ~/.agents/skills copies Orca's dry run reported as `leave`: another writer's copy, which --force replaces after moving it
// to ~/.agents/.orca-skill-backups. Read-only at plan time; empty when Orca is missing or its dry run fails (no force on a guess).
export function orcaSkillsToReplace({ home, agents = [], platform = process.platform, env = process.env, find = orcaFind, exists, run = quiet } = {}) {
  if (!agents.length || !home) return [];
  const bin = orcaCliPath({ platform, env, find, exists });
  if (!bin) return [];
  const r = run(orcaSkillArgv(bin, agents).toSpliced(-1, 0, '--dry-run'), 30000, { ...allowedEnv(env), ...orcaHome(home) });
  const plan = r.ok ? parseOrcaPlan(r.out) : null;
  const shared = orcaSkillsAt(home).map((d) => (platform === 'win32' ? d.replace(/[\\/]/g, '\\') : d));
  return orcaPlannedChanges(plan).filter((c) => c.action === 'leave' && shared.some((d) => d.toLowerCase() === c.path.toLowerCase()));
}

// The path Orca's own CLI ships with: on PATH, or the installer's folder. Null when Orca was not found.
export function orcaCliPath({ platform = process.platform, env = process.env, find = orcaFind, exists = fs.existsSync } = {}) {
  // `find` looks in `env`'s PATH (#728: it used to read the real one, so a test PATH or a no-Orca machine found the app copy).
  const onPath = find('orca', env);
  if (onPath) {
    // #842: Orca's own orca.cmd only guards and forwards to the orca.exe beside it (its message says to call orca.exe directly);
    // spawning it through cmd.exe re-parses its `if /I "%~1"=="..."` and fails. The .exe takes the same arguments.
    const exe = platform === 'win32' && /\.cmd$/i.test(onPath) && path.win32.join(path.win32.dirname(onPath), 'orca.exe');
    return exe && exists(exe) ? exe : onPath;
  }
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const fixed = [
    platform === 'darwin' && '/Applications/Orca.app/Contents/Resources/bin/orca',
    platform === 'win32' && env.LOCALAPPDATA && pathMod.join(env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin', 'orca.exe'),
  ].filter(Boolean);
  return fixed.find(exists) ?? null;
}

// The shared copies Orca writes first, one per skill.
export const orcaSkillsAt = (home) => ORCA_SKILLS.map((s) => path.join(home, '.agents', 'skills', s));

// `orca skills install --json` (verified on macOS, Orca CLI 1.4.280, 2026-12-08): one pretty-printed object on stdout whose
// `plan.skills[].ops[]` are `{ path, kind, observed }`, with `kind` one of write, link, replace, keep, leave. Progress lines may
// come first (and the step log keeps the `$ argv` header) and warnings may follow, so the LAST complete plan object wins.
// The index just past the `}` closing the object that opens at `start`, or -1.
const objectEnd = (text, start) => {
  for (let i = start, depth = 0, quoted = false; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
};

export function parseOrcaPlan(out) {
  const text = String(out ?? '');
  for (let start = text.lastIndexOf('{'); start >= 0; start = start ? text.lastIndexOf('{', start - 1) : -1) {
    let v;
    try { v = JSON.parse(text.slice(start, objectEnd(text, start))); } catch { continue; }
    if (v && typeof v === 'object' && v.plan && Array.isArray(v.plan.skills)) return v.plan;
  }
  return null;
}

// The locations an install would write or link: { skill, action, path, observed }. `keep`: already Orca's, untouched.
export function orcaPlannedChanges(plan) {
  return (plan?.skills ?? []).flatMap((s) => (s.ops ?? [])
    .filter((op) => typeof op.path === 'string' && op.path)
    .map((op) => ({ skill: s.name ?? s.skill, action: op.kind, path: op.path, ...(op.observed && { observed: op.observed }) })));
}

// One Windows env value from the User or Machine scope (null when unset); plan time only, read-only.
function readWindowsEnv(scope, name) {
  const r = quiet(ps(`[Console]::Out.Write([Environment]::GetEnvironmentVariable('${name}','${scope}'))`));
  return r.ok && r.out.trim() ? r.out.trim() : null;
}

function orcaWindowsCommands({ network, env, readEnv }) {
  const commands = [];
  if (network.telemetry === 'off') {
    for (const name of ORCA_TELEMETRY_ENV) {
      commands.push({
        tool: 'orca',
        desc: `Orca telemetry off: ${name}=1 in your Windows user env (restart Orca)`,
        run: [ps(`[Environment]::SetEnvironmentVariable('${name}','1','User')`)],
        undo: [ps(`[Environment]::SetEnvironmentVariable('${name}',$null,'User')`)],
        // A value you already set is yours: never overwritten, never undone.
        skipIfOutput: { cmd: ps(`if (-not ([Environment]::GetEnvironmentVariable('${name}','User') -or [Environment]::GetEnvironmentVariable('${name}','Machine'))) { exit 1 }`) },
      });
    }
  }
  if (hasProxy(env)) {
    // Scopes decide, not this shell: a value set only in the current session is not persisted anywhere.
    const user = readEnv('User', 'NO_PROXY');
    const machine = readEnv('Machine', 'NO_PROXY');
    const have = (user ?? machine ?? '').split(',').map((x) => x.trim());
    const missing = LOOPBACK.filter((h) => !have.includes(h));
    if (missing.length) {
      const list = missing.map((h) => `'${h}'`).join(',');
      const get = (scope) => `[Environment]::GetEnvironmentVariable('NO_PROXY','${scope}')`;
      commands.push({
        tool: 'orca',
        desc: `NO_PROXY: add ${missing.join(', ')} to your Windows user env so Orca status hooks skip the proxy (restart Orca)`,
        // A user value shadows the machine one, so without a user value the machine value is the starting point.
        run: [ps(`$v=${get('User')}; if (-not $v) { $v=${get('Machine')} }; $l=@($v -split ',' | Where-Object { $_ }); foreach ($h in @(${list})) { if ($l -notcontains $h) { $l += $h } }; [Environment]::SetEnvironmentVariable('NO_PROXY', ($l -join ','), 'User')`)],
        // Drops only our entries. With no user value before, the var was ours: remove it once nothing but the machine value is left.
        undo: [ps(`$l=@(${get('User')} -split ',' | Where-Object { $_ -and @(${list}) -notcontains $_ }); ${user ? '' : `$l=@($l | Where-Object { @(${get('Machine')} -split ',') -notcontains $_ }); `}[Environment]::SetEnvironmentVariable('NO_PROXY', $(if ($l.Count) { $l -join ',' } else { $null }), 'User')`)],
      });
    }
  }
  return commands;
}

// Git Bash's bash.exe absolute path, found under the standard install folders; null off Windows or not found.
// MSYSTEM alone (a shell started from Git Bash) carries no path, so it is not a source here.
export function gitBashPath({ platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32') return null;
  // USERPROFILE too: winget's user-scope Git follows the profile folder, which differs from LOCALAPPDATA when USERPROFILE is overridden.
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.USERPROFILE && path.join(env.USERPROFILE, 'AppData', 'Local', 'Programs')];
  for (const d of roots) {
    if (!d) continue;
    const p = path.join(d, 'Git', 'bin', 'bash.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// Git Bash on Windows: a shell started from it, or the standard install folders.
function gitBashPresent({ platform, env }) {
  if (platform !== 'win32') return false;
  return Boolean(env.MSYSTEM) || Boolean(gitBashPath({ platform, env }));
}

// Which shell the agent will use on Windows, and what breaks without Git Bash. null off Windows.
export function shellNotice({ platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32') return null;
  if (gitBashPresent({ platform, env })) return { ok: true, text: 'Windows shell: Git Bash found. RTK and bash-style commands can run there.' };
  return { ok: false, text: 'Windows shell: Git Bash not found, so agents fall back to PowerShell or cmd.exe. RTK rewrites and bash-style commands then fail or are skipped, output is not compressed (more tokens) and the rules\' POSIX examples do not apply. Fix: install Git for Windows (winget install Git.Git), then run --doctor.' };
}

// Marked ~/.bashrc block for Git Bash. Entries are appended at run time, so the user's own NO_PROXY is kept.
export function gitBashActions({ home, terminals, agents, platform = process.platform, env = process.env }) {
  if (!gitBashPresent({ platform, env })) return [];
  const lines = [];
  if (agents.includes('cursor')) {
    lines.push(
      '# Cursor CLI hooks are denied under Git Bash unless MSYSTEM and SHELL are empty.',
      "alias agent='MSYSTEM= SHELL= agent.cmd'",
      "alias cursor-agent='MSYSTEM= SHELL= cursor-agent.cmd'",
    );
  }
  if (terminals.includes('orca') && hasProxy(env)) {
    lines.push(
      '# Orca status hooks call 127.0.0.1 with curl: keep loopback off the proxy.',
      `for h in ${LOOPBACK.join(' ')}; do`,
      '  case ",$NO_PROXY," in *",$h,"*) ;; *) NO_PROXY="${NO_PROXY:+$NO_PROXY,}$h" ;; esac',
      '  case ",$no_proxy," in *",$h,"*) ;; *) no_proxy="${no_proxy:+$no_proxy,}$h" ;; esac',
      'done',
      'export NO_PROXY no_proxy',
    );
  }
  return lines.length ? [{ kind: 'block', toml: true, path: path.join(home, '.bashrc'), body: lines.join('\n') }] : [];
}

// Manual steps lean-agents cannot script: printed after install and by --doctor.
// `check` (when present) says whether a step is already done.
export function stillNeeded({ home, terminals, agents, platform = process.platform, env = process.env, exec = false, readEnv = readWindowsEnv, find = orcaFind, exists }) {
  const out = [];
  if (agents.includes('cursor')) {
    out.push({ text: 'Cursor: run `agent login` once (CLI) and sign in to the Cursor app; `agent mcp login <server>` for any MCP server that needs OAuth.' });
    out.push({ text: 'Cursor: paste your global rules into Cursor Settings > Rules > User Rules (there is no file for them); --project writes team rules instead.' });
    if (hasProxy(env)) out.push({ text: 'Cursor behind a proxy: export HTTP_PROXY, HTTPS_PROXY and NODE_USE_ENV_PROXY=1 in your shell profile (lean-agents never writes proxy values).' });
  }
  if (terminals.includes('orca')) {
    // The skills come from Orca's own installer, which needs its CLI (#728). One "Install CLI & Skills" tip either way.
    const bin = orcaCliPath({ platform, env, find, exists });
    if (!bin) {
      const where = platform === 'win32' ? ' Settings > General > "Install CLI & Skills" adds %LOCALAPPDATA%\\Programs\\Orca\\resources\\bin to PATH.' : '';
      out.push({ text: `Orca skills: the \`orca\` CLI was not found, so \`orca skills install\` cannot run.${where} Then run --update.` });
    } else if (platform === 'win32') {
      out.push({ text: 'Orca: click "Install CLI & Skills" in Orca to put `orca` on PATH (%LOCALAPPDATA%\\Programs\\Orca\\resources\\bin).', check: exec ? () => Boolean(find('orca', env)) : undefined });
    }
    if (platform === 'win32' && hasProxy(env)) {
      // Orca hands its own env to every terminal and Bun (OpenCode) reads proxy vars once, so a NO_PROXY added later needs an Orca restart.
      out.push({
        text: 'Orca behind a proxy: the Windows user NO_PROXY must list localhost, 127.0.0.1 and ::1, and Orca must be restarted after you change it (an Orca started earlier keeps the old value: status posts go to the proxy and fail with 403).',
        check: exec ? () => LOOPBACK.every((h) => (readEnv('User', 'NO_PROXY') ?? readEnv('Machine', 'NO_PROXY') ?? '').split(',').map((x) => x.trim()).includes(h)) : undefined,
      });
    }
    // Mod+P is Ctrl+P on Windows; the rebind is the owner's report from the Windows work PC (#78).
    if (platform === 'win32') out.push({ text: 'Orca: Ctrl+P opens Orca\'s worktree quick-open, so OpenCode never sees it. To keep Ctrl+P for OpenCode, put {"platforms":{"win32":{"worktree.quickOpen":["Ctrl+Shift+P"]}}} in ~/.orca/keybindings.json (lean-agents never edits that file).' });
    out.push(
      { text: 'Orca: the first launch turns on agent status hooks, which write into ~/.claude/settings.json and ~/.cursor/hooks.json (Settings > Agents > Agent status hooks). --uninstall leaves them alone.', check: () => orcaHooksFound(home).length > 0 },
      { text: 'Orca: Settings > Agents > Agent permissions may start agents in Yolo mode; pick Manual if you expect approval prompts.' },
      { text: 'Orca: Settings > Session History > "Search inside sessions" indexes the full text of every agent chat on this machine; it is on by default.' },
      { text: 'Orca: Settings > Prompt cache timer: turn it on and match the duration to your provider\'s cache TTL (Claude: 5 min) so you resume before the cache expires.' },
      { text: 'Orca: Settings > Agents > Keep computer awake > Agent keeps long agent runs alive without keeping an idle PC awake.' },
      { text: 'Orca: Settings > Agents > Auto-generate tab titles tells parallel agents apart.' },
      { text: 'Orca: restart Orca after env changes, then start a fresh agent tab (restored tabs keep the old env).' },
    );
  }
  return out;
}

// Orca hook entries found in other agents' configs, for --doctor.
const ORCA_HOOK = /[\\/]\.orca[\\/]agent-hooks|orca-agent-hook|ORCA_AGENT_HOOK/i;
export function orcaHooksFound(home) {
  return [path.join(home, '.claude', 'settings.json'), path.join(home, '.cursor', 'hooks.json')].filter((f) => {
    if (!fs.existsSync(f)) return false;
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { return false; }
    // On Windows Orca writes the Cursor hook as a PowerShell -EncodedCommand (UTF-16LE base64).
    const decoded = [...text.matchAll(/-EncodedCommand\s+([A-Za-z0-9+/=]+)/gi)].map((m) => Buffer.from(m[1], 'base64').toString('utf16le'));
    return [text, ...decoded].some((t) => ORCA_HOOK.test(t));
  });
}

// True when an Orca opt-out is already set (Windows real home only). Reads process.env only: on Windows
// it carries the User and Machine vars from login, and spawning PowerShell here would touch USERPROFILE on a dry run.
export function orcaEnvSet({ platform = process.platform, system = true, env = process.env } = {}) {
  if (platform !== 'win32' || !system) return false;
  return ORCA_TELEMETRY_ENV.some((name) => Boolean(env[name]));
}

// Printed with the all-off network preset; app settings stay the user's.
export function terminalPrivacyNotes(terminals, { orcaEnvSet = false } = {}) {
  const notes = [];
  if (terminals.includes('warp')) notes.push('Warp telemetry: set `[privacy] telemetry_enabled = false` in its settings.toml (the free plan may need it on for AI)');
  if (terminals.includes('orca') && !orcaEnvSet) notes.push('Orca telemetry: set DO_NOT_TRACK=1 where Orca starts, or turn off Settings > Privacy > Share anonymous usage data');
  return notes;
}
