// Claude Code adapter. Files only under ~/.claude; MCP servers and plugins go through
// the `claude` CLI so ~/.claude.json (which holds auth) is never edited directly.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import { OWNED_MARK, isLegacy } from '../fsops.mjs';
import { quiet } from '../system.mjs';
import { tierFor, modelFor } from '../render.mjs';
import { privacyOf, updaterMode } from '../network.mjs';
import { CAVEMAN_SKILLS, marketplaceSource, skillSource, skillsCli } from '../pins.mjs';
import { skillCommand, cliTool } from '../playwright-cli.mjs';
import { contextModeCommand } from '../context-mode.mjs';
import { mcpServers } from '../inventory.mjs';
import { redactCustomMcp } from '../custom-mcp.mjs';
import { withContext } from '../serena.mjs';

// Also the key of its record in state.json: removing the entry replaces that record (empty undo), so --uninstall does not remove it twice.
const CTX_MCP = 'Context Mode MCP server (user scope)';
// #777: the record --update looks for before it removes the MCP server the CLI + skill replace (2.6.0 tagged it `playwright`,
// 2.7/2.8 `playwright-mcp`; #923: 2.9.0 adds none).
const PW_MCP = 'playwright MCP server (user scope)';
const KEPT_CLAUDE_MCP = 'Kept your existing Playwright MCP server in Claude Code: lean-agents did not add it and will not remove it. `claude mcp remove --scope user playwright` if you want the CLI + skill alone.';
// #923: the exact Args lines of every `claude mcp add ... playwright -- npx ...` lean shipped (git history of core/mcp.json and
// core/pins.json): unpinned `@latest`, then each pinned version with and without `--headless`. Claude Code never got the
// extension server. Kept after the pin left core/pins.json; any other launch (another pin, an extra flag) is the user's.
const PW_PINS = ['0.0.83', '0.0.85', '0.0.86', '0.0.87'];
export const LEAN_PW_ARGS = ['-y @playwright/mcp@latest', ...PW_PINS.flatMap((v) => [`-y @playwright/mcp@${v}`, `-y @playwright/mcp@${v} --headless`])];
export const leanPlaywrightMcp = (out) => (out ?? '').split(/\r?\n/).some((l) => {
  const m = /^\s*Args:\s*(.*?)\s*$/.exec(l);
  return Boolean(m) && LEAN_PW_ARGS.includes(m[1]);
});
const TOOLS = {
  'read-only': 'Read, Grep, Glob',
  'git-read': 'Read, Grep, Glob, Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git status:*)',
  'read-write': null,
};

// Web tools are dropped when other outbound calls are off; an older two-argument call keeps them on.
export function renderClaudeAgent(agent, profile, web = true) {
  const tier = tierFor(profile, agent.name, agent.tier);
  const model = modelFor(profile, tier)?.model ?? 'inherit';
  let tools = TOOLS[agent.access];
  if (agent.name === 'research' && tools && web) tools += ', WebFetch, WebSearch';
  const lines = [
    '---',
    `# ${OWNED_MARK} (tier: ${tier})`,
    `name: ${agent.name}`,
    `description: ${agent.description}`,
    `model: ${model}`,
  ];
  if (tools) lines.push(`tools: ${tools}`);
  // A read-write agent inherits every tool, MCP included. With outbound off, documented `disallowedTools` drops the two
  // web tools and keeps the rest (code.claude.com/docs/en/sub-agents), so the other tools the user configured survive.
  if (!tools && !web) lines.push('disallowedTools: WebFetch, WebSearch');
  lines.push('---', '', agent.body, '');
  return lines.join('\n');
}

// JSON key paths the `claude plugin` commands write: doctor ignores them when telling the user's edits from ours (#492).
// Only the exact values those commands write count; any other value stays an edit in the hash.
const pluginKeys = (id, repo) => [
  { path: ['enabledPlugins', id], value: true },
  { path: ['extraKnownMarketplaces', id.split('@')[1]], repo: repo.replace(/#.*$/, ''), ref: repo.includes('#') ? repo.slice(repo.indexOf('#') + 1) || null : null },
];
const pluginRepo = (repo) => repo.replace(/#.*$/, '');
// The ref of our own marketplace entry when the pin moves (#546): `claude plugin marketplace add` refuses a repo whose
// extraKnownMarketplaces entry names another ref. Only an entry with our repo is touched; another repo is the user's.
function marketplaceMove(dir, name, repo) {
  const file = path.join(dir, 'settings.json');
  let src;
  try {
    src = parse(fs.readFileSync(file, 'utf8'), [], { allowTrailingComma: true })?.extraKnownMarketplaces?.[name]?.source;
  } catch (e) { return e.code === 'ENOENT' ? { missing: true } : {}; }
  if (!src || typeof src !== 'object') return { missing: true };
  const shown = src.repo ?? src.url;
  if (shown !== pluginRepo(repo)) {
    return { warning: `! ${name} marketplace entry in ${file} points at ${shown ?? 'another source'}, not ${pluginRepo(repo)}: left as it is; change it or remove it by hand.` };
  }
  const ref = repo.slice(repo.indexOf('#') + 1);
  // Move our own repo entry when its ref is missing/null (e.g. an older unpinned install) or points at another ref.
  if (src.ref === ref) return {};
  if (src.ref != null && typeof src.ref !== 'string') return {};
  return { edit: { path: ['extraKnownMarketplaces', name, 'source', 'ref'], value: ref, mode: 'set', marketplace: name, keepIfChanged: true } };
}

export function claudeAdapter({ home, core, profile, opts, rulesPath, adhdCommand }) {
  const dir = path.join(home, '.claude');
  const actions = [];
  const commands = [];
  const warnings = [];
  const tools = opts.tools;

  actions.push({ kind: 'block', path: path.join(dir, 'CLAUDE.md'), body: `@${rulesPath}` });
  for (const agent of core.agents) {
    actions.push({ kind: 'file', path: path.join(dir, 'agents', `${agent.name}.md`), content: renderClaudeAgent(agent, profile, opts.network.outbound !== 'off') });
  }

  const env = { BASH_MAX_OUTPUT_LENGTH: '15000', CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '80' };
  const edits = Object.entries(env).map(([k, v]) => ({ path: ['env', k], value: v, mode: 'setIfAbsent' }));
  edits.unshift({ path: ['model'], value: profile?.main_model ?? 'sonnet', mode: 'setIfAbsent' });
  const net = opts.network;
  if (net.outbound === 'off') {
    // Documented `permissions.deny` (code.claude.com/docs/en/permissions): a bare tool name removes the tool, and the
    // rule reaches subagents too, the session's read-write ones included. One arrayAdd per name adds only a missing one.
    for (const t of ['WebFetch', 'WebSearch']) edits.push({ path: ['permissions', 'deny'], value: t, mode: 'arrayAdd' });
  }
  const off = [
    ...(net.telemetry === 'off' ? ['DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING'] : []),
    ...(net.outbound === 'off' ? ['DISABLE_BUG_COMMAND'] : []),
    // Also stops updates and telemetry, so only when every category is off.
    ...(privacyOf(net) === 'strict' ? ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] : []),
    ...(net.telemetry === 'off' ? ['DO_NOT_TRACK'] : []),
  ];
  for (const k of off) edits.push({ path: ['env', k], value: '1', mode: 'set' });
  // Managed installs update through --update: off unless the user already chose a value (network off forces it).
  // A DISABLE_AUTOUPDATER already in the environment is the user's own choice, so it is respected too.
  const updater = updaterMode(opts);
  if (updater && !(updater === 'setIfAbsent' && (opts.env ?? process.env).DISABLE_AUTOUPDATER !== undefined)) edits.push({ path: ['env', 'DISABLE_AUTOUPDATER'], value: '1', mode: updater });
  const pluginWrites = [];
  // `customMcp`: the team servers this install declared, recorded in state.json for --doctor (settings.json itself carries
  // none, the CLI owns ~/.claude.json). An action record is the only one --no-exec also saves.
  const settingsAction = { kind: 'json', path: path.join(dir, 'settings.json'), edits, ...(opts.customMcp?.length && { customMcp: redactCustomMcp(opts.customMcp) }) };
  actions.push(settingsAction);

  // Before `marketplace add`: move our own entry to the new pin, then refresh the marketplace and the plugin (#546).
  const addPlugin = (tool, desc, repo, id) => {
    const name = id.split('@')[1];
    const move = marketplaceMove(dir, name, repo);
    if (move.edit) settingsAction.edits.push(move.edit);
    // A fresh install records the entry we are about to add, so --uninstall removes it (another repo is the user's).
    else if (move.missing) settingsAction.edits.push({ path: ['extraKnownMarketplaces', name], value: { source: { source: 'github', repo: pluginRepo(repo), ref: repo.slice(repo.indexOf('#') + 1) } }, mode: 'setIfAbsent' });
    if (move.warning) warnings.push(move.warning);
    const installed = (opts.prior ?? []).some((c) => c.ok && (c.desc === desc
      || (c.run ?? []).some((a) => a[0] === 'claude' && a[1] === 'plugin' && (a[2] === 'install' || a[2] === 'update') && a[3] === id)));
    const run = [['claude', 'plugin', 'marketplace', 'add', repo]];
    if (installed && move.edit) run.push(['claude', 'plugin', 'marketplace', 'update', name], ['claude', 'plugin', 'update', id]);
    else run.push(['claude', 'plugin', 'install', id]);
    commands.push({ tool, desc, run, undo: [['claude', 'plugin', 'uninstall', id]] });
    return move;
  };

  if (tools.includes('rtk')) {
    commands.push({ tool: 'rtk', desc: 'RTK hook for Claude Code', run: [['rtk', 'init', '-g', '--auto-patch']], undo: [['rtk', 'init', '-g', '--uninstall']] });
  }
  if (tools.includes('context-mode') && opts.toolNode) {
    // The plugin starts its server with the first `node` on PATH, so on an old Node it registers the absolute server instead (hooks and skills are lost).
    const add = ['claude', 'mcp', 'add', '--scope', 'user', 'context-mode', '--', ...contextModeCommand(core.mcp['context-mode'].command, 'claude-code')];
    const remove = ['claude', 'mcp', 'remove', '--scope', 'user', 'context-mode'];
    const entry = mcpServers(path.join(home, '.claude.json'), ['mcpServers']).find((s) => s.name === 'context-mode');
    if (!entry) {
      commands.push({ tool: 'context-mode', desc: CTX_MCP, run: [add], undo: [remove], skipIfOutput: { cmd: ['claude', 'mcp', 'get', 'context-mode'], ok: true } });
    } else if (entry.command.includes('--agent')) {
      // Already rewritten by this version: nothing to plan.
    } else if (isLegacy(entry.command, core.mcp['context-mode'].legacy)) {
      // An entry lean-agents wrote before --agent existed: replace it so ctx_* calls resolve the project.
      commands.push({ tool: 'context-mode', desc: CTX_MCP, run: [remove, add], undo: [remove] });
    } else {
      console.log('Kept your existing Context Mode MCP entry: it has different args. Add --agent claude-code to it, or remove it and run lean-agents --update.');
    }
  } else if (tools.includes('context-mode')) {
    // An earlier run on an old Node registered the absolute MCP server; the plugin runs its own, so lean-agents removes the one it added.
    if ((opts.prior ?? []).some((c) => c.desc === CTX_MCP && c.undo?.length)) {
      commands.push({ tool: 'context-mode', desc: CTX_MCP, run: [['claude', 'mcp', 'remove', '--scope', 'user', 'context-mode']], undo: [] });
    }
    const repo = marketplaceSource('context-mode-plugin');
    addPlugin('context-mode', 'Context Mode plugin', repo, 'context-mode@context-mode');
    pluginWrites.push(...pluginKeys('context-mode@context-mode', repo));
  }
  if (tools.includes('egm')) {
    const repo = marketplaceSource('egm');
    const move = addPlugin('egm', 'Elephant-Goldfish Model plugin for Claude Code', repo, 'egm@egm');
    if (!move.warning) commands.at(-1).undo.push(['claude', 'plugin', 'marketplace', 'remove', 'egm']);
    pluginWrites.push(...pluginKeys('egm@egm', repo));
  }
  if (tools.includes('ponytail')) {
    const repo = marketplaceSource('ponytail-plugin');
    addPlugin('ponytail', 'Ponytail plugin', repo, 'ponytail@ponytail');
    pluginWrites.push(...pluginKeys('ponytail@ponytail', repo));
  }
  if (tools.includes('i-have-adhd')) {
    const repo = marketplaceSource('i-have-adhd');
    addPlugin('i-have-adhd', 'i-have-adhd plugin', repo, 'i-have-adhd@i-have-adhd');
    commands.push(adhdCommand);
    pluginWrites.push(...pluginKeys('i-have-adhd@i-have-adhd', repo));
    // i-have-adhd's hooks only test that the flag exists; the mark lets the engine take it back when always-on is turned off.
    if (opts.adhdAlways) actions.push({ kind: 'file', tool: 'i-have-adhd', path: path.join(dir, '.i-have-adhd-always'), content: `# ${OWNED_MARK}\n` });
  }
  if (tools.includes('serena')) {
    const server = core.mcp.serena;
    const cmd = withContext(server.command, server.context['claude-code']);
    const remove = ['claude', 'mcp', 'remove', '--scope', 'user', 'serena'];
    const add = ['claude', 'mcp', 'add', '--scope', 'user', 'serena', '--', ...cmd];
    const desc = 'serena MCP server (user scope)';
    const entry = mcpServers(path.join(home, '.claude.json'), ['mcpServers']).find((s) => s.name === 'serena');
    // #873: state records keep no `run`, so "lean wrote it" = a recorded serena step plus a launch an earlier release added:
    // #919 lists them as `legacy` (the 2.7 and 2.8 uvx launches, any pinned ref), matched whole.
    const recorded = (opts.prior ?? []).some((c) => c.ok && c.desc === desc);
    const legacy = (server.legacy ?? []).map((c) => withContext(c, server.context['claude-code']));
    if (!entry || JSON.stringify(entry.command) === JSON.stringify(cmd)) {
      // No entry, or already the new launch: `claude mcp get` answers then, so today's add is skipped.
      commands.push({ tool: 'serena', desc, run: [add], undo: [remove], skipIfOutput: { cmd: ['claude', 'mcp', 'get', 'serena'], ok: true } });
    } else if (recorded && isLegacy(entry.command, legacy)) {
      // lean added it in an earlier release and the user did not change it: replace it, so --update moves it to the new launch.
      commands.push({ tool: 'serena', desc, run: [remove, add], undo: [remove] });
    } else {
      // With --json, main() points console.log at stderr, so this line never lands in the JSON on stdout (#893).
      console.log('Kept your existing Serena MCP entry: it was not added by lean-agents, or you changed it.');
    }
  }
  // #730: Claude Code keeps user-scope MCP servers in ~/.claude.json, which holds auth and is never edited directly, so a
  // team server goes through the CLI (code.claude.com/docs/en/mcp). add-json is in the pinned 2.1.332 (docs/compatibility.md).
  // A server an earlier run added is removed first, so --update moves it to the changed args (add-json alone would be
  // skipped by `claude mcp get`). The record keeps the declared names in state.json for --doctor.
  for (const s of opts.customMcp ?? []) {
    const remove = ['claude', 'mcp', 'remove', '--scope', 'user', s.name];
    const add = ['claude', 'mcp', 'add-json', '--scope', 'user', s.name, JSON.stringify({ type: 'stdio', command: s.command, args: s.args, env: s.env })];
    // A step that was skipped last time (its skipIfOutput answered) is recorded from its plan alone, so the undo argv is
    // what names it; state.json keeps no `run` (lean.mjs).
    const recorded = (opts.prior ?? []).some((c) => c.ok && c.desc === `custom MCP ${s.name} (user scope)`
      && (c.undo ?? []).some((a) => JSON.stringify(a) === JSON.stringify(remove)));
    // A declared server comes from the file, not from `--tools`, so no `tool` tag: --remove-tools does not offer it and
    // `claude mcp remove` rejects an unknown name. Edit the file, then --update. `customMcp` marks the record so the
    // untagged-desc fallback of --remove-tools never matches it ("serena" inside "serena.team", or a server named "egm").
    const label = { customMcp: s.name };
    commands.push(recorded
      ? { ...label, desc: `custom MCP ${s.name} (user scope)`, refresh: [remove], run: [add], undo: [remove] }
      : { ...label, desc: `custom MCP ${s.name} (user scope)`, run: [add], undo: [remove], skipIfOutput: { cmd: ['claude', 'mcp', 'get', s.name], ok: true } });
  }
  if (tools.includes('caveman')) {
    commands.push({
      tool: 'caveman',
      desc: 'Caveman skills for Claude Code',
      run: [['npx', '-y', skillsCli(), 'add', skillSource('caveman'), '--skill', ...CAVEMAN_SKILLS, '-a', 'claude-code', '-g', '-y']],
      filesOnly: true, // #546: the add and its remove only copy skill files; no running OpenCode to wait for
      undo: [['npx', '-y', skillsCli(), 'remove', ...CAVEMAN_SKILLS, '-a', 'claude-code', '-g', '-y']],
    });
  }
  // #777: the CLI + skill replace the MCP server, so a `playwright` server an earlier run added is removed on --update, before
  // the skill step. The removal runs only while it still holds lean's command (`onlyIfOutput`); any other `playwright` server is
  // the user's and stays (lean never edits ~/.claude.json directly). Its undo is empty: the server was lean's, and --uninstall
  // must not touch a user's or re-add one lean removed. `opts.before` runs it ahead of every command. #923: whatever tools are
  // chosen, since 2.9.0 adds no Playwright MCP server (a 2.7/2.8 record keeps its `playwright-mcp` tag).
  const prior = (opts.prior ?? []).find((c) => c.desc === PW_MCP && c.undo?.length);
  if (prior) {
    opts.before.push({
      tool: prior.tool ?? 'playwright',
      desc: PW_MCP,
      run: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']],
      undo: [],
      onlyIfOutput: { cmd: ['claude', 'mcp', 'get', 'playwright'], test: leanPlaywrightMcp },
      kept: KEPT_CLAUDE_MCP,
    });
  }
  // A `playwright` server lean never added is the user's: reported so the CLI + skill is not silently doubled. Nothing runs
  // while planning (--dry-run, --no-exec): a dry run asks Claude Code nothing.
  if (tools.includes('playwright') && !opts.prior?.length && opts.exec && !opts.dryRun && quiet(['claude', 'mcp', 'get', 'playwright']).ok) console.log(KEPT_CLAUDE_MCP);
  // #843: `playwright-extension` attaches through the same CLI + skill (`playwright-cli attach --extension=chrome`).
  const pwTool = cliTool(tools, ['claude']);
  if (pwTool) {
    const skill = skillCommand({ agent: 'claude', home, prior: opts.prior ?? [], tool: pwTool });
    if (skill) commands.push(skill);
  }
  if (opts.terminals?.includes('warp')) {
    const repo = marketplaceSource('warp-claude-plugin');
    addPlugin('warp', 'Warp plugin for Claude Code (needs jq)', repo, 'warp@claude-code-warp');
    pluginWrites.push(...pluginKeys('warp@claude-code-warp', repo));
  }
  // An earlier install's plugin commands also wrote keys (for example warp when this --update has no --terminal).
  for (const c of opts.prior ?? []) {
    const add = c.run?.find((a) => a[0] === 'claude' && a[1] === 'plugin' && a[2] === 'marketplace' && a[3] === 'add');
    const inst = c.run?.find((a) => a[0] === 'claude' && a[1] === 'plugin' && a[2] === 'install');
    if (add?.[4] && inst?.[3]) pluginWrites.push(...pluginKeys(inst[3], add[4]));
  }
  const uniqueWrites = [...new Map(pluginWrites.map((e) => [JSON.stringify(e), e])).values()];
  if (uniqueWrites.length) settingsAction.ignore = uniqueWrites;
  return { actions, commands, warnings };
}
