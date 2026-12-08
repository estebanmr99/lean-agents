// Optional Elephant-Goldfish Model plugin for Claude Code; Antigravity remains manual until pinned.
import { PINS } from './pins.mjs';

export function egmCommands(agents) {
  const commands = [];
  if (agents.includes('antigravity')) {
    const { source, version } = PINS.egm;
    commands.push({
      tool: 'egm',
      agent: 'antigravity',
      desc: `EGM for Antigravity: install by hand with \`agy plugin install https://github.com/${source}\` (pinned ${version}; a plain install gets the latest because agy plugin install has no ref/tag flag)`,
      run: [],
      undo: [],
      manual: true,
      optional: true,
    });
  }
  return commands;
}
