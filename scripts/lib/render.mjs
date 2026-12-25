// Renders core/ (rules, neutral subagents) and resolves model tiers from profiles/.
import fs from 'node:fs';
import path from 'node:path';
import { pinSpec } from './pins.mjs';
import { EXT_AGENTS } from './playwright-cli.mjs';

export function loadCore(root) {
  const agentsDir = path.join(root, 'core', 'agents');
  const agents = fs
    .readdirSync(agentsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => parseAgent(fs.readFileSync(path.join(agentsDir, f), 'utf8')));
  const mcp = JSON.parse(fs.readFileSync(path.join(root, 'core', 'mcp.json'), 'utf8')).servers;
  // "{pin:key}" in a command stands for source@version from core/pins.json.
  const pins = (cmd) => cmd.map((a) => a.replace(/^\{pin:([\w-]+)\}$/, (_, k) => pinSpec(k)));
  for (const s of Object.values(mcp)) {
    s.command = pins(s.command);
    if (s.portable_command) s.portable_command = pins(s.portable_command);
  }
  return { agents, mcp };
}
// #919: "{uvbin:serena}" is the absolute path of lean's `uv tool install` copy (serena.mjs serenaBin), resolved per HOME.
export function useUvTool(core, bin) {
  const s = core.mcp.serena;
  if (s) s.command = s.command.map((a) => (a === '{uvbin:serena}' ? bin : a));
  return core;
}
// #919: a team repository (`--project`) gets no home path, so it keeps the uvx launch every teammate can run.
export function usePortableServers(core) {
  const s = core.mcp.serena;
  if (s?.portable_command) s.command = [...s.portable_command];
  return core;
}

// Registers a tool's absolute `node_command` (the plugin-less form) instead of its npx command; {node} and {modules} come from the toolNode.
// `nvmDir` (the nvm lean-agents may use, even when no tool needs it now) adds the absolute shapes lean-agents itself writes there to `legacy`,
// so a rerun flips an entry either way; only those exact shapes (any digits version) are replaced, never one the user wrote.
export function useToolNode(core, toolNode, nvm) {
  const s = core.mcp['context-mode'];
  if (nvm && s?.node_command) {
    const P = nvm.win ? path.win32 : path;
    const v = nvm.win ? P.join(nvm.dir, 'v{semver}') : P.join(nvm.dir, 'versions', 'node', 'v{semver}');
    const node = nvm.win ? P.join(v, 'node.exe') : P.join(v, 'bin', 'node');
    const cli = P.join(nvm.win ? P.join(v, 'node_modules') : P.join(v, 'lib', 'node_modules'), 'context-mode', 'cli.mjs');
    s.legacy = [...(s.legacy ?? []), [node, cli, 'server'], [node, cli, 'server', '--agent', '*']];
  }
  if (!toolNode || !s?.node_command) return core;
  const P = toolNode.direct && /[\\/]node\.exe$/i.test(toolNode.node) ? path.win32 : path;
  s.command = s.node_command.map((a) => a.replace('{node}', toolNode.node).replace(/^\{modules\}\/(.*)$/, (_, rest) => P.join(toolNode.modules, ...rest.split('/'))));
  if (toolNode.direct) {
    const cli = P.join(toolNode.modules, 'context-mode', 'cli.mjs');
    s.legacy = [...(s.legacy ?? []), [toolNode.node, cli, 'server'], [toolNode.node, cli, 'server', '--agent', '*']];
  }
  return core;
}

export function parseAgent(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error('agent file needs YAML frontmatter');
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*?)\s*(#.*)?$/);
    if (kv) meta[kv[1]] = kv[2];
  }
  return { ...meta, body: m[2].trim() };
}

const TEXT = {
  en: {
    lang: 'Always reply in English.',
    serena: ', Serena symbol tools',
    serenaProject: '- Serena starts with no project: call its `activate_project` with the repository root once per session, before its symbol tools.\n',
    contextMode: '- Output that may pass 20 lines or that you will filter (logs, test runs, CI, API responses): use Context Mode (`ctx_batch`, `ctx_execute`) and print only the answer you derive. RTK compression does not replace this.\n- Web pages: `ctx_index`, then `ctx_search`.\n- Short output you only read, and commands that change state (git, installs): plain shell.\n',
    playwright: '- Real browser actions (clicks, forms, screenshots): the Playwright CLI, `playwright-cli` (its `playwright-cli` skill has the commands), not the `playwright` MCP server; `playwright-cli --help` lists the rest.\n',
    playwrightMcp: '- Real browser actions (clicks, forms, screenshots): the Playwright MCP tools, `playwright-mcp`.\n',
    playwrightExtension: '- Your signed-in Chrome (Playwright Extension): `playwright-cli attach --extension=chrome` in Claude Code and Antigravity, the `playwright-extension` MCP tools in other agents.\n',
    load: '- If one of these tools is deferred or not loaded, load it first (Claude Code: `ToolSearch`). Do not fall back to the shell for that reason.\n',
  },
  es: {
    lang: 'Responde siempre en español.',
    serena: ', símbolos con Serena',
    serenaProject: '- Serena arranca sin proyecto: llama a su `activate_project` con la raíz del repositorio una vez por sesión, antes de sus herramientas de símbolos.\n',
    contextMode: '- Salidas que puedan pasar de 20 líneas o que vayas a filtrar (logs, tests, CI, respuestas de API): usa Context Mode (`ctx_batch`, `ctx_execute`) e imprime solo la respuesta derivada. La compresión de RTK no reemplaza esto.\n- Páginas web: `ctx_index`, luego `ctx_search`.\n- Salidas cortas que solo vas a leer y comandos que cambian estado (git, instalaciones): shell normal.\n',
    playwright: '- Acciones reales en el navegador (clics, formularios, capturas): la CLI de Playwright, `playwright-cli` (su skill `playwright-cli` tiene los comandos), no el servidor MCP `playwright`; `playwright-cli --help` lista el resto.\n',
    playwrightMcp: '- Acciones reales en el navegador (clics, formularios, capturas): las herramientas MCP de Playwright, `playwright-mcp`.\n',
    playwrightExtension: '- Tu Chrome con sesión iniciada (Playwright Extension): `playwright-cli attach --extension=chrome` en Claude Code y Antigravity, las herramientas MCP `playwright-extension` en los demás agentes.\n',
    load: '- Si una de estas herramientas está diferida o sin cargar, cárgala primero (Claude Code: `ToolSearch`). No vuelvas al shell por esa razón.\n',
  },
};

export function renderRules(root, { lang, tools, agents = [], source }) {
  const file = source || path.join(root, 'core', lang === 'es' ? 'AGENTS.es.md' : 'AGENTS.md');
  const t = TEXT[lang] ?? TEXT.en;
  const hasTool = (...names) => names.some((name) => tools.includes(name));
  const toolRules =
    (hasTool('context-mode') ? t.contextMode : '') +
    (hasTool('serena') ? t.serenaProject : '') +
    // #777: `playwright` is the CLI + skill for terminal agents, whose rules must name it or models fall back to shell Playwright
    // scripts; the MCP server's tools are only mentioned when `playwright-mcp` (or the extension) is selected.
    (hasTool('playwright') ? t.playwright : '') +
    // #843: the extension is an MCP server only for agents other than Claude Code and Antigravity.
    (hasTool('playwright-mcp') || (hasTool('playwright-extension') && (!agents.length || agents.some((a) => !EXT_AGENTS.includes(a)))) ? t.playwrightMcp : '') +
    (hasTool('playwright-extension') ? t.playwrightExtension : '') +
    (hasTool('context-mode', 'playwright', 'playwright-mcp', 'playwright-extension', 'serena') ? t.load : '');
  const header = `<!-- ${'managed by lean-agents'}: personal rules go in Claude ~/.claude/CLAUDE.md or Copilot ~/.copilot/copilot-instructions.md (outside block), OpenCode instructions, Antigravity ~/.gemini/config/rules/, Cursor settings UI -->\n`;
  return (
    header +
    fs
      .readFileSync(file, 'utf8')
      .replace('{{LANG_RULE}}', t.lang)
      .replace('{{SERENA_HINT}}', tools.includes('serena') ? t.serena : '')
      .replace('{{TOOL_RULES}}', toolRules)
  );
}

export function loadProfile(root, name) {
  if (!name) return null;
  const file = path.join(root, 'profiles', `${name}.json`);
  if (!fs.existsSync(file)) {
    const known = fs.readdirSync(path.join(root, 'profiles')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    throw new Error(`unknown profile "${name}". Available: ${known.join(', ')}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Tier for an agent name, honoring per-profile overrides (e.g. review on fast for Claude).
export function tierFor(profile, agentName, defaultTier) {
  return profile?.overrides?.[agentName] ?? defaultTier;
}

export function modelFor(profile, tier) {
  return profile?.tiers?.[tier] ?? null;
}
