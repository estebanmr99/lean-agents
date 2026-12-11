// #777: Playwright for terminal coding agents is the pinned `playwright-cli` binary plus the `playwright-cli` skill, not the MCP
// server (spike #494 section 1, owner direction 2026-12-11). The MCP stays for VS Code Copilot and Cursor, and as the opt-in
// `playwright-mcp` tool. `playwright-extension` is unchanged (#843).
import fs from 'node:fs';
import path from 'node:path';
import { PINS, npmSpec, skillsCli } from './pins.mjs';
import { configHome } from './system.mjs';
import { SKILLS_AGENT } from './lean-team.mjs';

export const CLI_TOOL = 'playwright-cli';
export const SKILL = 'playwright-cli';
// The agents whose browser tool is the CLI + skill. The MCP clients (vscode-copilot, cursor) keep the server for `playwright`.
export const CLI_AGENTS = ['claude', 'opencode-v2', 'antigravity'];
// `microsoft/playwright-cli#v0.1.26`: the repo the npm package ships from, at the pin's tag (`0.1.26` plus the `v` its tags
// carry). Not `skillSource`: the pin is an npm package, so it has no skill-source shape. Verified with skills 1.10.1 (2026-12-11).
const SKILL_REPO = 'microsoft/playwright-cli';
const skillRef = `v${PINS[SKILL].version}`;
// The folder the Skills CLI writes for each agent (`-g`), from `skills 1.10.1 add ... -a <id> -g` in a throwaway HOME.
// OpenCode's `-a opencode -g` writes `~/.agents/skills`; with `--home` the adapter instead writes its config folder (below).
const skillDir = (agent) => ({ claude: ['.claude'], 'opencode-v2': ['.agents'], antigravity: ['.gemini', 'config'] }[agent]);

// #777: with `--home`, OpenCode's global folder is `$HOME/.config/opencode` (configHome), or the Skills CLI would write
// OpenCode's skill into `~/.agents/skills`, a folder the agent at this HOME never reads.
const skillRoot = (home, agent) => (agent === 'opencode-v2' ? path.join(configHome(home), 'opencode') : path.join(home, ...skillDir(agent)));

// The first `x.y.z[-pre]` an output prints, or null: what a `--version` row shows (system.mjs probeVersion reads the same shape).
export const regexVersion = (out) => /\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?/.exec(out ?? '')?.[0] ?? null;

// Where the skill file lands: --doctor reads it, and an existing copy decides whether the folder is the user's.
export const skillFile = (home, agent) => path.join(skillRoot(home, agent), 'skills', SKILL, 'SKILL.md');

// #148/#777: the skill folder is ours only if an earlier run recorded it or it was not there before; a folder of the user's own
// with that name is kept and reported, never overwritten or removed. The Skills CLI writes and removes one agent's copy at a
// time (`-a`), so the undo names that agent only and a folder another agent shares is left as it was.
export function skillCommand({ agent, home, prior = [], target = null }) {
  const desc = `${SKILL} skill for ${SKILLS_AGENT[agent]}`;
  const mine = prior.some((c) => c.desc === desc && c.undo?.some((u) => u.includes(SKILL)));
  if (!mine && fs.existsSync(skillFile(home, agent))) {
    console.log(`Kept your existing ${SKILL} skill for ${agent}: lean-agents did not install it and will not remove it.`);
    return null;
  }
  // The run writes into its cwd; `target` names the OpenCode config folder when it is not the default.
  const at = target ? ['cd', target, '&&'] : [];
  return {
    tool: 'playwright',
    agent,
    desc,
    run: [[...at, 'npx', '-y', skillsCli(), 'add', `${SKILL_REPO}#${skillRef}`, '--skill', SKILL, '-a', SKILLS_AGENT[agent], '-g', '-y']],
    filesOnly: true, // #546: the add and its remove only copy skill files; no running OpenCode to wait for
    undo: [['npx', '-y', skillsCli(), 'remove', SKILL, '-a', SKILLS_AGENT[agent], '-g', '-y']],
  };
}

// Global npm install at the pin, planned before the agent steps, with its undo from the start (the same shape as context-mode's).
// A copy the user upgraded since still uninstalls the package they only got from lean. `installed` (recorded in state.json) says
// lean ran it, so --remove-tools takes it out only once no agent that uses it is left.
// Every agent shares one global CLI. `undo` is set only for the run that installs it, so a copy that was already there (the step
// runs without one) is never uninstalled by lean. `source` is the package npm installs; `installed` marks whose record it is,
// and --remove-tools takes it out once no agent that uses it is left.
export const cliCommands = (agents, { present = false } = {}) => (agents.some((a) => CLI_AGENTS.includes(a))
  ? [{ tool: 'playwright', source: SKILL, bin: CLI_TOOL, desc: `install ${CLI_TOOL} ${PINS[SKILL].version}`, installed: true, run: [['npm', 'install', '-g', npmSpec(SKILL)]], ...(present ? {} : { undo: [['npm', 'uninstall', '-g', PINS[SKILL].source]] }) }]
  : []);

// #777 migration: the `playwright` MCP entries an earlier release recorded in a JSON config are removed only while they still
// hold lean's value (fsops.editChanged, through classifyToolEdits); one the user changed stays and is reported. Never a user
// entry, and never the `playwright-mcp` opt-in entry, which is tagged with its own tool.
export function legacyPlaywrightEdits(files, classify) {
  const out = [];
  const seen = new Set();
  for (const f of files.filter((x) => x.kind === 'json')) {
    for (const edit of f.applied ?? []) {
      if (edit.tool !== 'playwright' || edit.mode === 'remove' || !classify.get(f.path)?.revert.has(edit)) continue;
      const key = JSON.stringify([f.path, edit.path]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ file: f.path, path: edit.path });
    }
  }
  return out;
}
