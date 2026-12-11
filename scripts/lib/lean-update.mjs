// The skills that ship in this repo (skills/lean-update, skills/setup-doctor, skills/clean-slate), installed for every selected agent through the Skills CLI.
import { skillSource, skillsCli } from './pins.mjs';

// Skills CLI `-a` name per lean-agents agent.
const SKILLS_AGENT = {
  claude: 'claude-code',
  'opencode-v2': 'opencode',
  'vscode-copilot': 'github-copilot',
  cursor: 'cursor',
  antigravity: 'antigravity-cli',
};

// CI installs the skills from the checkout (LEAN_AGENTS_SKILL_SOURCE) because the pinned release tag does not exist before release.
const source = (name) => process.env.LEAN_AGENTS_SKILL_SOURCE || skillSource(name);

export const leanUpdateCommands = (agents, skills = ['lean-update']) => [...new Set(agents.map((a) => SKILLS_AGENT[a]).filter(Boolean))]
  .flatMap((flag) => skills.map((name) => ({
    tool: name,
    optional: true, // the pinned tag may not exist yet (before a release); the rest of the install still stands
    desc: `${name} skill for ${flag}`,
    run: [['npx', '-y', skillsCli(), 'add', source(name), '--skill', name, '-a', flag, '-g', '-y']],
    filesOnly: true,
    // Per agent (#832): without -a `remove -g` drops the skill for every agent, so --remove-agents must name its own.
    undo: [['npx', '-y', skillsCli(), 'remove', name, '-a', flag, '-g', '-y']],
  })));

export const setupDoctorCommands = (agents) => leanUpdateCommands(agents, ['setup-doctor']);

// #734: the clean-slate skill ships with setup-doctor, from the same pin.
export const cleanSlateCommands = (agents) => leanUpdateCommands(agents, ['clean-slate']);
