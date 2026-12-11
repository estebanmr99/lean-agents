// The shared lean-team skill and its per-user, reversible role roster.
// The roster sits beside state.json (home/.config/lean-agents, not an outside XDG_CONFIG_HOME), so install and
// uninstall resolve the same file; stateDir in scripts/lean.mjs uses this exact base.
import path from 'node:path';
import { skillSource, skillsCli } from './pins.mjs';

// Skills CLI `-a` name per lean-agents agent; custom skills (#816) reuse it.
export const SKILLS_AGENT = {
  claude: 'claude-code',
  'opencode-v2': 'opencode',
  'vscode-copilot': 'github-copilot',
  cursor: 'cursor',
  antigravity: 'antigravity-cli',
};

const source = () => process.env.LEAN_AGENTS_SKILL_SOURCE || skillSource('lean-team');

export const leanTeamCommands = (agents) => [...new Set(agents.map((a) => SKILLS_AGENT[a]).filter(Boolean))].map((agent) => ({
  tool: 'lean-team',
  optional: true,
  desc: `lean-team skill for ${agent}`,
  run: [['npx', '-y', skillsCli(), 'add', source(), '--skill', 'lean-team', '-a', agent, '-g', '-y']],
  filesOnly: true,
  // Per agent (#832): without -a `remove -g` drops the skill for every agent, so --remove-agents must name its own.
  undo: [['npx', '-y', skillsCli(), 'remove', 'lean-team', '-a', agent, '-g', '-y']],
}));

const roles = {
  orchestrator: { agent: 'any', model: 'auto' },
  worker: { agent: 'opencode2', model: 'github-copilot/gpt-6-luna' },
  auditor: { agent: 'antigravity', model: 'gemini-4-neon-high' },
  security: { agent: 'antigravity', model: 'gemini-4-neon-high' },
  po: { agent: 'claude', model: 'opus' },
  orchestratorAlternatives: [
    { agent: 'claude', model: 'opus' },
    { agent: 'antigravity', model: 'gemini-4-neon-high' },
    { agent: 'opencode2', model: 'github-copilot/gpt-6.2-sol' },
  ],
};

export function leanTeamRosterAction(home) {
  return {
    kind: 'json',
    tool: 'lean-team',
    path: path.join(home, '.config', 'lean-agents', 'team.json'),
    edits: Object.entries(roles).map(([name, value]) => ({ path: [name], value, mode: 'setIfAbsent', keepIfChanged: true })),
  };
}
