// Read-only inventory of registered MCP launches and duplicate skill folders for --doctor and Claude MCP fallback.
// Never writes; `home`, `env`, `platform` and `fsx` are passed in so tests never read the real machine.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { PINS } from './pins.mjs';
import { CTX_AGENT_IDS } from './context-mode.mjs';
import { configHome, envDir } from './system.mjs';
import { configPath } from './adapters/opencode-v2.mjs';
import { vscodeUserDir } from './adapters/vscode-copilot.mjs';
import { satisfies } from './node-runtime.mjs';

const j = path.join;

// Names of env and header keys only; values never leave this function.
export function mcpServers(file, keyPath, fsx = fs) {
  let raw = null;
  try { raw = fsx.readFileSync(file, 'utf8'); } catch { return []; }
  const root = raw && parse(raw, [], { allowTrailingComma: true });
  let node = root;
  for (const k of keyPath) node = node && typeof node === 'object' ? node[k] : undefined;
  const out = [];
  for (const [name, s] of Object.entries(node && typeof node === 'object' ? node : {})) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
    const command = Array.isArray(s.command) ? s.command.map(String) : s.command ? [String(s.command), ...(Array.isArray(s.args) ? s.args.map(String) : [])] : [];
    out.push({
      name, source: file, command, url: typeof s.url === 'string' ? s.url : undefined, transport: s.type === 'sse' ? 'sse' : 'http',
      envNames: Object.keys(s.env ?? s.environment ?? {}), headerNames: Object.keys(s.headers ?? {}),
    });
  }
  return out;
}

export function clients(home) {
  const oc = configPath(j(configHome(home), 'opencode'));
  const code = vscodeUserDir(home);
  const insiders = vscodeUserDir(home, 'Code - Insiders');
  const copilot = envDir(home, 'COPILOT_HOME', j(home, '.copilot'));
  // #782: --doctor runs from the home, so a project file is read as .mcp.json in the current folder (only when it holds lean servers).
  const project = j(process.cwd(), '.mcp.json');
  const harness = [{ client: 'copilot-harness', file: j(copilot, 'mcp-config.json'), keyPath: ['mcpServers'] }, ...(projectHasLeanServers(project) ? [{ client: 'copilot-harness-project', file: project, keyPath: ['mcpServers'] }] : [])];
  const list = [
    { client: 'claude', file: j(home, '.claude.json'), keyPath: ['mcpServers'] },
    { client: 'cursor', file: j(home, '.cursor', 'mcp.json'), keyPath: ['mcpServers'] },
    { client: 'vscode', file: j(code, 'mcp.json'), keyPath: ['servers'] },
    { client: 'vscode-insiders', file: j(insiders, 'mcp.json'), keyPath: ['servers'] },
    ...harness,
    { client: 'opencode', file: oc, keyPath: ['mcp', 'servers'] },
    { client: 'antigravity', file: j(home, '.gemini', 'config', 'mcp_config.json'), keyPath: ['mcpServers'] },
  ];
  return list;
}

// A .mcp.json is shared with the team, so doctor reads it only when it holds a server lean-agents writes there.
function projectHasLeanServers(file) {
  let json;
  try { json = parse(fs.readFileSync(file, 'utf8'), [], { allowTrailingComma: true }); } catch { return false; }
  return ['serena', 'playwright', 'playwright-extension', 'context-mode'].some((name) => json?.mcpServers?.[name]);
}

const VERSION_DIR = /[\\/]v(\d+\.\d+\.\d+)(?=[\\/])/;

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
  const isLink = (p) => links.some((l) => (win ? p.toLowerCase().startsWith(l.toLowerCase()) : p.startsWith(l)));
  const versionOf = (p) => (VERSION_DIR.exec(p) ?? VERSION_DIR.exec(real(p)))?.[1] ?? null;
  const out = (style, node) => ({ style, node, nodeVersion: node ? versionOf(node) : null });

  if (!cmd) return out('url', null);
  if (base === 'node') return P.isAbsolute(cmd) ? out(isLink(cmd) ? 'symlink' : 'absolute', cmd) : out('path', onPath());
  if (base === 'npx') {
    if (!P.isAbsolute(cmd)) return out('npx-path', onPath());
    const beside = win ? P.join(P.dirname(cmd), 'node.exe') : null;
    const node = beside && exists(beside) ? beside : onPath();
    return out(win && node === beside && isLink(beside) ? 'symlink' : 'npx-absolute', node);
  }
  if (base === 'bun' || base === 'bunx') return out('bun', null);
  return out('other', null);
}

export function pinOf(argv) {
  for (const [key, p] of Object.entries(PINS)) {
    if (p.kind !== 'npm' || !p.node || p.ciOnly || key === 'skills-cli') continue;
    const re = new RegExp(`(^|[\\\\/])${p.source.replace(/[/.]/g, '\\$&')}([@\\\\/]|$)`);
    if (argv.some((a) => re.test(a))) return key;
  }
  return null;
}

// A package argument without its version: `@scope/pkg@1.2` -> `@scope/pkg`, `foo@stable` -> `foo`, `pkg==1.0` -> `pkg`. A
// leading `@foo` token stays whole (`$1` keeps the char before it). A URL or VCS spec (`https://…`, `git+https://…@<sha>`)
// is a different target per ref, so it is kept whole: two refs are two servers, the same URL twice is one.
const pkgKey = (a = '') => (a.includes('://') || a.startsWith('git+') ? a : a.replace(/(.)(@[^@/]*|[=<>~!]=.*)$/, '$1'));
// What an MCP entry starts: its pin, else the npx/bunx/uvx package without a version, else its URL. null: not comparable.
// A package with no pin keeps its arguments in the key: another folder or URL is another server.
function serverKey({ command, url }) {
  if (!command.length) return url ? url.replace(/\/+$/, '') : null;
  const base = (a = '') => a.split(/[\\/]/).pop().replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  const argv = base(command[0]) === 'cmd' && /^\/c$/i.test(command[1]) ? command.slice(2) : command;
  const runner = base(argv[0]);
  const pin = pinOf(argv);
  if (pin) return pin;
  if (['npx', 'bunx', 'uvx'].includes(runner)) {
    const from = argv.findIndex((a) => (runner === 'uvx' ? ['--from'] : ['-p', '--package']).includes(a));
    const valued = runner === 'uvx' ? ['-p', '--python', '--with'] : [];
    const at = from > 0 ? from + 1 : argv.findIndex((a, n) => n > 0 && !a.startsWith('-') && !valued.includes(argv[n - 1]));
    const pkg = at > 0 ? pkgKey(argv[at]) : null;
    return pkg ? JSON.stringify([pkg, ...argv.slice(at + 1)]) : null;
  }
  return null;
}

// One server under two or more names in one client's file. The same server in two clients is normal.
export function duplicateMcp(home) {
  return clients(home).flatMap(({ client, file, keyPath }) => {
    const groups = new Map();
    for (const s of mcpServers(file, keyPath)) {
      const key = serverKey(s);
      if (key) groups.set(key, [...(groups.get(key) ?? []), s.name]);
    }
    return [...groups.values()].filter((names) => names.length > 1).map((names) => ({ client, file, names }));
  });
}

// `claude mcp list` prints one "<name>: <command or url> - <status>" line per server.
export const mcpListed = (out, name) => String(out ?? '').split(/\r?\n/).some((line) => line.startsWith(`${name}: `));

const FRAGILE = new Set(['symlink', 'path', 'npx-path', 'npx-absolute']);

export function classify(launch, pinKey) {
  const range = PINS[pinKey]?.node;
  const status = !launch.nodeVersion ? 'unknown' : satisfies(launch.nodeVersion, range) ? 'ok' : 'wrong-node';
  return { status, range, fragile: FRAGILE.has(launch.style) };
}

export function mcpLaunches(home, { launch = launchOf, ...opts } = {}) {
  const seen = new Set();
  const out = [];
  for (const { client, file, keyPath } of clients(home)) {
    for (const s of mcpServers(file, keyPath)) {
      const pin = s.command.length ? pinOf(s.command) : null;
      const id = `${file}\0${s.name}`;
      if (!pin || seen.has(id)) continue;
      seen.add(id);
      const found = launch(s.command, opts);
      const ai = s.command.indexOf('--agent');
      const hasAgent = ai >= 0 && CTX_AGENT_IDS.includes(s.command[ai + 1]);
      out.push({ client, name: s.name, file, pin, launch: found, hasAgent, ...classify(found, pin) });
    }
  }
  return out;
}

export function skillDirs(agent, home) {
  const claude = j(home, '.claude', 'skills');
  const shared = j(home, '.agents', 'skills');
  if (agent === 'claude') return [claude];
  if (agent === 'cursor') return [j(home, '.cursor', 'skills'), shared, claude, j(home, '.codex', 'skills')];
  if (agent === 'copilot') return [j(envDir(home, 'COPILOT_HOME', j(home, '.copilot')), 'skills'), shared];
  if (agent.startsWith('opencode')) return [j(configHome(home), 'opencode', 'skills'), shared, claude];
  return [];
}

const SAFE_NAME = /^[A-Za-z0-9][\w.-]*$/;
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
    return { name, dirs: l.map((x) => x.dir), shas, unreadable, linked: new Set(l.map((x) => x.real)).size < l.length, differs: unreadable || new Set(shas).size > 1, winner: 'unknown (load order)' };
  });
}

export function probeInitialize(argv, { env = process.env, expect, timeoutMs = 120000, stderr = 'inherit' } = {}) {
  return new Promise((resolve) => {
    const [cmd, ...args] = argv;
    let done = false;
    let buf = '';
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', stderr], env, windowsHide: true });
    const end = (r) => { if (done) return; done = true; clearTimeout(timer); child.removeAllListeners('exit'); child.kill(); resolve(r); };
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

export function probeToolCall(argv, { env = process.env, cwd = process.cwd(), expect = 'ctx-ok', timeoutMs = 120000, stderr = 'inherit' } = {}) {
  return new Promise((resolve) => {
    const [cmd, ...args] = argv;
    let done = false;
    let buf = '';
    let called = false;
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', stderr], env, cwd, windowsHide: true });
    const send = (msg) => { try { child.stdin.write(`${JSON.stringify(msg)}\n`); } catch { /* exit handler reports */ } };
    const end = (r) => { if (done) return; done = true; clearTimeout(timer); child.removeAllListeners('exit'); child.kill(); resolve(r); };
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
