// The shared lean-team skill and its per-user, reversible role roster.
import path from 'node:path';
import { configHome } from './system.mjs';
import { skillSource, skillsCli } from './pins.mjs';

const SKILLS_AGENT = {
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
  undo: [['npx', '-y', skillsCli(), 'remove', 'lean-team', '-g', '-y']],
}));

const roles = {
  orchestrator: { agent: 'any', model: 'auto' },
  worker: { agent: 'opencode', model: 'github-copilot/gpt-6-luna' },
  auditor: { agent: 'antigravity-cli', model: 'gemini-4-neon-high' },
  security: { agent: 'antigravity-cli', model: 'gemini-4-neon-high' },
  po: { agent: 'claude-code', model: 'opus' },
  orchestratorAlternatives: [
    { agent: 'claude-code', model: 'opus' },
    { agent: 'antigravity-cli', model: 'gemini-4-neon-high' },
    { agent: 'opencode', model: 'github-copilot/gpt-6.2-sol' },
  ],
};

export function leanTeamRosterAction(home) {
  return {
    kind: 'json',
    tool: 'lean-team',
    path: path.join(configHome(home), 'lean-agents', 'team.json'),
    edits: Object.entries(roles).map(([name, value]) => ({ path: [name], value, mode: 'setIfAbsent', keepIfChanged: true })),
  };
}
