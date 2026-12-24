// OpenCode 2.x adapter (macOS and Windows). Uses native 2.x keys (agents, plugins, update, policies, mcp.servers).
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'jsonc-parser';
import { OWNED_MARK } from '../fsops.mjs';
import { tierFor, modelFor } from '../render.mjs';
import { configHome } from '../system.mjs';
import { gitBashPath } from '../terminals.mjs';
import { PINS, npmSpec, skillSource, skillsCli } from '../pins.mjs';
import { updaterMode } from '../network.mjs';
import { contextModeCommand } from '../context-mode.mjs';
import { winAppData } from '../trust.mjs';
import { envRefs, redactCustomMcp } from '../custom-mcp.mjs';
import { skillCommand } from '../playwright-cli.mjs';
import { withContext } from '../serena.mjs';

const PERMISSIONS = {
  'read-only': ['  edit: deny', '  bash: deny'],
  'git-read': ['  edit: deny', '  bash:', '    "*": deny', '    "git diff*": allow', '    "git log*": allow', '    "git show*": allow', '    "git status*": allow'],
  'read-write': [],
};

// Web tools are dropped when other outbound calls are off; an older two-argument call keeps them on.
export function renderOpenCodeAgent(agent, profile, web = true) {
  const tier = tierFor(profile, agent.name, agent.tier);
  const m = modelFor(profile, tier);
  const lines = ['---', `# ${OWNED_MARK} (tier: ${tier})`, `description: ${agent.description}`, 'mode: subagent'];
  if (m?.model) lines.push(`model: ${m.model}`);
  for (const [k, v] of Object.entries(m?.options ?? {})) lines.push(`${k}: ${v}`);
  const perms = [...PERMISSIONS[agent.access]];
  // OpenCode allows a tool with no permission entry, so outbound off denies the web tools on every agent.
  if (!web) perms.push('  webfetch: deny', '  websearch: deny');
  else if (agent.name === 'research') perms.push('  webfetch: allow');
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
  if (name === 'serena') command = withContext(command, server.context.default);
  if (name === 'context-mode') command = contextModeCommand(command, client);
  return { type: 'local', command };
}
// The old launches an entry may still hold, in the same shape as localServer's: #919 moves a lean-written uvx Serena entry
// (any pinned ref, with its --context) to the installed copy.
export function localLegacy(core, name) {
  const server = core.mcp[name];
  return name === 'serena' && server.legacy ? server.legacy.map((c) => withContext(c, server.context.default)) : server.legacy;
}

// dcp.jsonc thresholds. setIfAbsent keeps any value the user already set.
export function dcpConfigAction(dir, profile) {
  const contextWindow = profile?.context_window ?? 200000;
  return {
    kind: 'json',
    tool: 'dcp',
    path: path.join(dir, 'dcp.jsonc'),
    edits: [
      { path: ['$schema'], value: 'https://raw.githubusercontent.com/Opencode-DCP/opencode-dynamic-context-pruning/master/dcp.schema.json', mode: 'setIfAbsent' },
      { path: ['compress', 'minContextLimit'], value: Math.round(contextWindow * 0.5), mode: 'setIfAbsent' },
      { path: ['compress', 'maxContextLimit'], value: Math.round(contextWindow * 0.8), mode: 'setIfAbsent' },
      // DCP's own updater floats to npm latest and broke loading once (#212); `autoUpdate` is in dcp.schema.json (checked 2026-11-23).
      { path: ['autoUpdate'], value: false, mode: 'setIfAbsent' },
    ],
  };
}

// A bare name or `@latest` moves to the pin in place; an exact version the user chose is not in `legacy`, so it stays (#212).
export function dcpPluginEdit(key) {
  const pkg = PINS['opencode-dcp'].source;
  return { path: [key], value: npmSpec('opencode-dcp'), mode: 'arrayAdd', legacy: [`${pkg}@latest`, pkg], restore: true, tool: 'dcp' };
}

export function serverDcpSpecs(dir, fsx = fs) {
  const pkg = PINS['opencode-dcp'].source;
  for (const file of ['opencode.jsonc', 'opencode.json']) {
    try {
      const c = parse(fsx.readFileSync(path.join(dir, file), 'utf8'));
      return [...(c?.plugins ?? []), ...(c?.plugin ?? [])].filter(x => typeof x === 'string' && (x === pkg || x.startsWith(`${pkg}@`)));
    } catch (e) {
      // missing or unreadable: no DCP entry there
    }
  }
  return [];
}

// opencode.json(c) already loads DCP's TUI part, so every TUI entry (cli.json, and the stale tui.json(c) the client's
// migration copies) is a duplicate /dcp and is dropped (#558, opencode.ai/docs/cli/plugins, 2026-11-27).
// A repair, not part of DCP: no `tool` tag, so --remove-tools dcp never puts the duplicate back (only --uninstall does).
export function dcpTuiActions(dir, { fsx = fs } = {}) {
  const pkg = PINS['opencode-dcp'].source;
  const actions = [];
  if (!serverDcpSpecs(dir, fsx).length) return actions;
  for (const [file, key] of [['cli.json', 'plugins'], ['tui.json', 'plugin'], ['tui.jsonc', 'plugin']]) {
    const p = path.join(dir, file);
    if (!fsx.existsSync(p)) continue;
    let plugins;
    try { plugins = parse(fsx.readFileSync(p, 'utf8'))?.[key]; } catch { continue; }
    const mine = (Array.isArray(plugins) ? plugins : []).filter((x) => typeof x === 'string' && (x === pkg || x.startsWith(`${pkg}@`)));
    if (mine.length) {
      actions.push({ kind: 'json', path: p, edits: mine.map((value) => ({ path: [key], value, mode: 'arrayRemove', label: 'DCP', why: 'opencode.jsonc already loads its TUI part' })) });
    }
  }
  return actions;
}

// TUI config a 2.x client reads: cli.json once it exists; tui.json(c) before that (#558).
export function tuiConfigs(dir, fsx = fs) {
  const cli = path.join(dir, 'cli.json');
  if (fsx.existsSync(cli)) return [{ path: cli, key: 'plugins', cli: true }];
  return ['tui.json', 'tui.jsonc'].map((f) => path.join(dir, f)).filter((p) => fsx.existsSync(p)).map((p) => ({ path: p, key: 'plugin', cli: false }));
}

export const legacyTuiShape = (text) => /\bapi\.(command|slots)\b/.test(text);
export const copilotMeterShape = (text) => /lean-agents#123/.test(text);

// `home`: the engine's home (other adapter functions take it the same way). Never default to the real HOME here (#759).
function pluginPath(dir, spec, home) {
  const raw = String(spec);
  if (raw.startsWith('file:')) { try { return fileURLToPath(raw); } catch { return null; } }
  if (/^([./~\\]|[a-zA-Z]:[\\/])/.test(raw)) {
    if (!raw.startsWith('~')) return path.resolve(dir, raw);
    return home ? path.join(home, raw.slice(1)) : null;
  }
  return null;
}

function pluginFile(dir, spec, fsx, home) {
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
      // A stale entry whose file is gone is removed too; `file` stays null so callers never get a path that does not exist.
      const dead = (hit && copilotMeterShape(hit.text)) || (!hit && named(pluginPath(dir, raw, home)));
      return dead ? [{ config: c.path, key: c.key, entry: raw, file: hit?.file ?? null }] : [];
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

// `tool`: the tool the edit is recorded for when it differs from the core server key. It defaults to the key's core id (serena,
// playwright-extension); #777 writes the core `playwright` entry for the `playwright-mcp` tool and passes that name.
export function mcpEdit(keyPath, shape, command, legacy, enabledLegacy = false, core = null, tool = core?.mcp?.[keyPath.at(-1)] ? keyPath.at(-1) : undefined) {
  const value = shape(command);
  const old = legacy?.flatMap((c) => (enabledLegacy ? [shape(c), { ...shape(c), enabled: true }] : [shape(c)]));
  // #840: the edit carries its tool, so --remove-tools finds the edit and reverts only that entry.
  return legacy ? { path: keyPath, value, mode: 'upgradeIf', legacy: old, restorePrevious: true, tool } : { path: keyPath, value, mode: 'setIfAbsent', tool };
}

// #730: one edit per team server. setIfAbsent keeps an entry the user made by hand; the edit's applied value is recorded,
// so --update replaces what lean wrote and --uninstall reverts it. `shape` builds the client's entry form after envRefs.
export function customMcpEdits(keyPath, servers = [], shape) {
  return servers.map((s) => ({ path: [...keyPath, s.name], value: shape(s), mode: 'setIfAbsent' }));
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

function ponytailConfig(home) {
  if (process.platform !== 'win32') return path.join(configHome(home), 'ponytail', 'config.json');
  return path.join(winAppData({ home, env: process.env }), 'ponytail', 'config.json');
}

// state.json is editable, so the undo does not trust its path: it re-derives the vendor dir from HOME (the engine points it at --home)
// and refuses anything else, or a symlink, through fsops.unsafe.
const SCRIPT = (fsops, system) => `import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';
import { unsafe } from ${JSON.stringify(fsops)}; import { configHome } from ${JSON.stringify(system)};
const home = os.homedir(); const want = path.join(configHome(home), 'opencode', 'vendor', 'i-have-adhd');
const why = (process.platform === 'win32' ? (x) => x.toLowerCase() : (x) => x)(path.resolve(process.argv[1])) !== (process.platform === 'win32' ? want.toLowerCase() : want) ? 'not the path lean-agents installed' : unsafe(want, [home, configHome(home)]);
if (why) { console.error('refusing to remove ' + process.argv[1] + ': ' + why); process.exit(1); }
fs.rmSync(want, { recursive: true, force: true });`;
const vendorUndo = (vendor) => [process.execPath, '--input-type=module', '-e',
  SCRIPT(pathToFileURL(fileURLToPath(new URL('../fsops.mjs', import.meta.url))).href, pathToFileURL(fileURLToPath(new URL('../system.mjs', import.meta.url))).href), vendor];

// OpenCode skills are not slash commands, so /lean-update is a command file that points at the skill (#572).
export const LEAN_UPDATE_COMMAND = `---
description: Update lean-agents and the tools it manages
---
<!-- ${OWNED_MARK} -->
Load the \`lean-update\` skill and follow it. Arguments: $ARGUMENTS
`;

export const LEAN_TEAM_COMMAND = `---
description: Orchestrate workers with lean-team
---
<!-- ${OWNED_MARK} -->
Load the \`lean-team\` skill and follow it. Arguments: $ARGUMENTS
`;

export function opencodeV2Adapter({ home, core, profile, opts, rulesPath }) {
  const dir = path.join(configHome(home), 'opencode');
  const tools = opts.tools;
  const actions = [{ kind: 'file', path: path.join(dir, 'commands', 'lean-update.md'), content: LEAN_UPDATE_COMMAND }];
  if (tools.includes('lean-team')) actions.push({ kind: 'file', tool: 'lean-team', path: path.join(dir, 'commands', 'lean-team.md'), content: LEAN_TEAM_COMMAND });
  const commands = [];

  if (tools.includes('ponytail')) {
    actions.push({ kind: 'json', tool: 'ponytail', path: ponytailConfig(home), edits: [{ path: ['defaultMode'], value: opts.ponytailMode, mode: 'setIfAbsent' }] });
  }
  if (tools.includes('copilot-usage')) {
    // OpenCode 2 discovers plugins/<dir>/tui.js automatically; remove any dead #123 meter entries from cli.json/tui.json.
    const file = path.join(dir, 'plugins', 'lean-copilot-usage', 'tui.js');
    const source = fs.readFileSync(fileURLToPath(new URL('../../../core/copilot-usage-tui.js', import.meta.url)), 'utf8');
    actions.push({ kind: 'file', tool: 'copilot-usage', path: file, content: `// ${OWNED_MARK}\n${source}` });
    for (const hit of copilotMeterEntries(dir, { home })) {
      actions.push({ kind: 'json', tool: 'copilot-usage', path: hit.config, edits: [{ path: [hit.key], value: hit.entry, mode: 'arrayRemove', label: 'hand-made copilot-usage', why: 'replaced by the managed tool', tool: 'copilot-usage' }] });
    }
  }
  for (const agent of core.agents) {
    actions.push({ kind: 'file', path: path.join(dir, 'agents', `${agent.name}.md`), content: renderOpenCodeAgent(agent, profile, opts.network.outbound !== 'off') });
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
  if (tools.includes('i-have-adhd')) {
    const vendor = path.join(dir, 'vendor', 'i-have-adhd');
    commands.push({
      tool: 'i-have-adhd',
      desc: 'i-have-adhd checkout for OpenCode',
      // The tag must still point at the pinned commit; a moved tag removes the checkout and fails the command.
      run: [['git', 'clone', '--depth', '1', '--branch', PINS['i-have-adhd'].version, 'https://github.com/ayghri/i-have-adhd', vendor],
        [process.execPath, fileURLToPath(new URL('../verify-commit.mjs', import.meta.url)), vendor, PINS['i-have-adhd'].sha]],
      undo: [vendorUndo(vendor)],
      skipIfExists: vendor,
    });
    actions.push({
      kind: 'file',
      tool: 'i-have-adhd',
      path: path.join(dir, 'plugins', 'i-have-adhd.ts'),
      content: `// ${OWNED_MARK}\nexport { default } from '../vendor/i-have-adhd/.opencode/plugins/i-have-adhd.mjs';\n`,
    });
    if (opts.adhdAlways) actions.push(adhdFlagAction(dir));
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
  // #777: the browser tool is the CLI + skill, not the MCP server (tests/engine rows keep the order). The Skills CLI writes
  // OpenCode's `-g` copy into `~/.agents/skills` from any folder, so the step needs no cwd (a `cd` argv cannot be spawned).
  const playwrightSkill = tools.includes('playwright') ? skillCommand({ agent: 'opencode-v2', home, prior: opts.prior ?? [] }) : null;
  if (playwrightSkill) commands.push(playwrightSkill);

  const existing = existingConfig(dir);
  const dupRules = instructionDuplicates(existing, rulesPath, opts.platform ?? process.platform);
  const edits = [
    { path: ['$schema'], value: 'https://opencode.ai/config.json', mode: 'setIfAbsent' },
    { path: ['instructions'], value: rulesPath, mode: 'arrayAdd', ...(dupRules.length && { legacy: dupRules }) },
    { path: ['default_agent'], value: 'plan', mode: 'setIfAbsent' },
    { path: ['compaction', 'auto'], value: true, mode: 'setIfAbsent' },
    { path: ['compaction', 'buffer'], value: 40000, mode: 'setIfAbsent' },
    ...profileEdits(profile, 'agents'),
  ];
  const shell = shellEdit(opts);
  if (shell) edits.push(shell);

  // #777: `playwright` is the CLI + skill; the opt-in `playwright-mcp` writes the server this list used to carry for `playwright`.
  for (const name of ['context-mode', 'serena', 'playwright-mcp', 'playwright-extension']) {
    if (!tools.includes(name)) continue;
    const cmd = name === 'playwright-mcp' ? [...core.mcp.playwright.command] : localServer(core, name, 'opencode').command;
    // #777: the `playwright-mcp` tool writes the core `playwright` server under its own tool name and with its own command.
    const owner = name === 'playwright-mcp' ? 'playwright-mcp' : (core.mcp[name] ? name : undefined);
    // #896: OpenCode's default protocol negotiation ("auto" probes 2026-07-28) breaks every reconnect to Serena v2.1.0, so its
    // entry opens with the initialize handshake. `protocol` is in OpenCode's Mcp.LocalConfig since 2.2.7 at least (2.5.1 pinned).
    const extra = name === 'serena' ? { protocol: 'legacy' } : {};
    const key = name === 'playwright-mcp' ? 'playwright' : name;
    const edit = mcpEdit(['mcp', 'servers', key], (command) => ({ type: 'local', command, ...extra }), cmd, localLegacy(core, key), true, undefined, owner);
    // An old launch in core's `legacy` list may sit in the file from before #896 (no `protocol`) or after it (`protocol` legacy):
    // both shapes count as lean's, as mcpEdit's enabledLegacy does for `enabled`.
    if (edit.legacy && extra.protocol) edit.legacy = edit.legacy.flatMap((v) => [v, Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'protocol'))]);
    edits.push(edit);
  }
  // #730: OpenCode 2's local server shape is `command` as argv and `environment`; its env refs are `{env:VAR}`.
  edits.push(...customMcpEdits(['mcp', 'servers'], opts.customMcp, (s) => {
    const r = envRefs(s, (name) => `{env:${name}}`);
    return { type: 'local', command: [r.command, ...r.args], environment: r.env };
  }));
  if (tools.includes('ponytail')) edits.push({ path: ['plugins'], value: npmSpec('ponytail'), mode: 'arrayAdd', legacy: ['@dietrichgebert/ponytail'], tool: 'ponytail' });
  if (tools.includes('dcp')) {
    edits.push(dcpPluginEdit('plugins'));
    actions.push(dcpConfigAction(dir, profile));
  }
  // Also repairs a duplicate /dcp on every run: DCP stays in opencode.jsonc, the migrated cli.json entry goes (#558).
  actions.push(...dcpTuiActions(dir));
  if (opts.terminals?.includes('warp')) edits.push({ path: ['plugins'], value: npmSpec('warp-opencode'), mode: 'arrayAdd', legacy: ['@warp-dot-dev/opencode-warp'] });
  if (opts.network.outbound === 'off') edits.push({ path: ['share'], value: 'disabled', mode: 'set' });
  // Documented V2 `permissions` rules (opencode.ai/v2/docs/permissions): the last matching rule wins, so ours sit last.
  // One rule per edit: the engine stores each value as one element, so a rule added only when absent stays one rule.
  if (opts.network.outbound === 'off') {
    for (const action of ['webfetch', 'websearch']) edits.push({ path: ['permissions'], value: { action, resource: '*', effect: 'deny' }, mode: 'arrayAdd' });
  }
  if (updaterMode(opts)) edits.push({ path: ['update'], value: 'disable', mode: updaterMode(opts) });
  if (opts.network.outbound === 'off' && profile?.provider !== 'opencode') {
    edits.push({ path: ['policies'], value: { effect: 'deny', action: 'provider.use', resource: 'opencode' }, mode: 'arrayAdd' });
  }
  const stale = staleMcpEdits(existing);
  edits.push(...stale.edits);
  // `customMcp`: the team servers this install declared, recorded in state.json for --doctor (see customMcpEdits).
  actions.push({ kind: 'json', path: configPath(dir), edits, ...(stale.skipped.length && { note: `left stale keys alone: ${stale.skipped.join(', ')}` }), ...(opts.customMcp?.length && { customMcp: redactCustomMcp(opts.customMcp) }) });
  return { actions: mergeJsonActions(actions), commands };
}

// i-have-adhd's hooks only test that the flag exists. The mark lets the engine take back its own flag when always-on is turned off.
const adhdFlagAction = (dir) => ({ kind: 'file', tool: 'i-have-adhd', path: path.join(dir, '.i-have-adhd-always'), content: `# ${OWNED_MARK}\n` });

// fsops.plan takes one json action per file (#595). Actions of different tools move their tag onto each edit, so
// --remove-tools reverts only that tool's edits in the shared file.
export function mergeJsonActions(actions) {
  const out = [];
  const byPath = new Map();
  const tagged = (a) => a.edits.map((e) => (a.tool && !e.tool ? { ...e, tool: a.tool } : e));
  for (const a of actions) {
    const first = a.kind === 'json' ? byPath.get(a.path) : null;
    // The team record (the names --doctor reads) rides on the merged action, whichever branch below runs.
    if (first && a.customMcp && !first.customMcp) first.customMcp = a.customMcp;
    if (!first) { const c = a.kind === 'json' ? { ...a } : a; out.push(c); if (c.kind === 'json') byPath.set(c.path, c); continue; }
    if (first.tool === a.tool) { first.edits = [...first.edits, ...a.edits]; continue; }
    first.edits = [...tagged(first), ...tagged(a)];
    delete first.tool;
  }
  return out;
}
