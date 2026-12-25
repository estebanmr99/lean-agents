// Cursor adapter (IDE and the `agent` CLI). Cursor keeps user rules in its settings UI only,
// so global rules are not written here; `--project` puts them in the repo's AGENTS.md.
import path from 'node:path';
import { OWNED_MARK } from '../fsops.mjs';
import { CAVEMAN_SKILLS } from '../pins.mjs';
import { localServer, localLegacy, mcpEdit } from './opencode-v2.mjs';
import { hasProxy } from '../network.mjs';
import { skillSource, skillsCli } from '../pins.mjs';
import { skillCommand } from '../playwright-cli.mjs';

// Model IDs differ from every profile, so subagents inherit the chat model.
export function renderCursorAgent(agent) {
  return [
    '---',
    `# ${OWNED_MARK} (tier: ${agent.tier})`,
    `name: ${agent.name}`,
    `description: ${agent.description}`,
    'model: inherit',
    `readonly: ${agent.access !== 'read-write'}`,
    '---',
    '',
    agent.body,
    '',
  ].join('\n');
}

// `mcpServers` entries for a Cursor mcp.json, user or project. #876: `playwright` is the CLI + skill here too; only the opt-in
// `playwright-mcp` writes the `playwright` server, except in a `--project` repo file (`project: true`), which runs no commands.
// Context Mode has no id in its AGENT_IDS for Cursor (2.2.11), and a server without --agent fails every ctx_* call, so it is
// left out and reported instead of writing a broken entry.
export function cursorServers(core, tools, { project = false } = {}) {
  // [server in the file, lean tool that writes it]
  return [['serena', 'serena'], ['playwright', 'playwright-mcp'], ['playwright-extension', 'playwright-extension']]
    .filter(([server, tool]) => tools.includes(tool) || ((server !== 'playwright' || project) && tools.includes(server)))
    .map(([name, tool]) => mcpEdit(['mcpServers', name], ([command, ...args]) => ({ command, args }), localServer(core, name).command, localLegacy(core, name), false, core, tool));
}

const skills = (tool, desc, repo, names) => ({
  tool,
  desc,
  run: [['npx', '-y', skillsCli(), 'add', repo, '--skill', ...names, '-a', 'cursor', '-g', '-y']],
  filesOnly: true, // #546: the add and its remove only copy skill files; no running OpenCode to wait for
  // Without -a: `remove -a` keeps ~/.agents/skills while another detected agent may share that folder.
  undo: [['npx', '-y', skillsCli(), 'remove', ...names, '-g', '-y']],
});

export function cursorAdapter({ home, core, opts, adhdCommand }) {
  const dir = path.join(home, '.cursor');
  const tools = opts.tools;
  const actions = core.agents.map((agent) => ({ kind: 'file', path: path.join(dir, 'agents', `${agent.name}.md`), content: renderCursorAgent(agent) }));
  const commands = [];
  const edits = cursorServers(core, tools);
  if (edits.length) actions.push({ kind: 'json', path: path.join(dir, 'mcp.json'), edits });
  // #876: the pinned playwright-cli skill, as for the terminal agents (the CLI itself is planned once in lean.mjs).
  const pw = tools.includes('playwright') ? skillCommand({ agent: 'cursor', home, prior: opts.prior ?? [] }) : null;
  if (pw) commands.push(pw);
  if (tools.includes('context-mode')) {
    console.log('Context Mode has no Cursor agent id in v2.2.11 (the ids lean-agents uses: claude-code, codex, gemini, qwen, copilot-cli, vscode, kiro, zcode, pi, opencode): its MCP entry is skipped, not guessed. Use another MCP client for Context Mode.');
  }
  // Proxies such as Zscaler break the agent's HTTP/2 stream (#25). Only the flag is written, never a proxy value.
  if (hasProxy()) actions.push({ kind: 'json', path: path.join(dir, 'cli-config.json'), edits: [{ path: ['network', 'useHttp1ForAgent'], value: true, mode: 'setIfAbsent' }] });

  if (tools.includes('rtk')) {
    commands.push({ tool: 'rtk', desc: 'RTK hook for Cursor', run: [['rtk', 'init', '-g', '--agent', 'cursor']], undo: [['rtk', 'init', '-g', '--agent', 'cursor', '--uninstall']] });
  }
  if (tools.includes('caveman')) {
    commands.push(skills('caveman', 'Caveman skills for Cursor', skillSource('caveman'), CAVEMAN_SKILLS));
  }
  if (tools.includes('i-have-adhd')) {
    commands.push(skills('i-have-adhd', 'i-have-adhd skill for Cursor', skillSource('i-have-adhd'), ['i-have-adhd']), adhdCommand);
  }
  return { actions, commands };
}
