// OpenCode 2.x adapter (macOS and Windows). Uses native 2.x keys (agents, plugins, update, policies, mcp.servers).
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { OWNED_MARK } from '../fsops.mjs';
import { tierFor, modelFor } from '../render.mjs';
import { configHome } from '../system.mjs';
import { gitBashPath } from '../terminals.mjs';
import { npmSpec, skillSource, skillsCli } from '../pins.mjs';
import { updaterMode } from '../network.mjs';
import { contextModeCommand } from '../context-mode.mjs';

const PERMISSIONS = {
  'read-only': ['  edit: deny', '  bash: deny'],
  'git-read': ['  edit: deny', '  bash:', '    "*": deny', '    "git diff*": allow', '    "git log*": allow', '    "git show*": allow', '    "git status*": allow'],
  'read-write': [],
};

export function renderOpenCodeAgent(agent, profile) {
  const tier = tierFor(profile, agent.name, agent.tier);
  const m = modelFor(profile, tier);
  const lines = ['---', `# ${OWNED_MARK} (tier: ${tier})`, `description: ${agent.description}`, 'mode: subagent'];
  if (m?.model) lines.push(`model: ${m.model}`);
  for (const [k, v] of Object.entries(m?.options ?? {})) lines.push(`${k}: ${v}`);
  const perms = [...PERMISSIONS[agent.access]];
  if (agent.name === 'research') perms.push('  webfetch: allow');
  if (perms.length) lines.push('permission:', ...perms);
  lines.push('---', '', agent.body, '');
  return lines.join('\n');
}

export function configPath(dir) {
  for (const f of ['opencode.jsonc', 'opencode.json']) {
    if (fs.existsSync(path.join(dir, f))) return path.join(dir, f);
  }
  return path.join(dir, 'opencode.jsonc');
}

// `client` names the Context Mode agent id; serena and playwright ignore it.
export function localServer(core, name, client) {
  const server = core.mcp[name];
  let command = [...server.command];
  if (name === 'serena') command.splice(command.indexOf('start-mcp-server') + 1, 0, '--context', server.context.default);
  if (name === 'context-mode') command = contextModeCommand(command, client);
  return { type: 'local', command };
}

// TUI config a 2.x client reads: cli.json once it exists; tui.json(c) before that (#558).
export function tuiConfigs(dir, fsx = fs) {
  const cli = path.join(dir, 'cli.json');
  if (fsx.existsSync(cli)) return [{ path: cli, key: 'plugins', cli: true }];
  return ['tui.json', 'tui.jsonc'].map((f) => path.join(dir, f)).filter((p) => fsx.existsSync(p)).map((p) => ({ path: p, key: 'plugin', cli: false }));
}

export const legacyTuiShape = (text) => /\bapi\.(command|slots)\b/.test(text);
export const copilotMeterShape = (text) => /lean-agents#123/.test(text);

function pluginPath(dir, spec, home = process.env.HOME ?? os.homedir()) {
  const raw = String(spec);
  if (raw.startsWith('file:')) { try { return fileURLToPath(raw); } catch { return null; } }
  if (/^([./~\\]|[a-zA-Z]:[\\/])/.test(raw)) return raw.startsWith('~') ? path.join(home, raw.slice(1)) : path.resolve(dir, raw);
  return null;
}

function pluginFile(dir, spec, fsx, home = process.env.HOME ?? os.homedir()) {
  const p = pluginPath(dir, spec, home);
  if (!p) return null;
  try {
    if (fsx.statSync(p).isDirectory()) {
      const entry = ['tui.js', 'index.js', 'index.ts'].map((n) => path.join(p, n)).find((f) => fsx.existsSync(f));
      return entry ? { file: entry, text: fsx.readFileSync(entry, 'utf8') } : null;
    }
    return { file: p, text: fsx.readFileSync(p, 'utf8') };
  } catch { return null; }
}

export function localPluginFiles(dir, { fsx = fs, home } = {}) {
  const out = [];
  const cfgs = [{ path: configPath(dir), keys: ['plugins', 'plugin'] }, ...tuiConfigs(dir, fsx).map((c) => ({ path: c.path, keys: [c.key] }))];
  for (const c of cfgs) {
    let cfg;
    try { cfg = parse(fsx.readFileSync(c.path, 'utf8')); } catch { continue; }
    for (const k of c.keys) for (const e of Array.isArray(cfg?.[k]) ? cfg[k] : []) {
      const hit = pluginFile(dir, Array.isArray(e) ? e[0] : e, fsx, home);
      if (hit) out.push({ config: c.path, key: k, entry: Array.isArray(e) ? e[0] : e, ...hit });
    }
  }
  return out;
}

// Unreferenced dead 1.x plugins sitting on disk in ~/.config/opencode/plugins/: OpenCode 2 auto-discovers
// plugins/<dir>/tui.js and plugins/*.{js,ts}, so leftover 1.x files still load/fail even after cli.json cleanup.
export function autoDiscoveredLegacyPlugins(dir, { fsx = fs, referenced = new Set() } = {}) {
  const pdir = path.join(dir, 'plugins');
  const out = [];
  let entries = [];
  try { entries = fsx.readdirSync(pdir, { withFileTypes: true }); } catch { return out; }
  const norm = (p) => path.resolve(p).toLowerCase();
  const seen = new Set([...referenced].map(norm));
  for (const e of entries) {
    if (e.name === 'lean-copilot-usage' || e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const full = path.join(pdir, e.name);
    if (e.isDirectory()) {
      const tui = path.join(full, 'tui.js');
      if (!fsx.existsSync(tui) || seen.has(norm(tui))) continue;
      let text = '';
      try { text = fsx.readFileSync(tui, 'utf8'); } catch { continue; }
      if (legacyTuiShape(text) || copilotMeterShape(text) || e.name === 'copilot-usage-tui') {
        out.push({ name: e.name, file: tui, kind: e.name === 'copilot-usage-tui' || copilotMeterShape(text) ? 'copilot-meter' : 'legacy-tui' });
      }
    } else if (e.isFile() && e.name === 'orca-status-tui-shim.js' && !seen.has(norm(full))) {
      out.push({ name: e.name, file: full, kind: 'orca-shim' });
    }
  }
  return out;
}

// Existing `instructions` entries that refer to the same file as `rulesPath` with different Windows slashes or casing.
export function instructionDuplicates(cfg, rulesPath, platform = process.platform) {
  if (!Array.isArray(cfg?.instructions) || !rulesPath) return [];
  const norm = (p) => (platform === 'win32' ? String(p).replace(/\\/g, '/').toLowerCase() : String(p));
  const want = norm(rulesPath);
  return cfg.instructions.filter((x) => typeof x === 'string' && x !== rulesPath && norm(x) === want);
}

// Hand-made #123 meters in cli.json or stale tui.json(c): the managed copilot-usage tool replaces those entries (#558, #591).
export function copilotMeterEntries(dir, { fsx = fs, home } = {}) {
  const named = (p) => p && p.split(/[\\/]/).includes('copilot-usage-tui');
  const files = [['cli.json', 'plugins'], ['tui.json', 'plugin'], ['tui.jsonc', 'plugin']]
    .map(([f, key]) => ({ path: path.join(dir, f), key })).filter((c) => fsx.existsSync(c.path));
  return files.flatMap((c) => {
    let cfg;
    try { cfg = parse(fsx.readFileSync(c.path, 'utf8')); } catch { return []; }
    return (Array.isArray(cfg?.[c.key]) ? cfg[c.key] : []).flatMap((e) => {
      const raw = Array.isArray(e) ? e[0] : e;
      const hit = pluginFile(dir, raw, fsx, home);
      const dead = (hit && copilotMeterShape(hit.text)) || (!hit && named(pluginPath(dir, raw, home)));
      return dead ? [{ config: c.path, key: c.key, entry: raw, file: hit?.file ?? pluginPath(dir, raw, home) }] : [];
    });
  });
}

// Leftover 1.x names in an already-2.x `mcp.servers` entry (#556). Rename in place; an existing snake_case key wins.
const STALE_OAUTH = { clientId: 'client_id', clientSecret: 'client_secret', callbackPort: 'callback_port', redirectUri: 'redirect_uri' };
export function staleMcpEdits(cfg) {
  const edits = [];
  const skipped = [];
  for (const [name, s] of Object.entries(cfg?.mcp?.servers ?? {})) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
    const base = ['mcp', 'servers', name];
    if (s.enabled === false) {
      if (s.disabled === undefined) {
        edits.push({ path: [...base, 'disabled'], value: true, mode: 'setIfAbsent' });
        edits.push({ path: [...base, 'enabled'], mode: 'remove' });
      } else skipped.push(`mcp.servers.${name}.enabled (disabled already set)`);
    } else if (s.enabled !== undefined) {
      edits.push({ path: [...base, 'enabled'], mode: 'remove' });
    }
    if (!s.oauth || typeof s.oauth !== 'object' || Array.isArray(s.oauth)) continue;
    for (const [from, to] of Object.entries(STALE_OAUTH)) {
      if (s.oauth[from] === undefined) continue;
      if (s.oauth[to] !== undefined) { skipped.push(`mcp.servers.${name}.oauth.${from} (oauth.${to} already set)`); continue; }
      edits.push({ path: [...base, 'oauth', to], value: s.oauth[from], mode: 'setIfAbsent' });
      edits.push({ path: [...base, 'oauth', from], mode: 'remove' });
    }
  }
  return { edits, skipped };
}

function existingConfig(dir) {
  try { return parse(fs.readFileSync(configPath(dir), 'utf8'), [], { allowTrailingComma: true }) ?? null; } catch { return null; }
}

export function mcpEdit(keyPath, shape, command, legacy, enabledLegacy = false) {
  const value = shape(command);
  const old = legacy?.flatMap((c) => (enabledLegacy ? [shape(c), { ...shape(c), enabled: true }] : [shape(c)]));
  return legacy ? { path: keyPath, value, mode: 'upgradeIf', legacy: old, restorePrevious: true } : { path: keyPath, value, mode: 'setIfAbsent' };
}

export function shellEdit(opts) {
  if (opts.shell === 'default') return null;
  const bash = gitBashPath({ platform: opts.platform ?? process.platform, env: opts.env ?? process.env });
  return bash ? { path: ['shell'], value: bash, mode: 'setIfAbsent' } : null;
}

export function profileEdits(profile, agentsKey = 'agents') {
  if (!profile) return [];
  const edits = [];
  if (profile.main_model) edits.push({ path: ['model'], value: profile.main_model, mode: 'setIfAbsent' });
  for (const [agent, tier] of Object.entries(profile.primary ?? {})) {
    const m = modelFor(profile, tier);
    if (!m) continue;
    edits.push({ path: [agentsKey, agent, 'model'], value: m.model, mode: 'setIfAbsent' });
    for (const [k, v] of Object.entries(m.options ?? {})) edits.push({ path: [agentsKey, agent, k], value: v, mode: 'setIfAbsent' });
  }
  return edits;
}

export function opencodeV2Adapter({ home, core, profile, opts, rulesPath }) {
  const dir = path.join(configHome(home), 'opencode');
  const tools = opts.tools;
  const actions = [];
  const commands = [];

  if (tools.includes('copilot-usage')) {
    // OpenCode 2 discovers plugins/<dir>/tui.js automatically; remove any dead #123 meter entries from cli.json/tui.json.
    const file = path.join(dir, 'plugins', 'lean-copilot-usage', 'tui.js');
    const source = fs.readFileSync(fileURLToPath(new URL('../../../core/copilot-usage-tui.js', import.meta.url)), 'utf8');
    actions.push({ kind: 'file', tool: 'copilot-usage', path: file, content: `// ${OWNED_MARK}\n${source}` });
    for (const hit of copilotMeterEntries(dir, { home })) {
      actions.push({ kind: 'json', tool: 'copilot-usage', path: hit.config, edits: [{ path: [hit.key], value: hit.entry, mode: 'arrayRemove', label: 'hand-made copilot-usage', why: 'replaced by the managed tool' }] });
    }
  }
  for (const agent of core.agents) {
    actions.push({ kind: 'file', path: path.join(dir, 'agents', `${agent.name}.md`), content: renderOpenCodeAgent(agent, profile) });
  }
  if (tools.includes('rtk')) {
    commands.push({
      tool: 'rtk',
      desc: 'RTK plugin for OpenCode',
      run: [['rtk', 'init', '-g', '--opencode']],
      filesOnly: true,
      undo: [['rtk', 'init', '-g', '--opencode', '--uninstall']],
    });
  }
  if (tools.includes('caveman')) {
    commands.push({
      tool: 'caveman',
      desc: 'Caveman skills for OpenCode',
      run: [['npx', '-y', skillsCli(), 'add', skillSource('caveman'), '--skill', 'caveman', 'caveman-compress', 'caveman-stats', '-a', 'opencode', '-g', '-y']],
      filesOnly: true,
      undo: [['npx', '-y', skillsCli(), 'remove', 'caveman', 'caveman-compress', 'caveman-stats', '-g', '-y']],
    });
  }

  const existing = existingConfig(dir);
  const dupRules = instructionDuplicates(existing, rulesPath, opts.platform ?? process.platform);
  const edits = [
    { path: ['$schema'], value: 'https://opencode.ai/config.json', mode: 'setIfAbsent' },
    { path: ['instructions'], value: rulesPath, mode: 'arrayAdd', ...(dupRules.length && { legacy: dupRules, restore: true }) },
    { path: ['default_agent'], value: 'plan', mode: 'setIfAbsent' },
    { path: ['compaction', 'auto'], value: true, mode: 'setIfAbsent' },
    { path: ['compaction', 'buffer'], value: 40000, mode: 'setIfAbsent' },
    ...profileEdits(profile, 'agents'),
  ];
  const shell = shellEdit(opts);
  if (shell) edits.push(shell);

  for (const name of ['context-mode', 'serena', 'playwright', 'playwright-extension']) {
    if (tools.includes(name)) edits.push(mcpEdit(['mcp', 'servers', name], (command) => ({ type: 'local', command }), localServer(core, name, 'opencode').command, core.mcp[name].legacy, true));
  }
  if (opts.terminals?.includes('warp')) edits.push({ path: ['plugins'], value: npmSpec('warp-opencode'), mode: 'arrayAdd', legacy: ['@warp-dot-dev/opencode-warp'] });
  if (opts.network.outbound === 'off') edits.push({ path: ['share'], value: 'disabled', mode: 'set' });
  if (updaterMode(opts)) edits.push({ path: ['update'], value: 'disable', mode: updaterMode(opts) });
  if (opts.network.outbound === 'off' && profile?.provider !== 'opencode') {
    edits.push({ path: ['policies'], value: { effect: 'deny', action: 'provider.use', resource: 'opencode' }, mode: 'arrayAdd' });
  }
  const stale = staleMcpEdits(existing);
  edits.push(...stale.edits);
  actions.push({ kind: 'json', path: configPath(dir), edits, ...(stale.skipped.length && { note: `left stale keys alone: ${stale.skipped.join(', ')}` }) });
  return { actions: mergeJsonActions(actions), commands };
}

function mergeJsonActions(actions) {
  const out = [];
  const byPath = new Map();
  for (const a of actions) {
    const first = a.kind === 'json' ? byPath.get(a.path) : null;
    if (first) first.edits = [...first.edits, ...a.edits];
    else { const c = a.kind === 'json' ? { ...a } : a; out.push(c); if (c.kind === 'json') byPath.set(c.path, c); }
  }
  return out;
}
