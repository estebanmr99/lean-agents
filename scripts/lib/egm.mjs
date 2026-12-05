// Optional Elephant-Goldfish Model plugin for Claude Code; Antigravity remains manual until pinned.
import { PINS } from './pins.mjs';

export function egmCommands(agents) {
  const commands = [];
  if (agents.includes('antigravity')) {
    commands.push({
      tool: 'egm',
      agent: 'antigravity',
      desc: 'EGM for Antigravity: install by hand with `agy plugin install https://github.com/google/elephant-goldfish-model`; lean-agents cannot pin it yet',
      run: [],
      undo: [],
      manual: true,
      optional: true,
    });
  }
  return commands;
}
