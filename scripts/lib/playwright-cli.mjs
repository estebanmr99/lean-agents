// #777: Playwright for terminal coding agents is the pinned `playwright-cli` binary plus the `playwright-cli` skill, not the MCP
// server (spike #494 section 1, owner direction 2026-12-11). #876: VS Code Copilot and Cursor get the CLI + skill too. #923 (2.9.0):
// lean writes no Playwright MCP server anymore; `--update` takes out the entries earlier releases wrote (migratePlaywrightMcp).
// `playwright-extension` is the same CLI + skill for EXT_AGENTS (#843).
import fs from 'node:fs';
import path from 'node:path';
import { classifyToolEdits, revertToolEdits } from './fsops.mjs';
import { PINS, npmSpec, skillSource, skillsCli } from './pins.mjs';
import { SKILLS_AGENT } from './lean-team.mjs';
import { isPlaywrightMcpEntry, mcpEditOwner } from './remove-edits.mjs';
import { configHome } from './system.mjs';

export const CLI_TOOL = 'playwright-cli';
export const SKILL = 'playwright-cli';
// The agents whose browser tool is the CLI + skill: every agent since #876.
export const CLI_AGENTS = ['claude', 'opencode-v2', 'antigravity', 'vscode-copilot', 'cursor'];
// #843: Claude Code and Antigravity reach the signed-in Chrome with the same CLI + skill (`playwright-cli attach --extension=chrome`);
// #923: OpenCode too. VS Code Copilot and Cursor get no extension tool (a note says so).
// The records carry `playwright` when it is selected, else `playwright-extension`, so each tool removes only what it installed.
export const EXT_AGENTS = ['claude', 'antigravity', 'opencode-v2'];
export const cliTool = (tools, agents) => (tools.includes('playwright') ? 'playwright' : tools.includes('playwright-extension') && agents.some((a) => EXT_AGENTS.includes(a)) ? 'playwright-extension' : null);
// #777: the npm package the CLI pin installs; --remove-tools uninstalls it by this name.
export const PACKAGE = PINS[SKILL].source;
// The folder the Skills CLI writes for each agent's `-a <id> -g`: `skills 1.10.1 add ... -g` in a throwaway HOME (2026-12-11).
// OpenCode marks its copy `always` and so writes the shared `~/.agents/skills`, the folder its V1 and V2 read
// (docs/compatibility.md); Claude Code and Antigravity get their own. #876: `-a github-copilot -g` and `-a cursor -g` write the
// shared `~/.agents/skills` too (skills 1.11.0 in a throwaway HOME, 2026-12-23, and its definitions.ts), which GitHub Copilot,
// VS Code's Local sessions and Cursor read (docs/compatibility.md, sources checked 2026-12-24).
const skillDir = (agent) => ({ claude: ['.claude'], 'opencode-v2': ['.agents'], antigravity: ['.gemini', 'config'], 'vscode-copilot': ['.agents'], cursor: ['.agents'] }[agent]);
const skillRoot = (home, agent) => path.join(home, ...skillDir(agent));

// The first `x.y.z[-pre]` an output prints, or null: what a `--version` row shows (system.mjs probeVersion reads the same shape).
export const regexVersion = (out) => /\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?/.exec(out ?? '')?.[0] ?? null;

// Where the skill file lands: --doctor reads it, and an existing copy decides whether the folder is the user's.
export const skillFile = (home, agent) => path.join(skillRoot(home, agent), 'skills', SKILL, 'SKILL.md');
// #876: the CLI agents whose copy is the same folder (OpenCode, VS Code and Cursor share `~/.agents/skills`).
export const sharesSkill = (a, b) => a !== b && CLI_AGENTS.includes(a) && CLI_AGENTS.includes(b) && skillDir(a).join('/') === skillDir(b).join('/');
const DESC_AGENT = Object.fromEntries(Object.entries(SKILLS_AGENT).map(([a, id]) => [`${SKILL} skill for ${id}`, a]));
// The agent a skill record is for: its `agent`, or the one its desc names.
export const skillAgent = (c) => c?.agent ?? DESC_AGENT[c?.desc];

// #876: `skills remove <skill> -a <id> -g` (1.11.0, src/commands/remove.ts) also deletes the copy in the agent's own
// `globalSkillsDir`, whoever wrote it, and an agent-less remove does so for every agent, so lean never runs one (pwAgentless).
// lean's copy for these ids is the shared ~/.agents/skills one, so a copy in their own folder is the user's (a link into lean's
// copy is lean's). OpenCode's folder follows XDG_CONFIG_HOME, as the CLI's does (the run hands it configHome).
const OWN_DIRS = { 'github-copilot': (h) => path.join(h, '.copilot', 'skills'), cursor: (h) => path.join(h, '.cursor', 'skills'), opencode: (h) => path.join(configHome(h), 'opencode', 'skills') };
const realDir = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const userCopy = (home, id) => {
  const dir = path.join(OWN_DIRS[id](home), SKILL);
  try { fs.lstatSync(dir); } catch { return null; }
  const lean = new Set(CLI_AGENTS.map((a) => realDir(path.dirname(skillFile(home, a)))).filter(Boolean));
  return lean.has(realDir(dir)) ? null : dir;
};
const pwRemove = (argv) => argv.includes('remove') && argv.includes(SKILL);
// A playwright-cli `skills remove` with no `-a`: it reaches every agent's folder, so it is never run.
export const pwAgentless = (argv) => pwRemove(argv) && !argv.includes('-a');
// The user copy a per-agent playwright-cli `skills remove` argv would delete, in its `-a` agent's own folder.
export function userCopiesHit(home, argv) {
  if (!pwRemove(argv)) return [];
  const id = argv[argv.indexOf('-a') + 1];
  return OWN_DIRS[id] ? [userCopy(home, id)].filter(Boolean) : [];
}
// #876: per-agent removes leave the shared ~/.agents/skills copy while an agent with its own folder still holds one (skills
// 1.11.0, real runs 2026-12-24), so the skill undos for Claude Code and Antigravity run before the shared ones. Every other
// record keeps its place.
const ownPw = (c) => c.desc?.startsWith(`${SKILL} skill for `) && skillDir(skillAgent(c))?.[0] !== '.agents';
export const pwUndoOrder = (list) => [...list.filter(ownPw), ...list.filter((c) => !ownPw(c))];

// #148/#777: the skill folder is ours only if an earlier run recorded it or it was not there before; a folder of the user's own
// with that name is kept and reported, never overwritten or removed. The Skills CLI writes and removes one agent's copy at a
// time (`-a`), so the undo names that agent only, as lean-team's does (#832). Every undo keeps the `-a` (#876: an
// agent-less remove reaches every agent's folder); the shared `~/.agents/skills` copy goes with the last one (pwUndoOrder).
export function skillCommand({ agent, home, prior = [], tool = 'playwright' }) {
  const desc = `${SKILL} skill for ${SKILLS_AGENT[agent]}`;
  // A copy an earlier run installed for an agent sharing this folder is lean's too (#876: OpenCode, then VS Code).
  const mine = prior.some((c) => (c.desc === desc || sharesSkill(skillAgent(c), agent)) && c.undo?.some((u) => u.includes(SKILL)));
  if (!mine && fs.existsSync(skillFile(home, agent))) {
    console.log(`Kept your existing ${SKILL} skill for ${agent}: lean-agents did not install it and will not remove it.`);
    return null;
  }
  return {
    tool,
    agent,
    desc,
    // The Skills CLI writes the agent's own `-g` folder from any cwd, so no `cd` step is needed (and none can be spawned).
    run: [['npx', '-y', skillsCli(), 'add', skillSource(SKILL), '--skill', SKILL, '-a', SKILLS_AGENT[agent], '-g', '-y']],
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
// `prefix` is the global npm prefix the install uses, so the undo uninstalls from it even after `nvm use` or a prefix change.
export const cliCommands = (agents, { present = false, prefix = null, tool = 'playwright' } = {}) => (agents.some((a) => CLI_AGENTS.includes(a))
  ? [{ tool, source: PACKAGE, bin: CLI_TOOL, desc: `install ${CLI_TOOL} ${PINS[SKILL].version}`, installed: true, run: [['npm', 'install', '-g', npmSpec(SKILL)]], ...(present ? {} : { undo: [['npm', 'uninstall', '-g', ...(prefix ? ['--prefix', prefix] : []), PACKAGE]] }) }]
  : []);

// #777 migration, step 1: the Playwright MCP entries an earlier release recorded in a JSON config (#923: `playwright` and
// `playwright-extension`, whichever tool wrote them), when they still hold lean's value (fsops.editChanged, through
// classifyToolEdits). One the user changed stays and is reported; one lean never recorded is never matched. 2.6.0 recorded the
// edit without a `tool` tag, so its owner is read from the path (remove-edits.mjs mcpEditOwner). State keeps no `agent` on a
// file record, so the caller names the CLI agents' config files. #876 adds VS Code's user mcp.json (stable and Insiders), the
// Copilot harness mcp-config.json and Cursor's user ~/.cursor/mcp.json, whose `playwright` entry 2.7/2.8 tagged `playwright-mcp`.
// A repo's .vscode/mcp.json, .mcp.json or .cursor/mcp.json (`--project`, its own state) is never matched: #923 writes no server
// there, and one 2.8 wrote stays until `--project <repo> --uninstall` or the user removes it.
// VS Code's and Cursor's files move only when that agent is selected in this run, so an earlier agent's leftover stays as it was.
export const CLI_CONFIG = [/[\\/]opencode[\\/]opencode\.jsonc$/, /[\\/]\.gemini[\\/]config[\\/]mcp_config\.json$/];
const VSCODE_CONFIG = [/[\\/]Code( - Insiders)?[\\/]User[\\/]mcp\.json$/, /[\\/]mcp-config\.json$/];
const cliConfig = (fp, home, agents) => CLI_CONFIG.some((re) => re.test(fp))
  || (agents.includes('vscode-copilot') && VSCODE_CONFIG.some((re) => re.test(fp)))
  || (agents.includes('cursor') && home != null && path.resolve(fp) === path.resolve(home, '.cursor', 'mcp.json'));
export function legacyPlaywrightEdits(files, classify) {
  const out = [];
  const seen = new Set();
  for (const f of files.filter((x) => x.kind === 'json')) {
    for (const edit of f.applied ?? []) {
      if (!isPlaywrightMcpEntry(edit) || !classify.get(f.path)?.revert.has(edit)) continue;
      const key = JSON.stringify([f.path, edit.path]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ file: f.path, path: edit.path });
    }
  }
  return out;
}

// #777 migration, step 2 (--update): take those entries out of the CLI agents' config files, with the same revert --remove-tools
// uses. Returns the state's file records as the run leaves them, the files changed and the kept message for each file whose entry
// is the user's. A dry run only reads: it reverts into the returned records, never the disk.
export function migratePlaywrightMcp({ files, read, revert, dryRun = false, home = null, agents = [] }) {
  const chains = new Map();
  for (const f of files.filter((x) => x.kind === 'json' && cliConfig(x.path, home, agents))) chains.set(f.path, [...(chains.get(f.path) ?? []), f]);
  if (!chains.size) return { files, gone: [], kept: [] };
  const classify = new Map([...chains].map(([fp, chain]) => [fp, classifyToolEdits(chain, read(fp), ['playwright-mcp'], { toolOf: mcpEditOwner })]));
  const legacy = legacyPlaywrightEdits([...chains.values()].flat(), classify);
  let next = files;
  for (const fp of new Set(legacy.map((e) => e.file))) {
    const r = revert(next, fp);
    next = r.entries.filter((f) => !(f.kind === 'json' && !(f.applied ?? []).length));
  }
  const gone = [...new Set(legacy.map((e) => e.file))];
  const kept = [...classify].filter(([, c]) => c.keptTools.has('playwright-mcp')).map(([fp]) => fp);
  // An entry the user changed stays theirs: --uninstall keeps it while it differs from lean's value (fsops keepIfChanged). Tagged
  // or not: VS Code's and Cursor's 2.7/2.8 entries carry `tool: 'playwright-mcp'`. An unchanged one is still removed.
  const keep = (f) => (kept.includes(f.path) ? { ...f, applied: f.applied?.map((e) => (isPlaywrightMcpEntry(e) ? { ...e, keepIfChanged: true } : e)) } : f);
  return { files: next.map(keep), gone, kept };
}
