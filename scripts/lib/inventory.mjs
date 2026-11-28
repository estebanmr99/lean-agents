// Read-only inventory of what is already on the machine: which Node runs each registered MCP command, which
// pinned npm packages sit in which nvm Node, and which skill folders are read twice. Never writes; `home`, `env`,
// `platform` and `fsx` are passed in so tests never read the real machine (#104 points 4-5, #132).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PINS } from './pins.mjs';
import { configHome, envDir, spawnArgs, whereAll } from './system.mjs';
import { configPath } from './adapters/opencode-v2.mjs';
import { vscodeUserDir } from './adapters/vscode-copilot.mjs';
import { mcpServers } from './migrate.mjs';
import { installedNodes, satisfies, compare, meetsEngines } from './node-runtime.mjs';

const j = path.join;

// Files that hold MCP servers per client, as { client, file, keyPath }. Same `~` paths on every OS (proven for Windows by #78).
// shortcut: MCP files only; hooks, plugins and OpenCode data come with --adopt. OpenCode 1.x keeps servers under `mcp`, 2.x under `mcp.servers`.
export function clients(home) {
  const oc = configPath(j(configHome(home), 'opencode'));
  const code = vscodeUserDir(home);
  const insiders = vscodeUserDir(home, 'Code - Insiders');
  return [
    { client: 'claude', file: j(home, '.claude.json'), keyPath: ['mcpServers'] },
    { client: 'cursor', file: j(home, '.cursor', 'mcp.json'), keyPath: ['mcpServers'] },
    { client: 'vscode', file: j(code, 'mcp.json'), keyPath: ['servers'] },
    { client: 'vscode-insiders', file: j(insiders, 'mcp.json'), keyPath: ['servers'] }, // Linux and macOS proven by spike-vscode-insiders; Windows VERIFY
    { client: 'opencode', file: oc, keyPath: ['mcp'] },
    { client: 'opencode', file: oc, keyPath: ['mcp', 'servers'] },
    { client: 'copilot-cli', file: j(envDir(home, 'COPILOT_HOME', j(home, '.copilot')), 'mcp-config.json'), keyPath: ['mcpServers'] },
  ];
}

const VERSION_DIR = /[\\/]v(\d+\.\d+\.\d+)(?=[\\/])/;

// How one registered command picks its Node.
// style: absolute (full path to node) · symlink (an nvm "current" link that moves with `nvm use`) · path (bare `node`, first on PATH)
// · npx-path (bare `npx`, which runs the first `node` on PATH) · npx-absolute (full path to npx) · bun · other.
// node: the binary that will run, or null. nodeVersion: from the vX.Y.Z folder in its path (or its real path), else null.
export function launchOf(argv, { env = process.env, platform = process.platform, fsx = fs } = {}) {
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const cmd = argv[0] ?? '';
  const base = P.basename(cmd).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  const exists = (p) => { try { return fsx.existsSync(p); } catch { return false; } };
  const real = (p) => { try { return fsx.realpathSync(p); } catch { return p; } };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  const onPath = () => (env[key] ?? '').split(win ? ';' : ':').filter(Boolean).map((d) => P.join(d, win ? 'node.exe' : 'node')).find(exists) ?? null;
  const links = win ? [env.NVM_SYMLINK ?? 'C:\\nodejs'] : env.NVM_DIR ? [P.join(env.NVM_DIR, 'current'), P.join(env.NVM_DIR, 'alias')] : [];
  // Only nvm's own links move with `nvm use`; any other link (Homebrew's /opt/homebrew/bin/node) is a fixed path whose real path gives the version.
  const isLink = (p) => links.some((l) => (win ? p.toLowerCase().startsWith(l.toLowerCase()) : p.startsWith(l)));
  const versionOf = (p) => (VERSION_DIR.exec(p) ?? VERSION_DIR.exec(real(p)))?.[1] ?? null;
  const out = (style, node) => ({ style, node, nodeVersion: node ? versionOf(node) : null });

  if (!cmd) return out('url', null);
  if (base === 'node') return P.isAbsolute(cmd) ? out(isLink(cmd) ? 'symlink' : 'absolute', cmd) : out('path', onPath());
  if (base === 'npx') {
    if (!P.isAbsolute(cmd)) return out('npx-path', onPath());
    // npx.cmd (Windows) runs the node.exe beside it; the POSIX npx script runs the first `node` on PATH.
    const beside = win ? P.join(P.dirname(cmd), 'node.exe') : null;
    const node = beside && exists(beside) ? beside : onPath();
    return out(win && node === beside && isLink(beside) ? 'symlink' : 'npx-absolute', node);
  }
  if (base === 'bun' || base === 'bunx') return out('bun', null);
  return out('other', null);
}

// The npm pin an MCP command runs (key in core/pins.json), or null for a server of the user's own.
// Only pins with an `engines.node` range matter here; matching is by package name as a whole word.
export function pinOf(argv) {
  for (const [key, p] of Object.entries(PINS)) {
    if (p.kind !== 'npm' || !p.node || p.ciOnly || key === 'skills-cli') continue;
    const re = new RegExp(`(^|[\\\\/])${p.source.replace(/[/.]/g, '\\$&')}([@\\\\/]|$)`);
    if (argv.some((a) => re.test(a))) return key;
  }
  return null;
}

const FRAGILE = new Set(['symlink', 'path', 'npx-path', 'npx-absolute']);

// Verdict for one launch against its pin's Node range: 'ok' | 'wrong-node' | 'unknown' (version not readable without running it).
export function classify(launch, pinKey) {
  const range = PINS[pinKey]?.node;
  const status = !launch.nodeVersion ? 'unknown' : satisfies(launch.nodeVersion, range) ? 'ok' : 'wrong-node';
  return { status, range, fragile: FRAGILE.has(launch.style) };
}

// Every registered MCP command that runs a pinned npm tool: { client, name, file, pin, launch, hasAgent, ...classify }. Args and env are never returned.
export function mcpLaunches(home, opts = {}) {
  const seen = new Set();
  const out = [];
  for (const { client, file, keyPath } of clients(home)) {
    for (const s of mcpServers(file, keyPath)) {
      const pin = s.command.length ? pinOf(s.command) : null;
      const id = `${file}\0${s.name}`;
      if (!pin || seen.has(id)) continue;
      seen.add(id);
      const launch = launchOf(s.command, opts);
      out.push({ client, name: s.name, file, pin, launch, hasAgent: s.command.includes('--agent'), ...classify(launch, pin) });
    }
  }
  return out;
}

// Every pinned npm package installed under each nvm Node: { pin, name, version, node, prefix }.
export function npmCopies(nvm) {
  const out = [];
  for (const n of installedNodes(nvm)) {
    for (const [pin, p] of Object.entries(PINS)) {
      if (p.kind !== 'npm' || p.ciOnly) continue;
      try {
        const v = JSON.parse(fs.readFileSync(j(n.modules, ...p.source.split('/'), 'package.json'), 'utf8')).version;
        out.push({ pin, name: p.source, version: v, node: n.version, prefix: n.dir });
      } catch { /* not installed under this Node */ }
    }
  }
  return out;
}

// The Node a new shell gets: nvm's `alias/default` (a full version or a major), else the `current` link. nvm-windows has no
// alias/default: its NVM_SYMLINK (default C:\nodejs) points at the last `nvm use`. VERIFY on a Windows runner (#465).
export function activeNodeVersion(nvm, { env = process.env, fsx = fs } = {}) {
  if (!nvm) return null;
  const nodes = installedNodes(nvm);
  if (!nodes.length) return null;
  const pick = (want) => {
    const w = String(want).trim().replace(/^v/, '');
    if (!/^\d/.test(w)) return null; // `node`, `lts/*`, `stable`: no concrete version
    const exact = nodes.find((n) => n.version === w);
    if (exact) return exact.version;
    const major = /^(\d+)$/.exec(w);
    return major ? nodes.filter((n) => n.version.split('.')[0] === major[1]).at(-1)?.version ?? null : null;
  };
  try {
    const fromAlias = nvm.win ? null : pick(fsx.readFileSync(j(nvm.dir, 'alias', 'default'), 'utf8'));
    if (fromAlias) return fromAlias;
  } catch { /* no default alias */ }
  const link = nvm.win ? env.NVM_SYMLINK ?? 'C:\\nodejs' : j(nvm.dir, 'current');
  try {
    const real = fsx.realpathSync(link);
    return nodes.find((n) => path.resolve(n.dir) === path.resolve(real))?.version ?? null;
  } catch { return null; }
}

// npm and corepack ship inside a Node install; they are not globals the user installed.
const BUNDLED = new Set(['npm', 'corepack']);
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
export const isNpmName = (name) => NPM_NAME.test(name);

// Every global npm package under every nvm Node (#465): { name, version, node, dir, engines, active, status }. Read-only.
// status: `not-active` (only under a Node that is not the default one), `version-differs` (the same name elsewhere at another
// version), `engines-unmet` (the Node it sits under fails its own `engines.node`). `cleanup` names the uninstall command; the
// caller prints it and never runs it.
export function npmGlobals(nvm, { env = process.env, fsx = fs } = {}) {
  const nodes = nvm ? installedNodes(nvm) : [];
  const active = activeNodeVersion(nvm, { env, fsx });
  const packages = [];
  for (const n of nodes) {
    const read = (dir, folder) => {
      let pkg = null;
      try { pkg = JSON.parse(fsx.readFileSync(j(dir, 'package.json'), 'utf8')); } catch { /* a failed install */ }
      packages.push({ name: pkg?.name || folder, folder, version: pkg?.version ?? null, node: n.version, dir: n.dir, engines: pkg?.engines?.node ?? null });
    };
    let list;
    try { list = fsx.readdirSync(n.modules, { withFileTypes: true }); } catch { continue; }
    for (const e of list) {
      if (!e.isDirectory() || e.name.startsWith('.') || BUNDLED.has(e.name)) continue;
      if (!e.name.startsWith('@')) { read(j(n.modules, e.name), e.name); continue; }
      let scoped;
      try { scoped = fsx.readdirSync(j(n.modules, e.name), { withFileTypes: true }); } catch { continue; }
      for (const s of scoped) if (s.isDirectory()) read(j(n.modules, e.name, s.name), `${e.name}/${s.name}`);
    }
  }
  const byName = new Map();
  for (const p of packages) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  for (const p of packages) p.active = p.node === active;
  for (const p of packages) {
    const copies = byName.get(p.name);
    p.status = [];
    if (active && !p.active && !copies.some((c) => c.active)) p.status.push('not-active');
    if (new Set(copies.map((c) => c.version)).size > 1) p.status.push('version-differs');
    if (p.engines && meetsEngines(p.node, p.engines) === false) p.status.push('engines-unmet');
  }
  packages.sort((a, b) => compare(a.node, b.node) || (a.name < b.name ? -1 : 1));
  return {
    active,
    nodes: nodes.map((n) => ({ version: n.version, dir: n.dir, active: n.version === active })),
    packages,
    cleanup: packages.filter((p) => p.status.includes('not-active') && isNpmName(p.name)).map((p) => ({ name: p.name, folder: p.folder, node: p.node, dir: p.dir })),
  };
}

// Skill folders an agent reads, in no particular order. Sources and dates: docs/compatibility.md "Skill folders".
export function skillDirs(agent, home) {
  const claude = j(home, '.claude', 'skills');
  const shared = j(home, '.agents', 'skills');
  if (agent === 'claude') return [claude];
  if (agent === 'cursor') return [j(home, '.cursor', 'skills'), shared];
  if (agent === 'copilot') return [j(envDir(home, 'COPILOT_HOME', j(home, '.copilot')), 'skills'), shared];
  if (agent.startsWith('opencode')) return [j(configHome(home), 'opencode', 'skills'), shared, claude];
  return [];
}

const SAFE_NAME = /^[A-Za-z0-9][\w.-]*$/;

// One hash over the paths and bytes of every file under a skill folder.
// A file or folder that cannot be read gives the marker 'unreadable' instead of an error, so --doctor never crashes on it.
const UNREADABLE = 'unreadable';
export function treeSha(dir, fsx) {
  const h = createHash('sha256');
  const walk = (d, rel) => {
    for (const e of fsx.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = j(d, e.name);
      if (e.isDirectory()) walk(p, `${rel}${e.name}/`);
      else if (e.isFile()) h.update(`${rel}${e.name}\0`).update(fsx.readFileSync(p)).update('\0');
    }
  };
  try { walk(dir, ''); } catch { return UNREADABLE; }
  return h.digest('hex');
}

// Skills (a folder with SKILL.md) found in two or more of `dirs`. Two paths that are one folder (a link) are not a duplicate,
// unless `links` is set: --adopt counts them, because a client scanning both paths still meets the skill twice (#176).
export function duplicateSkills(dirs, fsx = fs, { links = false } = {}) {
  const found = new Map();
  for (const d of dirs) {
    let names;
    try { names = fsx.readdirSync(d); } catch { continue; }
    for (const name of names.filter((n) => SAFE_NAME.test(n) && fsx.existsSync(j(d, n, 'SKILL.md')))) {
      let real;
      try { real = fsx.realpathSync(j(d, name)); } catch { real = j(d, name); }
      const list = found.get(name) ?? [];
      if (links || !list.some((x) => x.real === real)) list.push({ dir: d, real });
      found.set(name, list);
    }
  }
  return [...found].filter(([, l]) => l.length > 1).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, l]) => {
    const shas = l.map((x) => treeSha(j(x.dir, name), fsx));
    const unreadable = shas.includes(UNREADABLE);
    // The load order is not documented and OpenCode 1.19's log shows the "existing" copy changing per skill (#78), so no winner is claimed.
    return { name, dirs: l.map((x) => x.dir), shas, unreadable, linked: new Set(l.map((x) => x.real)).size < l.length, differs: unreadable || new Set(shas).size > 1, winner: 'unknown (load order)' };
  });
}

// Start one MCP command as written and wait for its `initialize` reply: { ok, name, error }. `expect`: the serverInfo.name wanted.
// Spawned without a shell and with `env` as given, so the caller decides which Node leads PATH (#104, #106).
// The spawnArgs result for an MCP command, with the lookup seam exposed for tests (#640).
export const probeSpawn = (cmd, args, env, platform = process.platform, resolve = (b) => whereAll(b, env)) => spawnArgs(cmd, args, platform, resolve);

export function probeInitialize(argv, { env = process.env, expect, timeoutMs = 120000, stderr = 'inherit', platform = process.platform, resolve = (b) => whereAll(b, env) } = {}) {
  return new Promise((resolvePromise) => {
    const [cmd, ...args] = argv;
    let done = false;
    let buf = '';
    const opts = { stdio: ['pipe', 'pipe', stderr], env, windowsHide: true };
    const s = platform === 'win32' ? probeSpawn(cmd, args, env, platform, resolve) : null;
    // A bare name with no PATH match would run a same-named file in the child's cwd on Windows (#640): report ENOENT like the error event.
    if (s?.missing) { resolvePromise({ ok: false, name: null, error: `spawn ${cmd} ENOENT` }); return; }
    const child = s ? spawn(s.file, s.args, { ...opts, ...s.opts }) : spawn(cmd, args, opts);
    const end = (r) => { if (done) return; done = true; clearTimeout(timer); child.removeAllListeners('exit'); child.kill(); resolvePromise(r); };
    const timer = setTimeout(() => end({ ok: false, name: null, error: `no initialize reply in ${timeoutMs / 1000}s` }), timeoutMs);
    child.on('error', (e) => end({ ok: false, name: null, error: e.message }));
    child.on('exit', (code) => end({ ok: false, name: null, error: `exited (${code}) before replying to initialize` }));
    child.stdout.on('data', (d) => {
      buf += d;
      for (const line of buf.split('\n')) {
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.id !== 1) continue;
        const name = msg.result?.serverInfo?.name ?? null;
        end({ ok: expect ? name === expect : Boolean(msg.result), name, error: null });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'lean-agents-ci', version: '0' } } })}\n`);
  });
}

// Runs one real Context Mode tool call over stdio, not just `initialize` (#562). The VS Code server asks for a
// workspace through roots/list, so this answers it with `cwd`; `expect` must appear in the tool's text output.
export function probeToolCall(argv, { env = process.env, cwd = process.cwd(), expect = 'ctx-ok', timeoutMs = 120000, stderr = 'inherit', platform = process.platform, resolve = (b) => whereAll(b, env), spawnFn = spawn } = {}) {
  return new Promise((resolvePromise) => {
    const [cmd, ...args] = argv;
    let done = false;
    let buf = '';
    let called = false;
    const opts = { stdio: ['pipe', 'pipe', stderr], env, cwd, windowsHide: true };
    const s = platform === 'win32' ? probeSpawn(cmd, args, env, platform, resolve) : null;
    // Same PATH-only rule as probeInitialize (#640): never let libuv search the child's cwd.
    if (s?.missing) { resolvePromise({ ok: false, error: `spawn ${cmd} ENOENT` }); return; }
    const child = s ? spawnFn(s.file, s.args, { ...opts, ...s.opts }) : spawnFn(cmd, args, opts);
    const send = (msg) => { try { child.stdin.write(`${JSON.stringify(msg)}\n`); } catch { /* the exit handler reports it */ } };
    const end = (r) => { if (done) return; done = true; clearTimeout(timer); child.removeAllListeners('exit'); child.kill(); resolvePromise(r); };
    const timer = setTimeout(() => end({ ok: false, error: `no tool reply in ${timeoutMs / 1000}s` }), timeoutMs);
    child.on('error', (e) => end({ ok: false, error: e.message }));
    child.on('exit', (code) => end({ ok: false, error: `exited (${code}) before replying to the tool call` }));
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.method === 'roots/list' && msg.id != null) {
          send({ jsonrpc: '2.0', id: msg.id, result: { roots: [{ uri: pathToFileURL(cwd).href, name: 'lean-agents-ci' }] } });
          continue;
        }
        if (msg?.id === 1 && !called) {
          called = true;
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ctx_execute', arguments: { language: 'javascript', code: `console.log(${JSON.stringify(expect)})` } } });
          continue;
        }
        if (msg?.id === 2) {
          const text = (msg.result?.content ?? []).map((c) => c.text ?? '').join('\n');
          end({ ok: !msg.result?.isError && text.includes(expect), text, error: msg.error?.message ?? (msg.result?.isError ? text : null) });
        }
      }
    });
    child.stdin.on('error', () => {});
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: { roots: { listChanged: false } }, clientInfo: { name: 'lean-agents-ci', version: '0' } } });
  });
}
