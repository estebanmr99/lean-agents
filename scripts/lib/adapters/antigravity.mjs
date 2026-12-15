// Antigravity CLI (`agy`) adapter. Paths confirmed on agy 1.4.12 in CI.
import fs from 'node:fs';
import path from 'node:path';
import { OWNED_MARK } from '../fsops.mjs';
import { tierFor, modelFor } from '../render.mjs';
import { localServer, customMcpEdits } from './opencode-v2.mjs';
import { envRefs, redactCustomMcp } from '../custom-mcp.mjs';
import { skillSource, skillsCli } from '../pins.mjs';
import { skillCommand, cliTool } from '../playwright-cli.mjs';

const TOOLS = {
  'read-only': ['view_file', 'grep_search', 'find_by_name'],
  'git-read': ['view_file', 'grep_search', 'find_by_name', 'run_command'],
  'read-write': ['view_file', 'grep_search', 'find_by_name', 'run_command', 'write_to_file', 'replace_file_content'],
};
const WEB = ['search_web', 'read_url_content'];

// Documented CLI denies (antigravity.google/docs/permissions): read_url covers web page reads, execute_url browser opens.
const DENY = ['read_url(*)', 'execute_url(*)'];

// Web tools are dropped when other outbound calls are off; an older two-argument call keeps them on.
export function renderAntigravityAgent(agent, profile, web = true) {
  const tier = tierFor(profile, agent.name, agent.tier);
  const tools = [...TOOLS[agent.access], ...(agent.name === 'research' && web ? WEB : [])];
  return [
    '---',
    `# ${OWNED_MARK} (tier: ${tier})`,
    `name: ${agent.name}`,
    `description: ${agent.description}`,
    'subagent: true',
    `model: ${modelFor(profile, tier)?.model ?? 'inherit'}`,
    'tools:',
    ...tools.map((t) => `- ${t}`),
    '---',
    '',
    agent.body,
    '',
  ].join('\n');
}

// #148: a skill folder is ours only if an earlier run recorded it in state.json (prior) or it did not exist before.
// An unmarked folder with the same name is the user's: it is neither overwritten nor removed.
const skills = (home, prior, tool, desc, repo, names) => {
  const mine = names.filter((n) => prior.some((c) => c.desc === desc && c.undo?.some((u) => u.includes(n))) || !fs.existsSync(path.join(home, '.gemini', 'config', 'skills', n)));
  for (const n of names.filter((x) => !mine.includes(x))) console.log(`Kept your existing Antigravity skill "${n}": lean-agents did not install it and will not remove it.`);
  if (!mine.length) return null;
  return {
    tool,
    desc,
    run: [['npx', '-y', skillsCli(), 'add', repo, '--skill', ...mine, '-a', 'antigravity-cli', '-g', '-y']],
    filesOnly: true, // #546: the add and its remove only copy skill files; no running OpenCode to wait for
    // Without -a: `remove -a` keeps ~/.agents/skills while another detected agent may share that folder.
    undo: [['npx', '-y', skillsCli(), 'remove', ...mine, '-g', '-y']],
  };
};

export function antigravityAdapter({ home, core, profile, opts, rules, adhdCommand }) {
  const dir = path.join(home, '.gemini', 'config');
  const tools = opts.tools;
  const actions = [{ kind: 'file', path: path.join(dir, 'rules', 'lean-agents.md'), content: rules }];
  const commands = [];

  for (const agent of core.agents) {
    actions.push({ kind: 'file', path: path.join(dir, 'agents', `${agent.name}.md`), content: renderAntigravityAgent(agent, profile, opts.network.outbound !== 'off') });
  }
  const edits = [];
  // The CLI reads its fine-grained permissions from ~/.gemini/antigravity-cli/settings.json. The file is JSON; one
  // arrayAdd per rule keeps the user's own rules and adds only a missing one.
  // The permissions file goes out after the MCP one, so the server edits stay the first `json` action (tests/opencode-rows-759).
  const settings = path.join(home, '.gemini', 'antigravity-cli', 'settings.json');
  const perms = [];
  if (opts.network?.outbound === 'off') {
    perms.push({ kind: 'json', path: settings, edits: DENY.map((value) => ({ path: ['permissions', 'deny'], value, mode: 'arrayAdd' })) });
  }
  // #777: Antigravity is a terminal agent, so `playwright` is the CLI + skill and writes no server; `playwright-mcp` writes the
  // core `playwright` server. [server in the file, lean tool that writes it], filtered on the tool, as Cursor does.
  for (const [name, owner] of [['serena', 'serena'], ['playwright', 'playwright-mcp']].filter(([, owner]) => tools.includes(owner))) {
    const [command, ...args] = localServer(core, name).command;
    // #873: serena's lean-written 2.7 entry (no dashboard flag) is upgraded in place; an entry the user changed is kept.
    const legacy = name === 'serena' ? [{ command, args: ['-p', '3.13', '--from', '*', 'serena', 'start-mcp-server', '--context', 'ide', '--project-from-cwd'] }] : undefined;
    edits.push(legacy ? { path: ['mcpServers', name], value: { command, args }, mode: 'upgradeIf', legacy, restorePrevious: true, tool: owner }
      : { path: ['mcpServers', name], value: { command, args }, mode: 'setIfAbsent', tool: owner });
  }
  // #730: the CLI's mcp_config.json entry shape: command and args as strings, `${VAR}` env refs.
  edits.push(...customMcpEdits(['mcpServers'], opts.customMcp, (s) => {
    const r = envRefs(s, (name) => `\${${name}}`);
    return { command: r.command, args: r.args, env: r.env };
  }));
  // `customMcp`: the team servers this install declared, recorded in state.json for --doctor.
  if (edits.length) actions.push({ kind: 'json', path: path.join(dir, 'mcp_config.json'), edits, ...(opts.customMcp?.length && { customMcp: redactCustomMcp(opts.customMcp) }) });
  actions.push(...perms);

  if (tools.includes('rtk')) {
    commands.push({ tool: 'rtk', desc: 'RTK rules file for Antigravity', run: [['rtk', 'init', '-g', '--agent', 'antigravity']], undo: [['rtk', 'init', '-g', '--agent', 'antigravity', '--uninstall']] });
  }
  if (tools.includes('context-mode')) {
    // Context Mode 2.2.11 has no antigravity id in AGENT_IDS and dropped its Antigravity plugin (2.1.4).
    console.log('Context Mode has no Antigravity agent id in v2.2.11 and no v2 Antigravity setup: MCP entry skipped, not guessed. Check `context-mode setup --list` for support.');
  }
  const pwTool = cliTool(tools, ['antigravity']); // #843: playwright-extension uses the same CLI + skill
  if (pwTool) {
    const c = skillCommand({ agent: 'antigravity', home, prior: opts.prior ?? [], tool: pwTool });
    if (c) commands.push(c);
  }
  if (tools.includes('caveman')) {
    const c = skills(home, opts.prior ?? [], 'caveman', 'Caveman skills for Antigravity', skillSource('caveman'), ['caveman', 'caveman-compress', 'caveman-stats']);
    if (c) commands.push(c);
  }
  if (tools.includes('i-have-adhd')) {
    const c = skills(home, opts.prior ?? [], 'i-have-adhd', 'i-have-adhd skill for Antigravity', skillSource('i-have-adhd'), ['i-have-adhd']);
    // adhdCommand rewrites every i-have-adhd copy, so it must not run over a kept user skill.
    if (c) commands.push(c, adhdCommand);
  }
  return { actions, commands };
}
