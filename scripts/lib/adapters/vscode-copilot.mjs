// VS Code Copilot adapter (macOS and Windows). Writes user rules/agents under ~/.copilot and MCP/settings in Code/User.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OWNED_MARK } from '../fsops.mjs';
import { tierFor, modelFor } from '../render.mjs';
import { configHome, envDir } from '../system.mjs';
import { localServer, mcpEdit } from './opencode-v2.mjs';
import { skillSource, skillsCli } from '../pins.mjs';

const REAL_HOME = os.homedir();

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
  const appData = home === REAL_HOME && process.env.APPDATA ? process.env.APPDATA : path.join(home, 'AppData', 'Roaming');
  return path.join(appData, edition, 'User');
}

export function vscodeUserDirs(home) {
  const stable = vscodeUserDir(home);
  const insiders = vscodeUserDir(home, 'Code - Insiders');
  const hasInsiders = fs.existsSync(path.dirname(insiders));
  // Stable only when it is there too, or when Insiders is not (#718: no stray stable mcp.json on an Insiders-only PC).
  return [...(!hasInsiders || fs.existsSync(path.dirname(stable)) ? [stable] : []), ...(hasInsiders ? [insiders] : [])];
}

export function vscodeServers(core, tools) {
  return ['serena', 'playwright', 'playwright-extension', 'context-mode'].filter((t) => tools.includes(t)).map((name) => {
    return mcpEdit(['servers', name], ([command, ...args]) => ({ type: 'stdio', command, args }), localServer(core, name, 'vscode').command, core.mcp[name].legacy);
  });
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
    commands.push(skills('caveman', 'Caveman skills for VS Code Copilot', skillSource('caveman'), ['caveman', 'caveman-compress', 'caveman-stats']));
  }
  if (tools.includes('i-have-adhd')) {
    commands.push(skills('i-have-adhd', 'i-have-adhd skill for VS Code Copilot', skillSource('i-have-adhd'), ['i-have-adhd']), adhdCommand);
  }
  for (const user of vscodeUserDirs(home)) {
    const edits = vscodeServers(core, tools);
    if (edits.length) actions.push({ kind: 'json', path: path.join(user, 'mcp.json'), edits });
    if (opts.privacy === 'strict') {
      actions.push({
        kind: 'json',
        path: path.join(user, 'settings.json'),
        edits: [{ path: ['telemetry.telemetryLevel'], value: 'off', mode: 'set' }, { path: ['update.mode'], value: 'none', mode: 'set' }],
      });
    }
  }
  return { actions, commands };
}
