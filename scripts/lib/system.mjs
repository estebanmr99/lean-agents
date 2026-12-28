// Detection of agents and prerequisites, and running external commands.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmSpec, bunPin } from './pins.mjs';
import { allowedEnv } from './network.mjs';
import { CURL_RETRY } from './retry.mjs';
import { isInside } from './fsops.mjs';
import { decodeOutput, psUtf8Argv } from './decode.mjs';
import { RTK_WINGET } from './owned-tools.mjs';

const isWin = process.platform === 'win32';
// Only a local drive-letter path is trusted: a relative or UNC value lets Windows find the file in the child's cwd (#640).
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
const envValue = (env, name) => {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
};

// Windows OS tools live outside PATH (#636): a bare name would be searched in the current folder first.
export const sys32 = (...parts) => path.win32.join(
  DRIVE_PATH.test(envValue(process.env, 'SystemRoot') ?? '') ? envValue(process.env, 'SystemRoot') : 'C:\\Windows',
  'System32', ...parts,
);
export const comspec = (env = process.env) => {
  const value = envValue(env, 'ComSpec');
  return value && DRIVE_PATH.test(value) ? value : sys32('cmd.exe');
};

// `where` searches the current folder before PATH (#630); on Windows, drop a cwd match unless the cwd is on PATH.
export function dropCwd(results, cwd = process.cwd(), pathVar = '', realpath = fs.realpathSync.native) {
  // os.tmpdir() and PATH may spell a folder in 8.3 short form while `where` prints the long form (#630).
  const real = (p) => { try { return realpath(p); } catch { return path.win32.resolve(p); } };
  const norm = (p) => real(path.win32.resolve(p)).toLowerCase();
  const here = norm(cwd);
  // A quoted entry is the same folder; a relative entry (`.` included) resolves against the child's cwd.
  const entry = (d) => norm(path.win32.resolve(cwd, d.replace(/^"|"$/g, '')));
  const onPath = String(pathVar).split(path.win32.delimiter).filter(Boolean).some((d) => entry(d) === here);
  return onPath ? results : results.filter((f) => norm(path.win32.dirname(f)) !== here);
}

// Every match, in PATH order. POSIX: `command -v` gets the name as "$1", never spliced into the script (#475); /bin/sh is
// spawned directly (no `shell: true`), so the name never reaches a second parse. `env` decides which PATH is searched
// (#728: Orca's own binary lives in an app folder this one PATH has but a test's does not).
const whereAll = (bin, env) => {
  const envOpt = env ? { env } : {};
  const r = isWin ? spawnSync(sys32('where.exe'), [bin], { encoding: 'utf8', ...envOpt }) : spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', bin], { encoding: 'utf8', ...envOpt });
  const all = r.status === 0 ? r.stdout.trim().split(/\r?\n/).filter(Boolean) : [];
  if (!isWin) return all;
  const e = env || process.env;
  const key = Object.keys(e).find((k) => k.toLowerCase() === 'path');
  return dropCwd(all, process.cwd(), key ? e[key] : '');
};
export const which = (bin, env = process.env) => whereAll(bin, env)[0] ?? null;

// For callers that must probe a PATH they were handed (#728). This Node's `/bin/sh` answers `command -v` from its own search rather
// than `env`'s PATH, and env-less it falls back to its executable's folder, so the answer is kept only when `env`'s PATH holds it.
// `where.exe` prints Windows paths whatever host this runs on, so both sides use the same path grammar as the output (#728).
// A match comes back in the PATH entry's own spelling: it may be 8.3 short (`RUNNER~1`) where `where.exe` prints long (#630).
export const whereFirstIn = (found, env, win = isWin, realpath = fs.realpathSync.native) => {
  const given = Object.keys(env ?? {}).find((k) => k.toLowerCase() === 'path');
  if (!found || !given) return found;
  const P = win ? path.win32 : path;
  const norm = (d) => {
    let s = d;
    if (win) try { s = realpath(d); } catch { /* no such folder: compare it as written */ }
    s = s.replace(/[\\/]+$/, '');
    return win ? s.toLowerCase() : s;
  };
  const dirs = String(env[given]).split(win ? ';' : path.delimiter).filter(Boolean).map((d) => d.replace(/^"|"$/g, ''));
  const want = norm(P.dirname(found));
  const dir = dirs.find((d) => norm(d) === want);
  return dir ? P.join(dir, P.basename(found)) : null;
};
// On Windows only what can be spawned counts, as in spawnArgs: `where.exe` also lists `orca` (a shell script) and `orca.js`.
const RUNNABLE = /\.(exe|cmd|bat)$/i;
// A handed-in env without PATHEXT would give `where.exe` no extensions to try for `orca` -> `orca.cmd`.
export const whereFirst = (bin, env, { win = isWin, all = whereAll, realpath } = {}) => {
  const full = win && env && envValue(env, 'PATHEXT') === undefined ? { ...env, PATHEXT: '.COM;.EXE;.BAT;.CMD' } : env;
  const found = all(bin, full).filter((f) => !win || RUNNABLE.test(f));
  return whereFirstIn(found[0] ?? null, full, win, realpath);
};

// Windows .cmd shims (npm, npx) run through cmd.exe /d /s /c with each argument quoted and every cmd metacharacter ^-escaped,
// the way cross-spawn (MIT) does it, so cmd never sees an open quote and `&`, `%` or `|` stay literal. Node 24 deprecates
// args with `shell: true` because it only concatenates them (DEP0190, #475). A batch file re-parses its %*,
// so every argument of a shim is escaped twice: once for this cmd.exe line, once for the shim's own line.
// Any other batch file reads its arguments itself (%1, %~1) and gets one layer, or it sees the second ^ as text (#848).
const META = /([()\][%!^"`<>&|;, *?])/g;
const cmdArg = (a, twice) => {
  const quoted = `"${String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`.replace(META, '^$1');
  return twice ? quoted.replace(META, '^$1') : quoted;
};
// A shim forwards %* and reads no positional argument (%0 and %~dp0 are its own path). npm's cmd-shim and the
// npm/npx files next to node.exe look like this; Orca's orca.cmd checks "%~1" first. A file that cannot be read
// keeps the double escaping every .cmd had before #848.
const readBatch = (file) => { try { return fs.readFileSync(file, 'latin1').slice(0, 65536); } catch { return null; } };
export const isCmdShim = (text) => text == null || (/%\*/.test(text) && !/%(?:~[fdpnxsatz]*)?[1-9]/i.test(text));
export function spawnArgs(bin, args, platform = process.platform, resolve = whereAll, read = readBatch) {
  const direct = { file: bin, args, opts: {} };
  const absolute = path.win32.isAbsolute(bin);
  if (platform !== 'win32' || (absolute && /\.exe$/i.test(bin))) return direct;
  const full = /\.(cmd|bat)$/i.test(bin) && absolute ? bin : resolve(bin).find((f) => /\.(exe|cmd|bat)$/i.test(f));
  // A bare name with no PATH match would be searched in the child's cwd by libuv (#636): never hand it over.
  if (!full) return absolute ? direct : { file: bin, args, opts: {}, missing: true };
  // libuv searches the cwd before PATH for a bare name (#630), so hand it the absolute .exe `where` found.
  if (/\.exe$/i.test(full)) return { file: full, args, opts: {} };
  // The file in plain quotes (a Windows path cannot hold `"`): a ^-escaped path breaks the shim's own %~dp0.
  const twice = isCmdShim(read(full));
  const line = [`"${full}"`, ...args.map((a) => cmdArg(a, twice))].join(' ');
  return { file: comspec(), args: ['/d', '/s', '/c', `"${line}"`], opts: { windowsVerbatimArguments: true } };
}
// The shim is looked up on the child's PATH, as cmd.exe did when `shell: true` ran it.
export const spawnFor = (argv, opts = {}) => {
  const effectiveArgv = psUtf8Argv(argv);
  const s = spawnArgs(effectiveArgv[0], effectiveArgv.slice(1), process.platform, (b) => whereAll(b, opts.env));
  if (s.missing) {
    const empty = opts.encoding ? '' : Buffer.alloc(0);
    return { pid: 0, status: null, signal: null, stdout: empty, stderr: empty, output: [null, empty, empty], error: Object.assign(new Error(`spawn ${effectiveArgv[0]} ENOENT`), { code: 'ENOENT' }) };
  }
  const wantUtf8 = opts.encoding === 'utf8';
  const r = spawnSync(s.file, s.args, wantUtf8 ? { ...opts, ...s.opts, encoding: 'buffer' } : { ...opts, ...s.opts });
  if (wantUtf8) {
    if (Buffer.isBuffer(r.stdout)) r.stdout = decodeOutput(r.stdout);
    if (Buffer.isBuffer(r.stderr)) r.stderr = decodeOutput(r.stderr);
  }
  return r;
};

// The version string as the binary prints it, pre-release tag included (2.0.1-beta): what an undo must reinstall.
function probeVersion(bin, args = ['--version'], env = {}, timeout = 20000) {
  if (!path.isAbsolute(bin) && !which(bin)) return { version: null, status: null };
  const opts = { encoding: 'utf8', timeout, env: { ...allowedEnv(), ...env } };
  const r = spawnFor([bin, ...args], opts);
  const m = `${r.stdout}${r.stderr}`.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?/);
  return { version: m ? m[0] : 'unknown', status: r.status };
}

export function versionFull(bin, args = ['--version'], env = {}, timeout = 20000) {
  return probeVersion(bin, args, env, timeout).version;
}

// Doctor needs the exit status to tell a launcher stub (127) from a real CLI (#564).
export const versionProbe = (bin, args, env, timeout) => probeVersion(bin, args, env, timeout);

export const version = (bin, args, env) => versionFull(bin, args, env)?.replace(/-.*/, '') ?? null;

// A config dir from the environment counts only for the real home or inside --home:
// a run with --home must never write outside it, even when the variable is set.
export function envDir(home, name, fallback) {
  const value = process.env[name];
  if (!value || !path.isAbsolute(value)) return fallback;
  const inside = isInside(value, home);
  return home === os.homedir() || inside ? value : fallback;
}

export const configHome = (home) => envDir(home, 'XDG_CONFIG_HOME', path.join(home, '.config'));

// External tools read HOME, not --home, so a run with --home hands it down to every child.
export function isolate(home) {
  if (home === os.homedir()) return;
  const env = { XDG_CONFIG_HOME: configHome(home), COPILOT_HOME: envDir(home, 'COPILOT_HOME', path.join(home, '.copilot')) };
  for (const name of ['XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME']) {
    if (!envDir(home, name, null)) delete process.env[name];
  }
  Object.assign(process.env, env, { HOME: home, USERPROFILE: home });
}

// Where `agy` lives when it is not on PATH. install.sh: $HOME/.local/bin (--dir changes it, unknowable here);
// install.ps1: %LOCALAPPDATA%\agy\bin; ~/.gemini/bin/agy.exe was seen on Windows in #211 (who writes it: VERIFY).
export function agyCandidates(home, platform = process.platform, env = process.env) {
  if (platform !== 'win32') return [path.posix.join(home, '.local', 'bin', 'agy')];
  return [env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe'), path.win32.join(home, '.gemini', 'bin', 'agy.exe')].filter(Boolean);
}

// PATH first, then the candidates above; `ex` says whether a candidate exists (tests inject it). Returns a command that can be spawned, or null.
export function findAgy(home, platform = process.platform, env = process.env, ex = exists) {
  // The PATH lookup uses process.env (which() has no env argument): callers pass their own env for the candidate folders only.
  return which('agy') ? 'agy' : agyCandidates(home, platform, env).find(ex) ?? null;
}

// Antigravity IDE folders and the VS Code extension, by existence only (#216): nothing is read or written.
// The extension folder name is lowercase on disk (`google.google-antigravity-<version>`); Windows and Linux paths are VERIFY.
export function antigravityFootprint(home, fsx = fs) {
  const found = [];
  for (const d of ['antigravity-ide', 'antigravity-cli', 'antigravity']) {
    const p = path.join(home, '.gemini', d);
    if (fsx.existsSync(p)) found.push({ name: d === 'antigravity' ? 'antigravity (legacy)' : d, file: p });
  }
  const ext = path.join(home, '.vscode', 'extensions');
  let names = [];
  try { names = fsx.readdirSync(ext); } catch { /* no VS Code extensions folder */ }
  for (const n of names.filter((x) => x.toLowerCase().startsWith('google.google-antigravity'))) found.push({ name: 'vscode extension Google.google-antigravity', file: path.join(ext, n) });
  return found;
}

export const agyVersion = (home) => { const a = findAgy(home); return a && version(a); };

// VS Code's version from the install's package.json: `code --version` can start or hang the editor on Windows (#3, #10).
// Returns null when no package.json is found; the caller decides whether to fall back to the probe (Linux only).
export function vscodeInstallVersion(bin, platform = process.platform, fsx = fs) {
  let real = bin;
  try { real = fsx.realpathSync.native(bin); } catch { /* not on disk: use the path as given */ }
  const readVersion = (file) => { try { return JSON.parse(fsx.readFileSync(file, 'utf8')).version ?? null; } catch { return null; } };
  // bin/code: two levels up is the app folder on macOS (Contents/Resources/app) and the install root on Windows and Linux.
  const up = path.dirname(path.dirname(real));
  if (platform === 'darwin') return readVersion(path.join(up, 'package.json'));
  const direct = readVersion(path.join(up, 'resources', 'app', 'package.json'));
  if (direct) return direct;
  let folders = [];
  try { folders = fsx.readdirSync(up, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name); } catch { return null; }
  for (const name of folders) {
    const v = readVersion(path.join(up, name, 'resources', 'app', 'package.json'));
    if (v) return v;
  }
  return null;
}

export function detectAgents() {
  const found = {};
  const claude = version('claude');
  if (claude) found.claude = claude;
  const oc = version('opencode');
  if (oc && !oc.startsWith('1.')) found['opencode-v2'] = oc;
  const agy = agyVersion(os.homedir());
  if (agy) found.antigravity = agy;
  const codeBin = which('code') || which('code-insiders');
  const code = codeBin ? (vscodeInstallVersion(codeBin) ?? (process.platform === 'linux' ? version(codeBin) : null)) : null;
  if (code) found['vscode-copilot'] = code;
  const cursor = version('cursor-agent');
  if (cursor) found.cursor = cursor;
  return found;
}

export function packageManager() {
  if (isWin) return which('winget') ? 'winget' : which('scoop') ? 'scoop' : null;
  return which('brew') ? 'brew' : null;
}

// What each tool needs on PATH, and how to get it. Agent CLIs are never installed here.
export function prereqFor(tool, pm) {
  const brew = (f) => (pm === 'brew' ? [['brew', 'install', f]] : null);
  const winget = (id) => (pm === 'winget' ? [['winget', 'install', '--id', id, '-e', '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements']] : null);
  switch (tool) {
    // #839: rtk is lean-owned (scripts/lib/owned-tools.mjs plans its install); this row keeps docs and tests seeing how.
    case 'rtk':
      return { bin: 'rtk', install: brew('rtk') ?? winget(RTK_WINGET), manual: 'https://github.com/rtk-ai/rtk#installation' };
    case 'context-mode':
      return { bin: 'context-mode', install: [['npm', 'install', '-g', npmSpec('context-mode')]] };
    case 'serena':
      return { bin: 'uvx', install: brew('uv') ?? winget('astral-sh.uv'), manual: 'https://docs.astral.sh/uv/getting-started/installation/' };
    case 'playwright':
    case 'playwright-extension':
    case 'caveman':
    case 'codeburn':
      return { bin: 'npx', install: null, manual: 'https://nodejs.org/' };
    case 'gh':
      return { bin: 'gh', install: brew('gh') ?? winget('GitHub.cli'), manual: 'https://cli.github.com/' };
    case 'git':
    case 'i-have-adhd':
      return { bin: 'git', install: brew('git') ?? winget('Git.Git'), manual: 'https://git-scm.com/downloads' };
    default:
      return null;
  }
}

// One line for a missing git (team mode and the plugin installs need it); null when it is there.
export function gitHint(pm, present = which('git')) {
  if (present) return null;
  const g = prereqFor('git', pm);
  return `! git not found. ${g.install ? `Install it: ${g.install.map((a) => a.join(' ')).join(' && ')}` : `Install it from ${g.manual}`}`;
}

// Antigravity CLI and app, only when the user picked Antigravity. Only ids checked upstream (2026-11-03) run;
// the rest print the vendor link. Windows CLI installs use the pinned release zip managed by scripts/lib/harness.mjs; `Google.AntigravityCLI` has no documented scope.
// #147: Homebrew installs whatever version the cask has today; it cannot install an older one or a cask from a URL.
export const BREW_AGY_LIMIT = 'Homebrew cannot pin or verify this cask: you get its current version, unpinned by lean-agents. VERIFY';

// winget list: exit 0 = installed; only APPINSTALLER_CLI_ERROR_NO_APPLICATIONS_FOUND (0x8A150014, signed or not) = not installed.
// Anything else (timeout, source error) is no answer: installing then could record an undo for the user's own app.
const WINGET_NONE = [0x8A150014, 0x8A150014 - 2 ** 32];
export const wingetAnswer = (r) => (r.ok ? 'present' : !r.failed && WINGET_NONE.includes(r.status) ? 'absent' : 'unknown');

// #898: the Antigravity desktop App (cask `antigravity`, winget `Google.Antigravity`) replaced the IDE as the opt-in app.
// A managed machine has the admin-owned admin_settings.json (Google's MDM docs, 2026-12-28): its existence is checked, never its contents.
export const ANTIGRAVITY_DOWNLOAD = 'https://antigravity.google/download';
export const IDE_RETIRED = 'The Antigravity IDE is no longer offered by lean-agents (#898): --antigravity-app installs the Antigravity App instead.';
export function antigravityAdminFile(platform, env = process.env) {
  if (platform === 'darwin') return '/Library/Application Support/Antigravity/admin_settings.json';
  if (platform === 'win32') return path.win32.join(env.ProgramData ?? env.PROGRAMDATA ?? 'C:\\ProgramData', 'Antigravity', 'admin_settings.json');
  return '/etc/antigravity/admin_settings.json';
}
// The App's install folder on Windows (%LOCALAPPDATA%\Programs\antigravity, third-party source: VERIFY) and the IDE's.
const localPrograms = (home, env, name) => path.win32.join(env.LOCALAPPDATA ?? path.win32.join(home, 'AppData', 'Local'), 'Programs', name);
export function antigravityAppPaths(home, platform, env = process.env) {
  return platform === 'darwin' ? ['/Applications/Antigravity.app', path.join(home, 'Applications', 'Antigravity.app')]
    : platform === 'win32' ? [localPrograms(home, env, 'antigravity')] : [];
}
export function antigravityIdePaths(home, platform, env = process.env) {
  return platform === 'darwin' ? ['/Applications/Antigravity IDE.app', path.join(home, 'Applications', 'Antigravity IDE.app')]
    : platform === 'win32' ? [localPrograms(home, env, 'Antigravity IDE')] : [];
}

const APP_WINGET = ['--id', 'Google.Antigravity', '-e'];
// The install step for the App, without any check (what --no-exec prints); null where lean has no package manager route.
export function antigravityAppStep(pm, platform) {
  if (platform === 'darwin' && pm === 'brew') return { desc: 'install the Antigravity App', run: [['brew', 'install', '--cask', 'antigravity']], undo: [['brew', 'uninstall', '--cask', 'antigravity']] };
  if (platform === 'win32' && pm === 'winget') return { desc: 'install the Antigravity App', run: [['winget', 'install', ...APP_WINGET, '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements']], undo: [['winget', 'uninstall', ...APP_WINGET]] };
  return null;
}

// `app` is the opt-in Antigravity App (#898). agy is planned as before.
export function antigravityPrereqs(pm, platform, home, app = false, q = quiet, ex = exists, env = process.env) {
  const out = [];
  if (!findAgy(home, platform, env, ex)) {
    out.push(platform === 'darwin' && pm === 'brew'
      ? { desc: `install agy (${BREW_AGY_LIMIT})`, run: [['brew', 'install', '--cask', 'antigravity-cli']] }
      : { desc: `agy is missing: install it from https://antigravity.google/docs/getting-started`, run: [], manual: true });
  }
  if (!app) return out;
  if (ex(antigravityAdminFile(platform, env))) {
    out.push({ desc: 'Antigravity App: managed by your organization (admin_settings.json found), so lean-agents does not install it. Get it from your company portal.', note: true });
    return out;
  }
  const winApp = pm === 'winget' && platform === 'win32';
  const folder = ex(antigravityAppPaths(home, platform, env));
  const listed = winApp && !folder ? wingetAnswer(q(['winget', 'list', ...APP_WINGET])) : null;
  if (listed === 'unknown') { out.push({ desc: `could not check for the Antigravity App (winget list gave no answer): install it from ${ANTIGRAVITY_DOWNLOAD}`, note: true }); return out; }
  const installed = folder || listed === 'present' || (platform === 'darwin' && pm === 'brew' && q(['brew', 'list', '--cask', 'antigravity']).ok);
  if (installed) { out.push({ desc: 'Antigravity App: already installed, so lean-agents leaves it as it is.', note: true }); return out; }
  out.push(antigravityAppStep(pm, platform) ?? { desc: `The Antigravity App is optional: download it from ${ANTIGRAVITY_DOWNLOAD}`, note: true });
  return out;
}

// #898: the IDE install lean recorded before 2.9.0 (state.json commands), and the uninstall that matches it. An IDE the user
// installed has no such record, so it is never offered.
export function leanIdeInstall(state) {
  const c = (state?.commands ?? []).find((x) => x.ok && (x.run ?? []).some((argv) => argv.includes('antigravity-ide') || argv.includes('Google.AntigravityIDE')));
  if (!c) return null;
  const brew = c.run.some((argv) => argv[0] === 'brew');
  return { record: c, uninstall: brew ? ['brew', 'uninstall', '--cask', 'antigravity-ide'] : ['winget', 'uninstall', '--id', 'Google.AntigravityIDE', '-e'] };
}

// The Cursor IDE app, only when the app is missing. Unpinned like the Antigravity app: the package manager's current version (#375).
// A winget list with no clear answer returns a note and no install, so no undo can remove the user's own app; brew checks its own
// cask list too (a custom --appdir). Linux: manual download only.
export function cursorAppPrereqs(pm, platform, home, q = quiet, ex = exists) {
  const winApp = pm === 'winget' && platform === 'win32';
  const listed = winApp ? wingetAnswer(q(['winget', 'list', '--id', 'Anysphere.Cursor', '-e'])) : null;
  if (listed === 'unknown') return [{ desc: 'could not check for the Cursor app (winget list gave no answer): install it from https://cursor.com/download', note: true }];
  const installed = platform === 'darwin'
    ? ex(['/Applications/Cursor.app', path.join(home, 'Applications', 'Cursor.app')]) || (pm === 'brew' && q(['brew', 'list', '--cask', 'cursor']).ok)
    : listed === 'present';
  if (installed) return [];
  if (platform === 'darwin' && pm === 'brew') return [{ desc: 'install the Cursor app', run: [['brew', 'install', '--cask', 'cursor']], undo: [['brew', 'uninstall', '--cask', 'cursor']] }];
  if (winApp) return [{ desc: 'install the Cursor app', run: [['winget', 'install', '--id', 'Anysphere.Cursor', '-e', '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements']], undo: [['winget', 'uninstall', '--id', 'Anysphere.Cursor', '-e']] }];
  return [{ desc: 'Cursor app: no brew or winget here, download it from https://cursor.com/download', note: true }];
}

// Bun for Context Mode (JS/TS in ctx_execute). One route per OS; the undo is recorded only when this install ran.
// Linux and Windows: the pinned release zip is downloaded to a file, checked against the pinned SHA256 and only then extracted,
// so no upstream installer script runs. Linux: no shell profile edit (the engine finds ~/.bun/bin itself). Windows: ~\.bun\bin goes on the user PATH.
const VERIFY = fileURLToPath(new URL('./verify-sha256.mjs', import.meta.url));
const psQ = (s) => s.replace(/['‘’‚‛]/g, (c) => c + c); // PowerShell single-quote escape for O'Neil and typographic quotes
const psRun = (script) => ['powershell', '-NoProfile', '-NonInteractive', '-Command', script];
const psAddPath = (bin) => `$p = [string][Environment]::GetEnvironmentVariable('Path', 'User'); if (($p -split ';').TrimEnd('\\') -notcontains '${psQ(bin)}'.TrimEnd('\\')) { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';${psQ(bin)}'), 'User') }`;
const psRemovePath = (bin) => `$p = [string][Environment]::GetEnvironmentVariable('Path', 'User'); [Environment]::SetEnvironmentVariable('Path', (($p -split ';' | Where-Object { $_ -and $_.TrimEnd('\\') -ne '${psQ(bin)}'.TrimEnd('\\') }) -join ';'), 'User')`;

const psOnUserPath = (bin) => psRun(`if (([string][Environment]::GetEnvironmentVariable('Path', 'User') -split ';').TrimEnd('\\') -contains '${psQ(bin)}'.TrimEnd('\\')) { exit 0 } else { exit 1 }`);
export function bunPathCommand(home) {
  const bin = path.join(home, '.bun', 'bin');
  return {
    // tool bun-path, not bun: a moved Bun pin must not undo and re-record this PATH entry.
    tool: 'bun-path', desc: 'put ~\\.bun\\bin on your user PATH (open a new terminal)', optional: true,
    run: [psRun(psAddPath(bin))],
    undo: [psRun(psRemovePath(bin))],
    // Already in the saved user PATH (only this shell is stale): skip, so --uninstall never removes an entry the user made.
    skipIfOutput: { cmd: psOnUserPath(bin) },
  };
}

// Did an earlier run record a PATH removal for this bin (state.json sits in `dir`)? Then lean-agents added the entry (#702).
function leanPathEdit(dir, bin) {
  try {
    const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    return (st.commands ?? []).some((c) => c.tool === 'bun' && c.undo?.some((argv) => argv.at(-1) === psRemovePath(bin)));
  } catch { return false; }
}

// `userPath`: is the entry already in the user PATH at plan time? Then lean-agents did not add it and its undo leaves it (#15).
export function bunInstall(home, dir, platform, pm, arch = process.arch, { userPath = (bin) => quiet(psOnUserPath(bin)).ok } = {}) {
  const bunDir = path.join(home, '.bun');
  if (platform === 'darwin') {
    return pm === 'brew' ? { tool: 'bun', desc: 'install bun', run: [['brew', 'install', 'oven-sh/bun/bun']], undo: [['brew', 'uninstall', 'bun']], optional: true } : null;
  }
  if (platform !== 'win32') return null;
  const { version, sha256 } = bunPin();
  const name = `bun-windows-${arch === 'arm64' ? 'aarch64' : 'x64'}`;
  if (!sha256[name.slice(4)]) return null;
  const zip = path.join(dir, `${name}-${version}.zip`);
  const download = ['curl.exe', '-fsSL', '-o', zip, ...CURL_RETRY, `https://github.com/oven-sh/bun/releases/download/bun-v${version}/${name}.zip`];
  const verify = [process.execPath, VERIFY, zip, sha256[name.slice(4)]];
  // Restore the origin/main guard verbatim; only the home lookup changes: the `home` argument, not os.homedir() (#759).
  const rm = [process.execPath, '-e', `const fs = require("fs"), p = require("path"), d = p.join(${JSON.stringify(path.resolve(home))}, ".bun"), b = p.join(d, "bin"); if (p.resolve(process.argv[1]) !== d) { console.error("refusing to remove under " + process.argv[1] + ": not the Bun dir lean-agents installed"); process.exit(1); } try { fs.unlinkSync(p.join(b, "bun.exe")); } catch {} for (const x of [b, d]) try { fs.rmdirSync(x); } catch {}`, bunDir];
  const bin = path.join(bunDir, 'bin');
  const onPath = userPath(bin) && !leanPathEdit(dir, bin);
  const tmp = path.join(dir, `${name}-${version}`);
  const ps = `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; if (Test-Path -LiteralPath '${psQ(tmp)}') { Remove-Item -Recurse -Force -LiteralPath '${psQ(tmp)}' }; [System.IO.Compression.ZipFile]::ExtractToDirectory('${psQ(zip)}', '${psQ(tmp)}'); New-Item -ItemType Directory -Force '${psQ(bin)}' | Out-Null; Move-Item -Force '${psQ(path.join(tmp, name, 'bun.exe'))}' '${psQ(path.join(bin, 'bun.exe'))}'; Remove-Item -Recurse -Force '${psQ(tmp)}'; ${psAddPath(bin)}`;
  return {
    tool: 'bun', desc: `install bun ${version}`, optional: true,
    run: [download, verify, psRun(ps)],
    undo: onPath ? [rm] : [rm, psRun(psRemovePath(bin))],
  };
}

export const bunPresent = (home) => Boolean(which('bun')) || fs.existsSync(path.join(home, '.bun', 'bin', isWin ? 'bun.exe' : 'bun'));

// Node < 24.20 on Windows can abort on exit after the skills CLI finished (nodejs/node#56645); its "Done!" is the proof.
export const exitCrashAfterDone = (argv, status, out) => status !== 0 && argv.some((a) => /^skills@/.test(a)) && /Done!/.test(out) && /UV_HANDLE_CLOSING/.test(out);
// A `skills remove` for a skill that is already gone exits non-zero with this marker: the removal is done (#13).
const skillsGone = (argv, out) => argv.includes('remove') && argv.some((a) => /^skills@/.test(a)) && out.includes('SKILLS_NO_MATCHING_SKILLS');

// Quiet mode: the child writes straight to the log file (no buffer limit); the last lines of this command are read back for a failure report.
// `keep` reads the whole output back instead (Orca's plan is one large pretty-printed object: the last 20 lines are not enough).
// Returns null when the log cannot be opened, so the caller falls back to the terminal.
function runLogged(argv, env, logFile, tail, keep = false) {
  let fd;
  try { fd = fs.openSync(logFile, 'a+', 0o600); } catch { return null; }
  try {
    const start = fs.fstatSync(fd).size;
    fs.writeSync(fd, `$ ${argv.join(' ')}\n`);
    const r = spawnFor(argv, { stdio: ['ignore', fd, fd], env: { ...allowedEnv(), ...env } });
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(keep ? size - start : Math.min(size - start, 65536));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    const out = buf.toString('utf8');
    let ok = r.status === 0 || skillsGone(argv, out);
    if (exitCrashAfterDone(argv, r.status, out)) { fs.writeSync(fd, '(the skills CLI finished, then Node crashed on exit: nodejs/node#56645, fixed in Node 24.20; counted as done)\n'); ok = true; }
    fs.writeSync(fd, `${r.error ? `${r.error.message}\n` : ''}[exit ${r.status ?? r.signal ?? -1}]\n`);
    // `keep`: one machine-readable object is printed at the END of the output (Orca's --json plan follows any progress lines).
    tail?.push(...out.split(/\r?\n/).filter(Boolean).slice(keep ? undefined : -20));
    return { ok, status: r.status ?? -1 };
  } finally { fs.closeSync(fd); }
}

// `codes` collects the exit status; `json` sends the child's stdout to stderr so stdout stays one JSON object.
// `logFile` (quiet mode): stdout and stderr go to that file, never to the terminal; `tail` collects the last lines of this command for a failure report.
// `keep`: `tail` holds the whole output instead (a step whose child prints one machine-readable object).
// stdin is closed so a child that asks a question takes its default instead of waiting for an answer nobody can see (rtk init: N, #489).
export function run(argv, { dryRun, log, env, json, codes, logFile, tail, capture, keep = false }) {
  if (logFile && !dryRun) {
    const q = runLogged(argv, env, logFile, tail, keep);
    if (q) { codes?.push(q.status); return q.ok; }
  }
  log(`  $ ${argv.join(' ')}`);
  if (dryRun) return true;
  const isSkills = argv.some((a) => /^skills@/.test(a));
  // `capture` gets the caller both streams as text, so it pipes them instead of inheriting either.
  const piped = json || Boolean(capture) || isSkills || Boolean(keep);
  const r = piped
    ? spawnFor(argv, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...allowedEnv(), ...env } })
    : spawnFor(argv, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...allowedEnv(), ...env } });
  if (capture) {
    capture(r.stdout, r.stderr);
  } else if (piped) {
    // Piped to keep stdout clean in --json mode, so the child's own output has to be replayed (stdout to stderr there).
    (json ? process.stderr : process.stdout).write(r.stdout ?? '');
    process.stderr.write(r.stderr ?? '');
    // `keep`: the whole stdout for `tail` (a stderr line inside it would break the object); otherwise both streams' last lines.
    const out = (keep ? r.stdout ?? '' : `${r.stdout ?? ''}\n${r.stderr ?? ''}`).split(/\r?\n/).filter(Boolean);
    tail?.push(...(keep ? out : out.slice(-20)));
  }
  codes?.push(r.status ?? -1);
  if (exitCrashAfterDone(argv, r.status, `${r.stdout ?? ''}${r.stderr ?? ''}`)) {
    log('  (the skills CLI finished, then Node crashed on exit: nodejs/node#56645, fixed in Node 24.20; counted as done)');
    return true;
  }
  if (skillsGone(argv, `${r.stdout ?? ''}${r.stderr ?? ''}`)) {
    log('  (already removed: the skills CLI found no matching skill)');
    return true;
  }
  return r.status === 0;
}

export function quiet(argv, timeout = 30000, env = {}) {
  const r = spawnFor(argv, { encoding: 'utf8', timeout, env: { ...allowedEnv(), ...env } });
  // `failed`: the command did not finish (timeout, signal, not runnable), so a non-zero status says nothing about its answer.
  return { ok: r.status === 0, failed: Boolean(r.error || r.signal), status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

export const exists = (p) => Array.isArray(p) ? p.some(x => fs.existsSync(x)) : fs.existsSync(p);

