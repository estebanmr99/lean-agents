// VS Code Copilot adapter (macOS and Windows). Writes user rules/agents under ~/.copilot and MCP/settings in Code/User.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OWNED_MARK } from '../fsops.mjs';
import { tierFor, modelFor } from '../render.mjs';
import { configHome, envDir } from '../system.mjs';
import { CAVEMAN_SKILLS } from '../pins.mjs';
import { winAppData } from '../trust.mjs';
import { localServer, localLegacy, mcpEdit, customMcpEdits } from './opencode-v2.mjs';
import { envRefs, redactCustomMcp } from '../custom-mcp.mjs';
import { skillSource, skillsCli } from '../pins.mjs';
import { skillCommand } from '../playwright-cli.mjs';

const TOOLS = {
  'read-only': ['read', 'search'],
  'git-read': ['read', 'search', 'execute'],
  'read-write': null,
};

// Web tools are dropped when other outbound calls are off; an older two-argument call keeps them on.
export function renderCopilotAgent(agent, profile, web = true) {
  const tier = tierFor(profile, agent.name, agent.tier);
  const model = modelFor(profile, tier)?.model.replace('github-copilot/', '');
  // A read-write agent inherits every tool, so with outbound off it lists the documented aliases without `web`
  // (code.visualstudio.com/docs/agents/reference/custom-agent-file-reference); with outbound on it inherits all.
  const base = !web && agent.access === 'read-write' ? ['execute', 'read', 'edit', 'search', 'todo'] : TOOLS[agent.access];
  const tools = base && [...base, ...(agent.name === 'research' && web ? ['web'] : [])];
  const lines = ['---', `# ${OWNED_MARK} (tier: ${tier})`, `name: ${agent.name}`, `description: ${agent.description}`];
  if (model) lines.push(`model: ${model}`);
  if (tools) lines.push(`tools: ${JSON.stringify(tools)}`);
  lines.push('---', '', agent.body, '');
  return lines.join('\n');
}

export const skills = (tool, desc, repo, names) => ({
  tool,
  desc,
  run: [['npx', '-y', skillsCli(), 'add', repo, '--skill', ...names, '-a', 'github-copilot', '-g', '-y']],
  filesOnly: true,
  undo: [['npx', '-y', skillsCli(), 'remove', ...names, '-g', '-y']],
});

export function vscodeUserDir(home, edition = 'Code') {
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', edition, 'User');
  if (process.platform !== 'win32') return path.join(configHome(home), edition, 'User');
  return path.join(winAppData({ home, env: process.env }), edition, 'User');
}

export function vscodeUserDirs(home) {
  const stable = vscodeUserDir(home);
  const insiders = vscodeUserDir(home, 'Code - Insiders');
  const hasInsiders = fs.existsSync(path.dirname(insiders));
  // Stable only when it is there too, or when Insiders is not (#718: no stray stable mcp.json on an Insiders-only PC).
  return [...(!hasInsiders || fs.existsSync(path.dirname(stable)) ? [stable] : []), ...(hasInsiders ? [insiders] : [])];
}

// #876: `playwright` is the CLI + skill here too (agent mode runs terminal commands and reads ~/.agents/skills); only the opt-in
// `playwright-mcp` writes the `playwright` server. A `--project` repo file runs no commands, so `playwright` keeps the server
// there (`project: true`).
const wantsServer = (t, tools, project) => (t === 'playwright' ? tools.includes('playwright-mcp') || (project && tools.includes('playwright')) : tools.includes(t));
export function vscodeServers(core, tools, { project = false } = {}) {
  return ['serena', 'playwright', 'playwright-extension', 'context-mode'].filter((t) => wantsServer(t, tools, project)).map((name) => {
    // #840: the edit is recorded with its tool, so --remove-tools can take this server out on its own.
    return mcpEdit(['servers', name], ([command, ...args]) => ({ type: 'stdio', command, args }), localServer(core, name, 'vscode').command, localLegacy(core, name), false, core, name === 'playwright' ? 'playwright-mcp' : name);
  });
}

// #730: team servers in VS Code's own `servers` shape. The profile mcp.json expands `${env:VAR}` in args and env values.
// A server the harness also gets is written here first, then ported by copilotHarnessServers below.
export function vscodeCustomServers(servers = []) {
  return customMcpEdits(['servers'], servers, (s) => {
    const r = envRefs(s, (name) => `\${env:${name}}`);
    return { type: 'stdio', command: r.command, args: r.args, env: r.env };
  });
}

// #782: the Copilot harness (its agent-session runtime) reads mcp-config.json / .mcp.json: `mcpServers`, no `type`,
// `command` + `args` as strings, and `${VAR}` substitution instead of VS Code's `${env:VAR}`
// (code.visualstudio.com/docs/agents/reference/mcp-configuration, 2026-12-08). A path under the real home becomes
// `${HOME}` where that variable exists (never on Windows); with --home it is kept as is, because the harness would
// read the user's home, not the fake one.
export function copilotHarnessServers(core, tools, home, { project = false } = {}) {
  // Resolved, so a HOME with a trailing or doubled slash still matches the joined paths.
  const root = home && process.platform !== 'win32' && path.resolve(home) === path.resolve(os.homedir()) ? path.resolve(home) : null;
  // VS Code's `${env:NAME}` is the harness's `${NAME}`, in every string including env values and headers.
  const port = (v) => {
    if (typeof v === 'string') return v.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, '${$1}').replace(root && new RegExp(`^${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\\\/])`), '${HOME}');
    if (Array.isArray(v)) return v.map(port);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, port(x)])) : v;
  };
  // localServer hands back an argv array; mcpEdit passes it whole to the shape, so an argument with a space stays one.
  return vscodeServers(core, tools, { project }).map((e) => {
    // No `type`; a field without a value is not written. VS Code's `type` is not the argv shape dcp passes; env and
    // headers live on the core's server entry, so carry them over.
    const carried = { env: core.mcp[e.path[1]]?.env, headers: core.mcp[e.path[1]]?.headers };
    const shape = ({ type, ...rest }) => Object.fromEntries(Object.entries({ ...rest, ...carried }).filter(([, v]) => v !== undefined).map(([k, v]) => [k, port(v)]));
    // A legacy entry keeps its own shape so isLegacy still matches it; only command/args entries are translated.
    const legacy = ({ type, ...rest }) => (Array.isArray(rest.args) ? shape(rest) : rest);
    return {
      path: ['mcpServers', ...e.path.slice(1)],
      value: shape(e.value),
      mode: e.mode,
      legacy: e.legacy?.map(legacy),
      restorePrevious: e.restorePrevious,
      tool: e.tool,
    };
  });
}

export function copilotHarnessFile(dir) {
  return path.join(dir, 'mcp-config.json');
}

export function vscodeCopilotAdapter({ home, core, profile, opts, rules, adhdCommand }) {
  const tools = opts.tools;
  const actions = [];
  const commands = [];
  const dir = envDir(home, 'COPILOT_HOME', path.join(home, '.copilot'));
  actions.push({ kind: 'block', path: path.join(dir, 'copilot-instructions.md'), body: rules });
  for (const agent of core.agents) {
    actions.push({ kind: 'file', path: path.join(dir, 'agents', `${agent.name}.agent.md`), content: renderCopilotAgent(agent, profile, opts.network.outbound !== 'off') });
  }
  if (tools.includes('caveman')) {
    commands.push(skills('caveman', 'Caveman skills for VS Code Copilot', skillSource('caveman'), CAVEMAN_SKILLS));
  }
  if (tools.includes('i-have-adhd')) {
    commands.push(skills('i-have-adhd', 'i-have-adhd skill for VS Code Copilot', skillSource('i-have-adhd'), ['i-have-adhd']), adhdCommand);
  }
  // #876: the pinned playwright-cli skill, as for the terminal agents (the CLI itself is planned once in lean.mjs).
  const pw = tools.includes('playwright') ? skillCommand({ agent: 'vscode-copilot', home, prior: opts.prior ?? [] }) : null;
  if (pw) commands.push(pw);
  for (const user of vscodeUserDirs(home)) {
    const edits = [...vscodeServers(core, tools), ...vscodeCustomServers(opts.customMcp)];
    // `customMcp`: the team servers this install declared, recorded in state.json for --doctor.
    if (edits.length) actions.push({ kind: 'json', path: path.join(user, 'mcp.json'), edits, ...(opts.customMcp?.length && { customMcp: redactCustomMcp(opts.customMcp) }) });
    if (opts.privacy === 'strict') {
      actions.push({
        kind: 'json',
        path: path.join(user, 'settings.json'),
        edits: [{ path: ['telemetry.telemetryLevel'], value: 'off', mode: 'set' }, { path: ['update.mode'], value: 'none', mode: 'set' }],
      });
    }
  }
  // The Copilot harness reads its own file; keep the container so a file we created stays valid after --uninstall.
  // #730: the harness reads `command` + `args` strings and `${VAR}` (not `${env:VAR}`), so it keeps the team file's refs.
  const harness = [...copilotHarnessServers(core, tools, home),
    ...customMcpEdits(['mcpServers'], opts.customMcp, (s) => ({ command: s.command, args: s.args, env: s.env }))];
  // `customMcp` here too: the editor's mcp.json can plan `unchanged` while this file is rewritten, so its record must ride along for --remove-agents.
  if (harness.length) actions.push({ kind: 'json', path: copilotHarnessFile(dir), edits: harness, keepEmpty: [['mcpServers']], ...(opts.customMcp?.length && { customMcp: redactCustomMcp(opts.customMcp) }) });
  return { actions, commands };
}
