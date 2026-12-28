// Doctor: compares what lean-agents installed with what is on disk and what the agents load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { sha, homeRel, userHash, hasMark, isLegacy } from './fsops.mjs';
import { PINS, behindPins, marketplaceSource, nodeRange, npmSpec, pinSpec, rtkPin, rtkTooOld } from './pins.mjs';
import { ownsTool, UNOWNED_NOTE } from './owned-tools.mjs';
import { agentFor } from './context-mode.mjs';
import { agentNames } from './open-agents.mjs';
import { finisherRow } from './finisher.mjs';
import { version, versionProbe, quiet, findAgy, antigravityFootprint, antigravityAdminFile, antigravityAppPaths, antigravityIdePaths, leanIdeInstall, ANTIGRAVITY_DOWNLOAD, wingetAnswer, configHome, envDir } from './system.mjs';
import { redactText } from './redact.mjs';
import { satisfies, compare, nodeSkipLine, minVersion, findNvm, nodeAt, nodeFromPath, installedNodes, nodeFloorFix } from './node-runtime.mjs';
import { clients, mcpServers, mcpLaunches, classify, duplicateSkills, skillDirs, duplicateMcp, mcpListed } from './inventory.mjs';
import { stillNeeded, shellNotice } from './terminals.mjs';
import { proxyReport, childEnv, fromPrivacy } from './network.mjs';
import { trustRows } from './trust.mjs';
import { leftovers } from './parallel.mjs';
import { staleLeftovers } from './leftovers.mjs';
import { localPluginFiles, autoDiscoveredLegacyPlugins, legacyTuiShape, copilotMeterShape, dcpTuiActions, serverDcpSpecs } from './adapters/opencode-v2.mjs';
import { adhdSkillFiles } from './adhd.mjs';
import { serviceGuard } from './opencode-service.mjs';
import { detectHarnesses, harnessDoctorRows } from './harness.mjs';
import { vscodeUserDirs, copilotHarnessFile } from './adapters/vscode-copilot.mjs';
import { configPath } from './adapters/opencode-v2.mjs';
import { customMcpFile } from './custom-mcp.mjs';
import { leftovers as opencode1Leftovers } from './opencode1-legacy.mjs';
import { CLI_AGENTS, EXT_AGENTS, skillFile, CLI_TOOL, regexVersion } from './playwright-cli.mjs';
import { serenaBin, serenaTrees, processTable, withContext } from './serena.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CORE_AGENTS = ['debug', 'explore', 'planner', 'research', 'review'];
const CORE_MCP = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'mcp.json'), 'utf8')).servers;
const SECRET_KEY = /(key|token|secret|password|auth)/i;

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v)]));
  }
  return value;
}

export function resolvedOpenCodeConfig(text) {
  const start = text.search(/^[[{]/m);
  const data = JSON.parse(text.slice(start).trim());
  if (!Array.isArray(data)) return data;
  const merged = {};
  for (const src of data) if (src.type === 'document' && src.info) Object.assign(merged, src.info);
  return merged;
}

function checkCursor(o, add, q) {
  const mcp = q(['cursor-agent', 'mcp', 'list'], 120000);
  // #876: `playwright` is the CLI + skill in Cursor; only `playwright-mcp` writes the `playwright` server.
  for (const s of ['serena', 'playwright', 'playwright-extension'].filter((t) => (t === 'playwright' ? o.tools.includes('playwright-mcp') : o.tools.includes(t)))) {
    add(`cursor mcp ${s}`, mcp.ok && mcp.out.includes(s) ? 'ok' : 'error', mcp.ok ? '' : (mcp.failed ? 'cursor-agent mcp list timed out or did not run (120 s limit)' : `cursor-agent mcp list exited ${mcp.status}`));
  }
}

function checkAntigravity(o, core, add, q, withMcp, agy = 'agy') {
  const agents = q([agy, 'agents']).out;
  add('agy subagents loaded', core.every((a) => agents.includes(a)) ? 'ok' : 'error');
  const mcp = withMcp ? q([agy, 'mcp', 'list'], 90000) : { ok: false, out: '' };
  // #777: Antigravity is a terminal agent, so `playwright` is the CLI + skill and writes no MCP server; only `playwright-mcp` does.
  for (const s of ['serena'].filter((t) => withMcp && o.tools.includes(t))) {
    add(`agy mcp ${s}`, mcp.ok && mcp.out.includes(s) ? 'ok' : 'error', mcp.ok ? '' : (mcp.failed ? `${agy} mcp list timed out or did not run (90 s limit)` : `${agy} mcp list exited ${mcp.status}`));
  }
  if (withMcp && o.tools.includes('playwright-mcp')) {
    add('agy mcp playwright', mcp.ok && mcp.out.includes('playwright') ? 'ok' : 'error', mcp.ok ? '' : (mcp.failed ? `${agy} mcp list timed out or did not run (90 s limit)` : `${agy} mcp list exited ${mcp.status}`));
  }
  const plugins = q([agy, 'plugin', 'list', '--json']).out;
  for (const t of ['rtk'].filter((p) => o.tools.includes(p))) {
    add(`agy plugin ${t}`, plugins.includes(`"${t}"`) ? 'ok' : 'error');
  }
}

export function ownSkills(state) {
  const names = new Set();
  if (!state) return names;
  for (const argv of (state.commands ?? []).filter((c) => c.ok).flatMap((c) => c.undo ?? [])) {
    if (!/^skills@/.test(argv[2] ?? '') || argv[3] !== 'remove') continue;
    for (const a of argv.slice(4)) { if (a.startsWith('-')) break; names.add(a); }
  }
  return names;
}

function checkContextModeAgent(nodes, add, { home, platform }) {
  for (const n of nodes.filter((x) => x.pin === 'context-mode' && !x.hasAgent)) {
    const fix = n.client === 'cursor'
      ? `remove the context-mode entry from Cursor's mcp.json (lean-agents no longer manages it): ${homeRel(n.file, home, platform)}`
      : 'run lean-agents --update';
    add(`context-mode agent for ${n.client} mcp ${n.name}`, 'error',
      `Context Mode needs --agent <id>; without it every ctx_* call fails with "Project source --agent is missing". Fix: ${fix}`);
  }
  if (platform === 'win32') {
    for (const n of nodes.filter((x) => x.pin === 'context-mode' && x.client === 'opencode' && x.style === 'npx-path')) {
      add(`context-mode windows npx (${n.name})`, 'changed',
        'bare npx on Windows can fail or stall in OpenCode 2. Fix: run lean-agents --update to switch to direct node.exe');
    }
  }
}

// #919: Serena's launch is lean's uv tool copy at the bin path for this HOME; its context comes from the client.
const serenaCtx = (client) => (client === 'claude' ? CORE_MCP.serena.context['claude-code'] : CORE_MCP.serena.context.default);
const realHomeOf = (home) => path.resolve(home) === path.resolve(os.homedir());
function expectedMcpCommand(name, client, { home, env, platform } = {}) {
  if (!Object.hasOwn(CORE_MCP, name)) return null;
  const server = CORE_MCP[name];
  let cmd = server.command.map((a) => a.replace(/^\{pin:([\w-]+)\}$/, (_, k) => pinSpec(k)));
  if (name === 'serena') {
    const bin = serenaBin(home, { env, platform, realHome: realHomeOf(home) });
    cmd = withContext(cmd.map((a) => (a === '{uvbin:serena}' ? bin : a)), serenaCtx(client));
  }
  if (name === 'context-mode') {
    const agentId = agentFor(client);
    if (agentId) cmd.push('--agent', agentId);
  }
  return cmd;
}

function stripCmdPrefix(cmd) {
  if (cmd.length >= 2 && /^cmd(\.exe)?$/i.test(cmd[0].replace(/^.*[\\/]/, '')) && /^\/c$/i.test(cmd[1])) return cmd.slice(2);
  return cmd;
}

function isDirectContextMode(cmd, client) {
  if (cmd.length < 3) return false;
  const base = cmd[0].replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
  if (base !== 'node' || !/[\\/]context-mode[\\/]cli\.mjs$/i.test(cmd[1]) || cmd[2] !== 'server') return false;
  const agentId = agentFor(client);
  return !agentId || (cmd.length === 5 && cmd[3] === '--agent' && cmd[4] === agentId);
}

// #729: note when a lean MCP server name has a command/args that differ from the pinned launch. Read-only, no auto-edit.
function checkMcpPins({ home, env, platform, fsx }, add) {
  const reader = fsx?.readFileSync ? fsx : fs;
  const seen = new Set();
  for (const { client, file, keyPath } of clients(home)) {
    for (const s of mcpServers(file, keyPath, reader)) {
      const id = `${file}\0${s.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const expected = expectedMcpCommand(s.name, client, { home, env, platform });
      if (!expected) continue;
      const effective = stripCmdPrefix(s.command);
      const matches = (effective.length === expected.length && effective.every((a, i) => a === expected[i]))
        || (s.name === 'context-mode' && isDirectContextMode(effective, client));
      if (matches) continue;
      const actual = s.command.length ? redactText(s.command.join(' '), { home, env }) : (s.url ? 'remote URL' : 'no command');
      const legacy = s.name === 'serena' ? CORE_MCP.serena.legacy.map((c) => withContext(c, serenaCtx(client))) : CORE_MCP[s.name]?.legacy;
      const hint = legacy && isLegacy(effective, legacy, { win: platform === 'win32' }) ? '; run --update' : '';
      add(`${client} mcp ${s.name} pin`, 'note',
        `command differs from pinned launch (${actual}); expected: ${expected.join(' ')}${hint} (${homeRel(file, home, platform)})`);
    }
  }
}

function hasClaudePlugin(home, id, reader) {
  const file = path.join(home, '.claude', 'plugins', 'installed_plugins.json');
  try {
    const data = parse(reader.readFileSync(file, 'utf8'), [], { allowTrailingComma: true });
    const plugins = data?.plugins && typeof data.plugins === 'object' ? data.plugins : data;
    if (plugins && typeof plugins === 'object' && Object.prototype.hasOwnProperty.call(plugins, id)) {
      const entry = plugins[id];
      return Array.isArray(entry) ? entry.length > 0 : Boolean(entry);
    }
  } catch { /* missing or unreadable */ }
  return false;
}

// #730: the install records the team servers it declared on the JSON action that wrote them, so --doctor checks every
// selected agent without reading custom.json. The record names the file lean wrote, not necessarily the file the server
// lives in (Claude's record sits on settings.json, the server in ~/.claude.json), so the check maps a record to the agent's files.
// #897: what --doctor says for a Claude Code MCP server the organization's managed settings refused.
export const POLICY_NOTE = "blocked by your organization's Claude Code policy; ask your admin to allow it (managed MCP settings: allowedMcpServers or managed servers). lean-agents --update cannot change it";
// #897: the note for a team server an --update removed (its refresh) before the policy refused adding it back.
export const policyRemovedNote = (name) => `"${name}" was removed: your organization's Claude Code policy now refuses it, and --update takes a team server out before adding it again. Ask your admin to allow it (managed MCP settings), then run lean-agents --update to restore it`;

export function checkCustomMcp({ home, state, platform, fsx }, add) {
  const reader = fsx?.readFileSync ? fsx : fs;
  const exists = fsx?.existsSync ? fsx.existsSync : fs.existsSync;
  const rel = (p) => homeRel(p, home, platform);
  const copilot = envDir(home, 'COPILOT_HOME', path.join(home, '.copilot'));
  const claudeDir = path.join(home, '.claude');
  const oc = configPath(path.join(configHome(home), 'opencode'));
  const ag = path.join(home, '.gemini', 'config', 'mcp_config.json');
  const vscodeFiles = [...vscodeUserDirs(home).map((d) => path.join(d, 'mcp.json')), copilotHarnessFile(copilot)];
  // Where each agent's servers live, keyed the same as the record file that declares them (a command names its agent).
  // Windows paths differ only by case, so compare folded ones.
  const same = (a, b) => (platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const harness = copilotHarnessFile(copilot);
  const targets = {
    claude: { record: (p) => same(p, path.join(home, '.claude.json')) || (p.length > claudeDir.length && same(p.slice(0, claudeDir.length + 1), claudeDir + path.sep)), files: [[path.join(home, '.claude.json'), ['mcpServers']]] },
    'opencode-v2': { record: (p) => same(p, oc), files: [[oc, ['mcp', 'servers']]] },
    antigravity: { record: (p) => same(p, ag), files: [[ag, ['mcpServers']]] },
    'vscode-copilot': { record: (p) => vscodeFiles.some((file) => same(p, file)), files: vscodeFiles.map((file) => [file, same(file, harness) ? ['mcpServers'] : ['servers']]) },
  };
  const names = new Map(); // agent -> declared server names
  const note = (agent, list) => {
    if (!targets[agent]) return;
    if (!names.has(agent)) names.set(agent, new Set());
    for (const s of list) names.get(agent).add(s.name);
  };
  for (const f of state?.files ?? []) {
    if (!f.customMcp?.length) continue;
    const agent = Object.keys(targets).find((a) => targets[a].record(f.path));
    if (agent) note(agent, f.customMcp);
  }
  for (const [agent, servers] of names) {
    const files = targets[agent].files;
    const label = agent === 'vscode-copilot' ? 'vscode' : agent;
    for (const name of servers) {
      const gone = files.filter(([file]) => !exists(file));
      const missing = gone.length ? [] : files.filter(([file, key]) => !mcpServers(file, key, reader).some((m) => m.name === name));
      const ok = missing.length === 0 && gone.length === 0;
      // #897: Claude Code refused it for the organization's policy, so --update would only be refused again.
      const policy = agent === 'claude' && (state?.commands ?? []).find((c) => c.customMcp === name && !c.ok && c.blocked === 'policy');
      add(`${label} mcp ${name}`, ok ? 'ok' : 'note',
        ok ? `team server, in ${files.map(([file]) => rel(file)).join(', ')}`
          : policy ? (policy.removed ? policyRemovedNote(name) : POLICY_NOTE)
          : missing.length ? `declared in ${rel(customMcpFile(home))} but missing from ${rel(missing[0][0])}; run lean-agents --update`
            : `the config file is gone (${rel(gone[0][0])}); run lean-agents --update`);
    }
  }
  // #816: the custom skills the install recorded, one row. The Skills CLI owns the folders and this is not a network
  // check: the names come from the records, so the row works with custom.json gone.
  const skills = [...new Set((state?.commands ?? []).filter((c) => c.ok && c.customSkill).map((c) => c.customSkill))];
  if (skills.length) add('custom skills', 'ok', `${skills.join(', ')} (declared in ${rel(customMcpFile(home))}, installed through the Skills CLI)`);
}

// #731: check EGM plugin files on disk when egm is in active tools (no CLI calls).
function checkEgm({ home, o, platform, fsx }, add) {
  if (!o.tools.includes('egm')) return;
  const reader = fsx?.readFileSync ? fsx : fs;
  const exists = fsx?.existsSync ? fsx.existsSync : fs.existsSync;
  if (o.agents.includes('claude')) {
    const ok = hasClaudePlugin(home, 'egm@egm', reader);
    const fix = `claude plugin marketplace add ${marketplaceSource('egm')} && claude plugin install egm@egm`;
    add('claude plugin egm', ok ? 'ok' : 'missing', ok ? 'egm@egm' : `not installed; fix: ${fix}`);
  }
  if (o.agents.includes('antigravity')) {
    const base = path.join(home, '.gemini', 'config', 'plugins');
    const found = ['egm', 'elephant-goldfish-model'].map((d) => path.join(base, d, 'plugin.json')).find((p) => exists(p));
    const fix = 'agy plugin install https://github.com/google/elephant-goldfish-model';
    add('agy plugin egm', found ? 'ok' : 'note', found ? homeRel(found, home, platform) : `not installed; fix: ${fix}`);
  }
}

function checkInventory({ home, exec, run, env, platform, fsx, state, launch }, add) {
  const rel = (p) => homeRel(p, home, platform);
  const nodes = mcpLaunches(home, { env, platform, fsx, launch }).map((m) => {
    let nodeVersion = m.launch.nodeVersion;
    if (!nodeVersion && exec && m.launch.node) nodeVersion = /\d+\.\d+\.\d+/.exec(run([m.launch.node, '--version'], 20000).out ?? '')?.[0] ?? null;
    const launch = { ...m.launch, nodeVersion };
    const v = classify(launch, m.pin);
    // #782: a repo file the team shares runs on each teammate's own Node, so this machine's Node is a note; home-level
    // files stay strict. VS Code writes the project one to <repo>/.vscode/mcp.json; lean-agents also writes <repo>/.mcp.json.
    const anyNode = /(^|[\\/])\.vscode[\\/]mcp\.json$|(^|[\\/])\.mcp\.json$/.test(m.file);
    const status = v.status === 'wrong-node' ? (anyNode ? 'note' : 'error') : v.status === 'unknown' ? 'note' : 'ok';
    const where = `${m.client} mcp ${m.name}`;
    const major = minVersion(v.range)[0];
    const detail = v.status === 'wrong-node'
      ? anyNode
        ? `${m.pin} needs Node ${v.range}; this repo file runs on each teammate's Node, so this one (${nodeVersion}) can differ`
        : `${m.pin} needs Node ${v.range} but this entry runs Node ${nodeVersion} (${launch.style}); run --update to register an absolute Node ${major}+ command (docs/manual-install.md)`
      : v.status === 'unknown' ? `${m.pin} needs Node ${v.range}; the Node behind this ${launch.style} entry could not be read`
        : `Node ${nodeVersion} (${launch.style})${v.fragile ? '; follows nvm use or PATH, so it can change, and VS Code or Cursor started outside this shell can resolve another Node' : ''}`;
    add(`node for ${where}`, status, detail);
    return { client: m.client, name: m.name, file: rel(m.file), pin: m.pin, style: launch.style, node: rel(launch.node), nodeVersion, range: v.range, status, hasAgent: m.hasAgent };
  });
  for (const d of duplicateMcp(home)) add(`${d.client} mcp duplicate`, 'changed', `${d.names.join(' and ')} in ${rel(d.file)} start the same server; keep one`);
  const ORCA = new Set(['orca-cli', 'orchestration', 'computer-use']);
  const bySkill = new Map();
  for (const agent of ['claude', 'opencode', 'cursor', 'copilot']) {
    for (const d of duplicateSkills(skillDirs(agent, home), fsx)) {
      const k = `${d.name}\0${d.dirs.join('\0')}`;
      bySkill.set(k, { ...(bySkill.get(k) ?? { name: d.name, dirs: d.dirs.map(rel), differs: d.differs, unreadable: d.unreadable, winner: d.winner, agents: [] }), agents: [...(bySkill.get(k)?.agents ?? []), agent] });
    }
  }
  const skills = [...bySkill.values()];
  const own = ownSkills(state);
  for (const s of skills) {
    if (!s.differs && !s.unreadable && own.has(s.name)) {
      add(`duplicate skill ${s.name}`, 'ok',
        `in ${s.dirs.join(' and ')} (read by ${s.agents.join(', ')}); identical copies that lean-agents installed (the Skills CLI writes one per agent folder)`);
      continue;
    }
    const orca = ORCA.has(s.name) ? ' Orca installs this skill in both folders on purpose.' : '';
    add(`duplicate skill ${s.name}`, s.differs ? 'changed' : 'note',
      `in ${s.dirs.join(' and ')} (read by ${s.agents.join(', ')}); ${s.unreadable ? 'a copy is unreadable, so they could not be compared' : `the copies ${s.differs ? 'differ' : 'are identical'}`}; winner: ${s.winner}. Keep one folder.${orca}`);
  }
  return { nodes, skills };
}

export function npxFailDetail(out, opts) {
  const raw = (out ?? '').split('\n').find((l) => /error/i.test(l))?.trim();
  if (!raw) return '';
  let line = redactText(raw, opts).slice(0, 200);
  if (/ECOMPROMISED/.test(out)) line += '. Fix: delete %LOCALAPPDATA%\\npm-cache\\_npx (macOS: ~/.npm/_npx), then --doctor again';
  else if (/EINTEGRITY/.test(out)) line += '. Fix: run npm cache verify, then --doctor again';
  const npx = /enoent/i.test(out) && out.match(/[^\s'"]*_npx[\\/][0-9a-f]+/i)?.[0];
  if (npx) return `${line} (broken npx cache entry: delete ${redactText(npx, opts)}, then run again)`;
  return line;
}

export function projectNode({ cwd, home, nodeVersion, fsx = fs }) {
  // Stop at home or the filesystem root. cwd and home may reach the same dir through different realpaths
  // (macOS /var -> /private/var), so check both realpath'd: a home/package.json must never leak (#759).
  const win = process.platform === 'win32';
  const real = (p) => {
    try { return win ? fs.realpathSync.native(p).toLowerCase() : fs.realpathSync(p); }
    catch { return win ? p.toLowerCase() : p; }
  };
  const stop = new Set([path.resolve(home), real(path.resolve(home))]);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (stop.has(dir) || stop.has(real(dir)) || path.dirname(dir) === dir) return null;
    const pkg = path.join(dir, 'package.json');
    if (fsx.existsSync(pkg)) {
      let range;
      try { range = JSON.parse(fsx.readFileSync(pkg, 'utf8')).engines?.node; } catch { return null; }
      if (typeof range !== 'string' || !range.trim()) return null;
      const short = homeRel(pkg, home);
      const rel = short === pkg ? pkg : short.replaceAll('\\', '/');
      const gui = '; VS Code or Cursor started outside this shell can resolve another Node';
      let fits;
      try { fits = /^\d+\.\d+\.\d+$/.test(range.trim()) ? compare(nodeVersion, range.trim()) === 0 : satisfies(nodeVersion, range); } catch {
        return { item: 'project Node', status: 'note', detail: `Node ${nodeVersion} is active; ${rel} asks for engines.node ${range}, which lean-agents does not check${gui}` };
      }
      return fits
        ? { item: 'project Node', status: 'ok', detail: `Node ${nodeVersion} fits engines.node ${range} in ${rel}${gui}` }
        : { item: 'project Node', status: 'note', detail: `Node ${nodeVersion} is active but ${rel} asks for engines.node ${range}: run nvm use (or your version manager) in this project${gui}` };
    }
  }
}

// A hand-written rules import next to the managed block loads the rules twice (#722). Read-only.
function checkClaudeRulesImport({ home, platform, fsx }, add) {
  let text;
  try { text = fsx.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8'); } catch { return; }
  const norm = (p) => {
    const s = p.replace(/\\/g, '/').replace(/^~(?=\/)/, home.replace(/\\/g, '/'));
    return platform === 'win32' ? s.toLowerCase() : s;
  };
  const want = norm(path.join(home, '.config', 'lean-agents', 'AGENTS.md'));
  let inside = false;
  let managed = false;
  const outside = [];
  text.split(/\r?\n/).forEach((raw, n) => {
    const line = raw.trim();
    if (line === '<!-- lean-agents:start -->') inside = managed = true;
    else if (line === '<!-- lean-agents:end -->') inside = false;
    else if (!inside && line.startsWith('@') && norm(line.slice(1)) === want) outside.push(n + 1);
  });
  if (managed && outside.length) add('claude rules import', 'note', `rules imported twice (line ${outside.join(', ')} outside the lean-agents block); delete that line`);
}

export function doctor(opts) {
  if (!opts.exec) return doctorChecks(opts);
  const guard = serviceGuard({ agents: opts.state?.options?.agents });
  try { return doctorChecks(opts); } finally { guard.stop(opts.run ?? quiet, opts.json ? console.error : console.log); }
}

function doctorChecks({ home, state, exec, nodeVersion = process.versions.node, json = false, run = quiet, env = process.env, platform = process.platform, fsx = fs, cwd = process.cwd(), collect = null, planned = null, noMcp = false, launch }) {
  const rows = [];
  const probes = [];
  const add = (item, status, detail = '') => rows.push({ item, status, detail });
  const harnesses = { ...(state?.harnesses ?? {}) };
  const harnessesRequired = new Set();
  if (!state && exec) Object.assign(harnesses, detectHarnesses({ home, platform, env, state: state?.harnesses, exists: fsx.existsSync, system: home === os.homedir() }));
  if (state?.options?.agents) {
    for (const [agent, id] of [['claude', 'claude'], ['opencode-v2', 'opencode-v2'], ['antigravity', 'antigravity'], ['vscode-copilot', 'vscode']]) {
      if (state.options.agents.includes(agent)) harnessesRequired.add(id);
    }
  }

  const active = (exec && /\d+\.\d+\.\d+/.exec(version('node') ?? '')?.[0]) || nodeVersion;
  const floor = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).engines.node;
  const nodeRow = satisfies(active, floor)
    ? { status: 'ok', detail: `Node ${active}` }
    : (() => {
      const nvm = findNvm({ env, home, platform, realHome: env.HOME || env.USERPROFILE || home });
      return { status: 'error', detail: `Node ${active} is older than ${floor.replace(/^>=/, '')}, which lean-agents needs. Fix: ${nodeFloorFix(floor, nvm ? installedNodes(nvm) : [])}` };
    })();

  if (!state) {
    add('lean-agents', 'missing', 'not installed (run the installer)');
    add('node for lean-agents', nodeRow.status, nodeRow.detail);
  } else {
    const o = { ...state.options };
    const network = o.network ?? fromPrivacy(o.privacy) ?? {};
    const q = (argv, timeout) => {
      const r = run(argv, timeout, childEnv(network));
      probes.push({ argv, result: r });
      return r;
    };
    const withMcp = !noMcp && network.outbound !== 'off';
    const skipped = (what) => (noMcp ? `skipped (--no-mcp): ${what} not run` : `network off (outbound off): ${what} not run`);
    const harnessState = { ...(state.harnesses ?? {}) };
    for (const id of ['warp', 'orca']) {
      // Only an app lean installed (--install-terminal) is lean's; the Orca skill or Warp plugin alone is not (#718).
      if (harnessState[id]?.owner !== 'lean' && o.installTerminals?.includes(id) && state.commands?.some((c) => c.ok && (c.tool === id || c.harness === id))) {
        harnessState[id] = { ...(harnessState[id] ?? {}), owner: 'lean', source: harnessState[id]?.source && harnessState[id].source !== 'unknown' ? harnessState[id].source : 'native' };
      }
    }
    const detectedHarnesses = exec ? detectHarnesses({ home, platform, env, state: harnessState, exists: fsx.existsSync, system: home === os.homedir(), q }) : {};
    if (exec) {
      for (const [id, h] of Object.entries(state.harnesses ?? {})) if (!detectedHarnesses[id]) harnesses[id] = { ...h, version: null, path: null };
      Object.assign(harnesses, detectedHarnesses);
    }
    // Either VS Code build satisfies vscode-copilot; read after detection so a newly installed Insiders counts (#718).
    if (harnesses['vscode-insiders']?.version) harnessesRequired.delete('vscode');
    for (const id of harnessesRequired) harnesses[id] ??= { version: null, path: null, source: 'unknown', owner: state.harnesses?.[id]?.owner ?? 'yours' };
    const leanNode = state.leanNode ?? state.toolNode;
    const nodeNote = o.tools.includes('context-mode') && !leanNode && !satisfies(nodeVersion, nodeRange('context-mode')) ? nodeSkipLine('context-mode', nodeRange('context-mode'), nodeVersion) : '';
    if (nodeNote) o.tools = o.tools.filter((t) => t !== 'context-mode');

    if (o.agents.includes('claude')) checkClaudeRulesImport({ home, platform, fsx }, add);
    const rulesFile = state.files.find((f) => /AGENTS\.md|CLAUDE\.md|copilot-instructions\.md|instructions/i.test(f.path) && fsx.existsSync(f.path));
    const rulesSize = rulesFile ? fsx.statSync(rulesFile.path).size : 0;
    const subagentsCount = state.files.filter((f) => f.path.replace(/\\/g, '/').includes('/agents/') && f.path.endsWith('.md')).length;
    add('Active setup', 'ok', `rules ${rulesSize} bytes (~${Math.round(rulesSize / 4)} tokens), tools on: ${o.tools.join(', ') || 'none'}, subagents: ${subagentsCount}`);

    add('lean-agents', 'ok', `v${state.version}, agents: ${o.agents.join(', ')}, privacy: ${o.privacy}`);
    add('node for lean-agents', nodeRow.status, nodeRow.detail);
    if (state.leanNode?.version) add('lean Node', 'ok', state.leanNode.version);
    if (state.pending?.steps?.length) {
      const ids = state.pending.steps.map((st) => st.agent);
      const day = String(state.pending.since).slice(0, 10);
      add('pending', 'note', ids.every((a) => !a || a === 'opencode-v2')
        ? `${state.pending.steps.length} OpenCode steps deferred from ${day}; close OpenCode, then run \`lean-agents --update\` in a terminal`
        : `${state.pending.steps.length} steps deferred from ${day} while ${agentNames(ids)} ${ids.length > 1 && new Set(ids).size > 1 ? 'were' : 'was'} open; close ${agentNames(ids)}, then run \`lean-agents --update --finish\``);
    }
    const fin = finisherRow(path.join(home, '.config', 'lean-agents'));
    if (fin) add('background finish', fin.status, redactText(fin.detail, { home }));
    const pn = projectNode({ cwd, home, nodeVersion: active, fsx });
    if (pn) add(pn.item, pn.status, pn.detail);
    if (nodeNote) add('context-mode', 'note', nodeNote);
    // #572: skills are slash commands in every agent but OpenCode, which gets a command file.
    const hasSkill = ownSkills(state).has('lean-update');
    for (const a of o.agents) {
      const cmd = path.join(configHome(home), 'opencode', 'commands', 'lean-update.md');
      const fileOk = fsx.existsSync(cmd) && hasMark(fsx.readFileSync(cmd, 'utf8'));
      const ok = hasSkill && (a !== 'opencode-v2' || fileOk);
      const missing = !hasSkill ? 'skill missing; run lean-agents --update' : 'command file missing; run lean-agents --update';
      add(`lean-update command (${a})`, ok ? 'ok' : 'note', ok ? `/lean-update (${a === 'opencode-v2' ? 'command file' : 'skill'})` : missing);
    }
    const hasDoctorSkill = ownSkills(state).has('setup-doctor');
    add('setup-doctor', hasDoctorSkill ? 'ok' : 'note', hasDoctorSkill ? 'skill' : 'skill missing; run lean-agents --update');
    if (o.tools.includes('lean-team')) {
      const hasTeamSkill = ownSkills(state).has('lean-team');
      for (const a of o.agents) {
        const cmd = path.join(configHome(home), 'opencode', 'commands', 'lean-team.md');
        const fileOk = fsx.existsSync(cmd) && hasMark(fsx.readFileSync(cmd, 'utf8'));
        const ok = hasTeamSkill && (a !== 'opencode-v2' || fileOk);
        const missing = !hasTeamSkill ? 'skill missing; run lean-agents --update' : 'command file missing; run lean-agents --update';
        add(`lean-team command (${a})`, ok ? 'ok' : 'note', ok ? `/lean-team (${a === 'opencode-v2' ? 'command file' : 'skill'})` : missing);
      }
    }
    const shell = shellNotice();
    if (shell) add('shell', shell.ok ? 'ok' : 'note', shell.text);
    if (o.terminals?.length) add('terminals', 'ok', `integrations for ${o.terminals.join(', ')}`);
    for (const t of stillNeeded({ home, terminals: o.terminals ?? [], agents: o.agents, exec })) {
      add('still needed', t.check?.() ? 'ok' : 'note', t.text);
    }
    const latest = [...new Map(state.files.map((f) => [f.path, f])).values()];
    for (const f of latest) {
      const rel = homeRel(f.path, home, platform);
      if (!fs.existsSync(f.path)) {
        // #719: a tui.json doctor itself calls stale (OpenCode 2 reads cli.json) is fine once deleted; --update drops its record.
        // A file no configured agent plans any more (dropped agent or tool) is not restorable either.
        const staleTui = /[\\/]opencode[\\/]tui\.jsonc?$/.test(f.path) && fsx.existsSync(path.join(path.dirname(f.path), 'cli.json'));
        const unplanned = planned && !planned.has(f.path);
        if (staleTui || unplanned) add(rel, 'note', `deleted (${staleTui ? 'stale for OpenCode 2' : 'no configured agent uses it'}); run lean-agents --update to drop its record`);
        else add(rel, 'error', 'missing. Fix: run lean-agents again to restore it');
        continue;
      }
      const st = fs.lstatSync(f.path);
      if (st.isSymbolicLink() || !st.isFile()) {
        add(rel, 'note', 'a link or a folder, not a file; run lean-agents --update to drop its record');
        continue;
      }
      const text = fs.readFileSync(f.path, 'utf8');
      const usableIgnore = Array.isArray(f.ignore) && f.ignore.every((e) => e && Array.isArray(e.path) && e.path.length && e.path.every((k) => typeof k === 'string'));
      const same = f.userHash && usableIgnore ? userHash(text, f.ignore) === f.userHash : sha(text) === f.hash;
      add(rel, same ? 'ok' : 'changed', same ? '' : 'edited since install (fine if on purpose)');
    }
    const drift = Object.entries(state.pins ?? {}).filter(([k, v]) => PINS[k] && PINS[k].version !== v);
    for (const [k, v] of drift) add(`pin ${k}`, 'changed', `installed ${v}, core/pins.json has ${PINS[k].version} (run --update)`);
    // The state pin is not enough: the context-mode package on the recorded Node must be the pinned version too.
    const ctxPin = PINS['context-mode']?.version;
    let ctxHave;
    const leanNodeModules = (ln) => {
      if (!ln?.version) return null;
      if (ln.path) {
        if (!exec && !path.resolve(ln.path).startsWith(path.resolve(home) + path.sep)) return null;
        return nodeFromPath(ln.path, ln.version, platform).modules;
      }
      const nvm = findNvm({ env, home, platform, realHome: env.HOME || env.USERPROFILE || home });
      if (!nvm) return null;
      const dir = nvm.win ? path.join(nvm.dir, `v${ln.version}`) : path.join(nvm.dir, 'versions', 'node', `v${ln.version}`);
      return nodeAt(nvm, dir, ln.version).modules;
    };
    // Only a Node lean installed tools on by absolute path has a known module folder; the active Node keeps the PATH check (Windows npm globals live outside the Node folder).
    const ctxNode = state.toolNode?.version ? leanNode : null;
    if (ctxPin && o.tools.includes('context-mode')) {
      ctxHave = null;
      const mod = leanNodeModules(ctxNode);
      if (mod) {
        try { ctxHave = JSON.parse(fsx.readFileSync(path.join(mod, 'context-mode', 'package.json'), 'utf8')).version ?? null; } catch { ctxHave = null; }
      }
      // --update only moves a copy lean-agents installed on this Node; any other copy is the user's to update (#702).
      // #839: a lean-owned copy below the pin is a warn with the fix; one lean-agents does not own is left to the user.
      const ours = ownsTool(state, 'context-mode');
      if (ctxHave && ctxHave !== ctxPin) add('context-mode', 'warn', ours ? `context-mode ${ctxHave} is below the ${ctxPin} pin; --update reinstalls the copy lean-agents installed` : `context-mode ${ctxHave} behind pin ${ctxPin} (lean-agents does not own it: update it yourself)`);
    }
    for (const c of state.commands ?? []) {
      if (!c.ok || !c.tool) continue;
      const m = /^install .+ on Node (\d+\.\d+\.\d+)$/.exec(c.desc ?? '');
      if (!m || m[1] === leanNode?.version) continue;
      const oldNode = c.undo?.[0]?.[0];
      const modDir = leanNodeModules({ version: m[1], path: oldNode });
      if (!modDir) continue;
      let ver = null;
      try { ver = JSON.parse(fsx.readFileSync(path.join(modDir, c.tool, 'package.json'), 'utf8')).version ?? null; } catch { ver = null; }
      if (ver) add(`${c.tool} on Node ${m[1]}`, 'changed', `${c.tool} ${ver} on Node ${m[1]} is an old lean-agents copy: run --update to remove it`);
    }
    for (const id of ['claude', 'opencode-v2']) {
      const h = state.harnesses?.[id];
      if (h?.owner === 'lean' && (h?.source === 'npm' || (h?.source === 'unknown' && harnesses[id]?.source === 'npm'))) {
        add(`${id} (npm)`, 'changed', `${id} ${h.version ?? 'unknown'} is an old lean-agents npm copy: run --update to migrate to the native installer`);
      }
    }
    // Only a known mismatch withholds the line: a Node lean-agents did not record leaves the package unreadable here.
    if (state.pins && !drift.length && !(ctxHave && ctxHave !== ctxPin)) add('pinned versions', 'ok', `${Object.keys(state.pins).length} pins match core/pins.json`);
    for (const c of state.commands) {
      // A failed harness step whose harness works now (agy updated itself, a later run left it alone) is history, not an error (#713).
      const h = !c.ok && c.harness ? harnesses[c.harness] : null;
      const now = h?.version && h.owner === 'lean' && h.source === c.harnessSource ? h.version : null;
      if (now) add(c.desc, 'note', `failed in an earlier run; ${c.harness} ${now} is installed now`);
      // #897: a refusal by the organization's Claude Code policy is the admin's to lift; --update cannot change it.
      else if (!c.ok && c.blocked === 'policy') add(c.desc, 'note', c.removed && c.customMcp ? policyRemovedNote(c.customMcp) : POLICY_NOTE);
      else add(c.desc, c.ok ? 'ok' : 'error', c.ok ? '' : 'failed at install time');
    }
    if (o.tools.includes('i-have-adhd')) {
      const reset = adhdSkillFiles(home).filter((f) => fs.readFileSync(f, 'utf8').includes('disable-model-invocation: true'));
      if (reset.length) add('i-have-adhd skill', 'changed', 'a plugin update reset it; run --update');
    }
    checkEgm({ home, o, platform, fsx }, add);
    if (o.agents.includes('vscode-copilot')) add('Copilot extension', 'skipped', 'managed by VS Code, not lean-agents: install and update it from the Extensions view');
    // #839: said once, for the tools lean-agents installs but does not own.
    if (['rtk', 'context-mode'].some((t) => o.tools.includes(t))) add('other tools', 'note', UNOWNED_NOTE);
    if (exec) {
      for (const [bin, tool] of [['rtk', 'rtk'], ['context-mode', 'context-mode']]) {
        const needed = o.tools.includes(tool);
        if (!needed) continue;
        if (bin === 'context-mode' && ctxNode?.version) {
          const mod = leanNodeModules(ctxNode);
          if (mod) {
            const cli = path.join(mod, 'context-mode', 'package.json');
            const found = fsx.existsSync(cli);
            add(`context-mode on Node ${leanNode.version}`, found ? 'ok' : 'error', found ? cli : `not found: ${cli}`);
            continue;
          }
        }
        const at = bin === 'agy' ? findAgy(home, platform, env) ?? bin : bin;
        const p = versionProbe(at, undefined, childEnv(network));
        const v = p.version;
        if (bin === 'rtk' && rtkTooOld(v)) { add('rtk on PATH', 'error', `${v}, older than ${rtkPin().min} (lean-agents min): update it and make it first on PATH`); continue; }
        // #839: below the pin is a warn, with the fix: lean-agents reinstalls its own copy, anyone else's stays theirs.
        // Only the owned tools (rtk, context-mode) compare against their pin; Serena has its own row below.
        const owned = tool === 'rtk' || tool === 'context-mode';
        const fresh = !owned || (v && compare(v, PINS[tool].version) >= 0);
        const leap = v && !fresh && ownsTool(state, tool);
        const detail = v && !fresh ? `${v} is below the ${PINS[tool].version} pin${leap ? '; --update reinstalls the copy lean-agents installed' : ' and lean-agents does not own this copy, so it stays: update it yourself'}` : null;
        add(at === bin ? `${bin} on PATH` : `${bin} found outside PATH`, detail ? 'warn' : v ? 'ok' : 'error', detail ?? v ?? 'not found');
      }
      // #919: Serena runs from lean's uv tool copy, so --doctor reads that binary against the pin, and says how many servers
      // run now with what they started: one per agent session (only the count and memory are shown).
      if (o.tools.includes('serena')) {
        const bin = serenaBin(home, { env, platform, realHome: realHomeOf(home) });
        const v = regexVersion(q([bin, '--version'], 30000).out);
        const pin = PINS.serena.version.replace(/^v/, '');
        add('serena (uv tool)', !v ? 'error' : compare(v, pin) < 0 ? 'warn' : 'ok',
          !v ? `not found at ${homeRel(bin, home, platform)}: lean-agents --update installs it` : compare(v, pin) < 0 ? `${v} is below the ${pin} pin: lean-agents --update` : `${v} (${homeRel(bin, home, platform)})`);
        const trees = serenaTrees(processTable(q, platform));
        if (trees.length) {
          const mb = trees.reduce((n, t) => n + t.mb, 0);
          add('serena servers running', 'note', `${trees.length} (one per agent session), ${mb} MB with their language servers; each starts its language servers on activate_project`);
        }
      }
      for (const [bins, agent] of [[['cursor-agent'], 'cursor']]) {
        if (!o.agents.includes(agent)) continue;
        let hit = null;
        for (const b of bins) { const v = version(b, undefined, childEnv(network)); if (v) { hit = [b, v]; break; } }
        add(`${hit?.[0] ?? bins[0]} on PATH`, hit ? 'ok' : 'error', hit?.[1] ?? 'not found');
      }
      // #777/#876: the browser tool for every agent is the pinned CLI plus its skill, so --doctor reads them directly.
      // #843: playwright-extension for Claude Code and Antigravity is the same CLI + skill, checked the same way.
      const cliAgents = (o.agents ?? []).filter((a) => (o.tools.includes('playwright') && CLI_AGENTS.includes(a)) || (o.tools.includes('playwright-extension') && EXT_AGENTS.includes(a)));
      if (cliAgents.length) {
        // The row reads the version the way the other binary rows do: through `run`, so a test's stub answers for the real CLI.
        const v = regexVersion(q([CLI_TOOL, '--version'], 20000).out);
        const pin = PINS[CLI_TOOL]?.version;
        add(`${CLI_TOOL} on PATH`, !v ? 'error' : compare(v, pin) < 0 ? 'error' : 'ok',
          !v ? `not found: install ${CLI_TOOL} ${pin} (lean-agents --update)` : compare(v, pin) < 0 ? `${v}, older than the pinned ${pin}: lean-agents --update` : v);
        for (const agent of cliAgents) {
          const file = skillFile(home, agent);
          add(`${CLI_TOOL} skill (${agent})`, fsx.existsSync(file) ? 'ok' : 'error', fsx.existsSync(file) ? homeRel(file, home, platform) : `not found: lean-agents --update installs it`);
        }
      }
      if (!withMcp && ['claude', 'cursor', 'antigravity'].some((a) => o.agents.includes(a))) add('mcp servers', 'skipped', skipped('`mcp list`'));
      if (o.agents.includes('cursor') && withMcp) checkCursor(o, add, q);
      if (o.agents.includes('claude') && withMcp) {
        const mcp = q(['claude', 'mcp', 'list'], 90000);
        // #777: Claude Code is a terminal agent: `playwright` is the CLI + skill (no server); only `playwright-mcp` is listed.
        for (const s of ['serena'].filter((t) => o.tools.includes(t))) {
          add(`claude mcp ${s}`, mcp.ok && mcpListed(mcp.out, s) ? 'ok' : 'error', mcp.ok ? '' : (mcp.failed ? 'claude mcp list timed out or did not run (90 s limit)' : `claude mcp list exited ${mcp.status}`));
        }
        if (o.tools.includes('playwright-mcp')) add('claude mcp playwright', mcp.ok && mcpListed(mcp.out, 'playwright') ? 'ok' : 'error', mcp.ok ? '' : (mcp.failed ? 'claude mcp list timed out or did not run (90 s limit)' : `claude mcp list exited ${mcp.status}`));
      }
      if (o.agents.includes('opencode-v2')) checkOpenCode(o, add, q, home, fsx, noMcp, state);
      if (o.agents.includes('antigravity')) checkAntigravity(o, CORE_AGENTS, add, q, withMcp, findAgy(home, platform, env) ?? 'agy');
      // npx may have to download, which takes longer than a local check.
      if (o.tools.includes('codeburn')) {
        if (!withMcp) add('codeburn runs', 'skipped', skipped('npx'));
        else {
          const r = q(['npx', '-y', npmSpec('codeburn'), '--version'], 120000);
          add('codeburn runs', r.ok ? 'ok' : 'error', r.ok ? '' : npxFailDetail(r.out, { home, env }));
        }
      }
    }
  }
  for (const row of harnessDoctorRows(harnesses, PINS, exec ? harnessesRequired : new Set(), platform, home)) add(row.item, row.status, row.detail);
  checkAntigravityApps({ home, exec, run, platform, fsx, env, state }, add);
  const { nodes, skills } = checkInventory({ home, exec, run, env, platform, fsx, state, launch }, add);
  checkContextModeAgent(nodes, add, { home, platform });
  checkMcpPins({ home, env, platform, fsx }, add);
  checkCustomMcp({ home, state, platform, fsx }, add);
  openCodeTuiRows({ home, state, platform, fsx }, add);
  const oc1 = opencode1Leftovers({ home, state, fsx });
  if (oc1.paths.length || oc1.pathEntry) {
    const rel = (p) => homeRel(p, home, platform);
    add('opencode1 (OpenCode 1, retired in 2.0)', 'note', `left: ${[...oc1.paths.map(rel), ...(oc1.pathEntry ? ['a user PATH entry'] : [])].join(', ')}. ${oc1.record ? '`lean-agents --uninstall` removes it' : `delete ${rel(oc1.root)} by hand (its data folder holds your OpenCode 1 sessions) and remove ${rel(path.join(oc1.root, 'bin'))} from your user PATH`}`);
  }
  staleLeftoverRows({ home, platform, fsx, rows }, add);
  const left = leftovers(process.cwd());
  if (left.length) add('parallel workers', 'changed', `left in this repo: ${left.join(', ')} (merge them, then run scripts/parallel.mjs clean)`);
  const netRows = proxyReport(env);
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_USE_SYSTEM_CA']) if (!netRows.some((l) => l.startsWith(`${name}=`))) netRows.push(`${name}=not set`);
  for (const line of netRows) add('network env', 'ok', line);
  for (const row of trustRows({ home, env, platform, fsx, probes })) add(row.item, row.status, row.detail);
  // #839: a tool below the pin (rtk, context-mode) is a warning, so a run with one is not a clean run.
  const ok = !rows.some((r) => r.status === 'error' || r.status === 'missing' || r.status === 'warn');
  const behind = state ? behindPins(state) : [];
  // #734: what lean owns, with the undo each command carries, so the clean-slate skill can plan a removal without
  // reading state.json. A path kinds as its latest record, like the file rows above: an upgrade can leave an older one.
  const latestFiles = state ? [...new Map(state.files.map((f) => [f.path, f])).values()] : [];
  const owned = !state ? { rows: [], files: [], edits: [], commands: [] } : {
    // Every row as `lean` (--uninstall undoes it) or `yours`, so the skill can group what it may remove.
    rows: rows.map((r) => ({ ...r, owner: latestFiles.some((f) => homeRel(f.path, home, platform) === r.item) || state.commands?.some((c) => c.desc === r.item) ? 'lean' : 'yours' })),
    files: latestFiles.filter((f) => f.kind === 'file').map(({ path: p }) => ({ path: homeRel(p, home, platform), kind: 'file' })),
    edits: latestFiles.filter((f) => f.kind !== 'file').map(({ path: p, kind }) => ({ path: homeRel(p, home, platform), kind })),
    commands: (state.commands ?? []).map((c) => ({
      desc: redactText(c.desc ?? '', { home, env }) || null, tool: c.tool ?? null, agent: c.agent ?? null, ok: Boolean(c.ok),
      run: redactText((c.run ?? []).map((argv) => argv.join(' ')).join(' && '), { home, env }),
      undo: (c.undo ?? []).map((argv) => redactText(argv.join(' '), { home, env })),
    })),
  };
  // One pass over everything emitted: rows, details, owned.*, nodes, skills and harnesses can all name a home path or an
  // env value. `owner` above was computed from the raw values.
  const scrub = (v) => (typeof v === 'string' ? redactText(v, { home, env }) : Array.isArray(v) ? v.map(scrub)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v);
  if (json) process.stdout.write(`${JSON.stringify(scrub({ ok, behind, nodes, skills, harnesses, rows, owned }), null, 2)}\n`);
  else if (collect) collect.push(...rows);
  else print(rows);
  return ok;
}

// #898: the Antigravity App row, and the IDE only as a note when it is there. Existence checks only: admin_settings.json is never read.
function checkAntigravityApps({ home, exec, run, platform, fsx, env, state }, add) {
  const found = antigravityFootprint(home, fsx);
  const has = (list) => list.some((p) => fsx.existsSync(p));
  const recorded = (state?.commands ?? []).some((c) => c.ok && c.desc === 'install the Antigravity App');
  if (fsx.existsSync(antigravityAdminFile(platform, env))) add('antigravity app', 'ok', 'managed by your organization (admin_settings.json found)');
  else if (has(antigravityAppPaths(home, platform, env))) add('antigravity app', 'ok', 'installed');
  else {
    const legacy = found.some((f) => f.name === 'antigravity (legacy)');
    const win = platform === 'win32' && exec ? wingetAnswer(run(['winget', 'list', '--id', 'Google.Antigravity', '-e'], 20000, childEnv(state?.options?.network ?? fromPrivacy(state?.options?.privacy) ?? {}))) : null;
    // The App absent with no record and no config of its own is one the user never had: no row (#712).
    if (win === 'present') add('antigravity app', 'ok', 'installed');
    else if (recorded || legacy) {
      const missing = `app not installed${legacy ? ' (config found: antigravity (legacy))' : ''}; --antigravity-app installs it, or download: ${ANTIGRAVITY_DOWNLOAD}`;
      add('antigravity app', 'note', platform === 'win32' && !exec ? 'app check skipped without exec' : win === 'unknown' ? `could not check whether the app is installed; download: ${ANTIGRAVITY_DOWNLOAD}` : missing);
    }
  }
  const ide = [...(has(antigravityIdePaths(home, platform, env)) ? [platform === 'darwin' ? 'Antigravity IDE.app' : 'Antigravity IDE folder'] : []), ...found.filter((f) => f.name === 'antigravity-ide' || f.name.startsWith('vscode extension')).map((f) => f.name)];
  if (ide.length) {
    const byLean = leanIdeInstall(state) ? '; lean-agents installed it, and --update offers to remove it' : '';
    add('antigravity ide', 'note', `found (${ide.join(', ')}); lean-agents no longer manages the IDE, the Antigravity App replaces it${byLean}`);
  }
}

const STALE_MCP_OAUTH = { clientId: 'client_id', clientSecret: 'client_secret', callbackPort: 'callback_port', redirectUri: 'redirect_uri' };
export function staleMcpFields(cfg) {
  const out = [];
  for (const [name, s] of Object.entries(cfg?.mcp?.servers ?? {})) {
    if (!s || typeof s !== 'object') continue;
    if (s.enabled !== undefined) out.push(`mcp.servers.${name}.enabled -> disabled`);
    if (!s.oauth || typeof s.oauth !== 'object') continue;
    for (const [from, to] of Object.entries(STALE_MCP_OAUTH)) {
      if (s.oauth[from] !== undefined) out.push(`mcp.servers.${name}.oauth.${from} -> oauth.${to}`);
    }
  }
  return out;
}

// #896: the OpenCode log (XDG data folder, `opencode/log/opencode.log`, as reported on Windows and macOS; **VERIFY** the path on
// every OS in CI). Its last 256 KB are read for a reconnect that failed on protocol negotiation.
// `recorded`: the edits state.json records for the OpenCode config. --update rewrites only an entry still equal to what lean
// wrote there (applyJsonEdits' `ours`), so an entry the user changed gets the hand fix instead.
const RECONNECT = /mcp reconnect failed\\?"?\s+server=([\w.-]+)[^\n]*Set \\?"protocol/g;
const TAIL = 262144;
export function protocolRows(home, fsx, servers, recorded = []) {
  const log = path.join(envDir(home, 'XDG_DATA_HOME', path.join(home, '.local', 'share')), 'opencode', 'log', 'opencode.log');
  let text = '';
  try {
    if (!fsx.existsSync(log)) return [];
    const fd = fsx.openSync(log, 'r');
    try {
      const size = fsx.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, TAIL));
      fsx.readSync(fd, buf, 0, buf.length, size - buf.length);
      text = buf.toString('utf8');
    } finally { fsx.closeSync(fd); }
  } catch { return []; }
  const failed = new Set([...text.matchAll(RECONNECT)].map((m) => m[1]));
  const ours = (name) => recorded.some((e) => e.path?.join('.') === `mcp.servers.${name}` && isDeepStrictEqual(e.value, servers[name]));
  return [...failed].filter((name) => servers?.[name] && !servers[name].protocol).map((name) => ({
    item: `opencode mcp ${name} reconnect`,
    status: 'error',
    detail: `OpenCode could not reconnect: the server does not take its default protocol negotiation. Fix: ${name === 'serena' && ours(name) ? 'run lean-agents --update (it writes "protocol": "legacy")' : `add "protocol": "legacy" to mcp.servers.${name} yourself${name === 'serena' ? ' (you changed this entry, so lean-agents --update keeps it as it is)' : ''}`}`,
  }));
}

function checkOpenCode(o, add, q, home, fsx, noMcp, state) {
  let stale = [];
  let servers0 = {};
  let recorded = [];
  try {
    for (const f of ['opencode.jsonc', 'opencode.json']) {
      const p = path.join(configHome(home), 'opencode', f);
      if (!fsx.existsSync(p)) continue;
      const doc = parse(fsx.readFileSync(p, 'utf8'), [], { allowTrailingComma: true });
      stale = staleMcpFields(doc);
      servers0 = doc?.mcp?.servers ?? {};
      recorded = (state?.files ?? []).filter((x) => x.path === p).flatMap((x) => x.applied ?? []);
      break;
    }
  } catch { /* unreadable config */ }
  if (stale.length) add('opencode mcp 1.x keys', 'changed', `${stale.join('; ')}. Fix: run lean-agents --update to rename them`);
  // #896: OpenCode logs `mcp reconnect failed ... Set "protocol" ... "legacy"` when a server does not take its default
  // negotiation. Only a server whose entry still has no `protocol` is reported, so an old log line after the fix is not.
  for (const row of protocolRows(home, fsx, servers0, recorded)) add(row.item, row.status, row.detail);
  // `debug config` starts the configured MCP servers (docs/compatibility.md, #725).
  if (noMcp) return add('opencode resolved config', 'skipped', 'skipped (--no-mcp): `opencode debug config` not run');
  const r = q(['opencode', 'debug', 'config']);
  if (!r.ok) return add('opencode resolved config', 'error', '`opencode debug config` failed');
  let cfg;
  try { cfg = resolvedOpenCodeConfig(r.out); } catch { return add('opencode resolved config', 'changed', 'could not parse output; check by hand'); }
  cfg = redact(cfg);
  const servers = cfg.mcp?.servers ?? cfg.mcp ?? {};
  // #777: the `playwright-mcp` tool writes the server named `playwright`; `playwright` itself writes none for OpenCode.
  for (const s of [...['context-mode', 'serena', 'playwright-extension'].filter((t) => o.tools.includes(t)), ...(o.tools.includes('playwright-mcp') ? ['playwright'] : [])]) {
    add(`opencode mcp ${s}`, servers[s] ? 'ok' : 'error', servers[s] ? '' : 'not in resolved config');
  }
  const plugins = [...(cfg.plugins ?? []), ...(cfg.plugin ?? [])].map(String);
  if (plugins.some((p) => p.includes('context-mode')) && servers['context-mode']) {
    add('context-mode duplicate', 'error', 'enabled as plugin and MCP; keep one');
  }
  if (plugins.some((p) => p.includes('oh-my-openagent'))) add('oh-my-openagent', 'error', 'present; lean-agents does not support it');
  const instr = (cfg.instructions ?? []).some((i) => String(i).includes('lean-agents'));
  add('opencode rules loaded', instr ? 'ok' : 'error', instr ? '' : 'instructions entry missing');
}

// Dependencies of a cached package that do not resolve from it the way Node walks node_modules, up to `root`. Optional and peer ones are skipped.
function missingDeps(pkgDir, root, fsx, seen = new Set(), depth = 0) {
  let pkg;
  try { pkg = JSON.parse(fsx.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')); } catch { return []; }
  if (depth > 4) return [];
  const miss = [];
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    let found = null;
    for (let d = pkgDir; ; d = path.dirname(d)) {
      const cand = path.join(d, 'node_modules', dep);
      if (fsx.existsSync(path.join(cand, 'package.json'))) { found = cand; break; }
      if (d === root || d === path.dirname(d)) break;
    }
    if (!found) miss.push(dep);
    else if (!seen.has(found)) { seen.add(found); miss.push(...missingDeps(found, root, fsx, seen, depth + 1)); }
  }
  return [...new Set(miss)];
}

// DCP on OpenCode 2 (#212): registered spec vs pin, the cached version that spec loads, missing dependencies. OpenCode 2.2.7 caches it in
// `$XDG_CACHE_HOME/opencode/npm/<scope>/<base>@<spec>/<id>/node_modules/<pkg>`, newest `<id>` (docs/compatibility.md, Plugin health). null: DCP not in config.
export function dcpHealthRow({ home, fsx = fs }) {
  const { source: name, version: pin } = PINS['opencode-dcp'];
  const [spec] = serverDcpSpecs(path.join(configHome(home), 'opencode'), fsx);
  if (!spec) return null;
  const want = spec.slice(name.length + 1) || 'latest';
  const [scope, base] = name.split('/');
  const wrap = path.join(envDir(home, 'XDG_CACHE_HOME', path.join(home, '.cache')), 'opencode', 'npm', scope, `${base}@${want}`);
  const ls = (d) => { try { return fsx.readdirSync(d); } catch { return []; } };
  const num = (x) => (/^\d+$/.test(x) ? Number(x) : -1);
  const id = ls(wrap).filter((x) => ls(path.join(wrap, x)).includes('node_modules')).sort((a, b) => num(b) - num(a) || b.localeCompare(a))[0];
  const pkgDir = id && path.join(wrap, id, 'node_modules', scope, base);
  let resolved = null;
  try { resolved = JSON.parse(fsx.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version ?? '?'; } catch { /* not cached yet */ }
  const miss = resolved ? missingDeps(pkgDir, path.join(wrap, id), fsx) : [];
  const floating = want === 'latest';
  const detail = `registered: ${spec} (pin ${pin}) ; resolved: ${resolved ?? 'not in cache'}`;
  if (miss.length) return { status: 'error', detail: `${detail} ; missing: ${miss.join(', ')}. Fix: close OpenCode, move ${homeRel(path.join(wrap, id), home)} aside, start OpenCode so it installs again` };
  if (floating) return { status: 'changed', detail: `${detail}. Fix: run lean-agents --update to pin it` };
  return { status: 'ok', detail };
}

function openCodeTuiRows({ home, state, platform = process.platform, fsx = fs }, add) {
  const dir = path.join(configHome(home), 'opencode');
  const cli = path.join(dir, 'cli.json');
  const hasCli = fsx.existsSync(cli);
  const v2 = hasCli || state?.options?.agents?.includes('opencode-v2');
  if (!v2) return;
  const rel = (p) => homeRel(p, home, platform);
  if (hasCli) {
    for (const name of ['tui.json', 'tui.jsonc']) {
      const f = path.join(dir, name);
      if (fsx.existsSync(f)) add(`OpenCode ${name}`, 'changed', `stale: OpenCode 2 reads cli.json, not this file. Fix: delete ${rel(f)} by hand once you need nothing from it; lean-agents never deletes it`);
    }
  }
  const dup = dcpTuiActions(dir, { fsx }).map((a) => path.basename(a.path));
  if (dup.length) {
    add('DCP extra TUI entry', 'changed', `DCP is listed in opencode.jsonc and ${dup.join(' and ')}; opencode.jsonc already loads it. Fix: run lean-agents --update (it removes the extra entries, backed up). OpenCode 2.2.7 may still list /dcp twice: DCP registers a server and a TUI command (upstream)`);
  }
  const dcp = dcpHealthRow({ home, fsx });
  if (dcp) add('DCP', dcp.status, dcp.detail);
  const seen = new Set();
  for (const p of localPluginFiles(dir, { fsx, home })) {
    if (seen.has(p.file) || !legacyTuiShape(p.text)) continue;
    seen.add(p.file);
    const where = rel(p.file);
    add(`plugin ${path.basename(p.file)}`, 'changed', copilotMeterShape(p.text)
      ? `hand-made copilot-usage meter, not loaded on OpenCode 2. Fix: replace it with the managed tool: lean-agents --add-tools copilot-usage (removes this one entry, backed up; undo with --uninstall). File: ${where}`
      : `not loaded on OpenCode 2: uses the 1.x TUI API (api.command/api.slots). Fix: port it to the 2.x plugin API or remove its entry; lean-agents leaves the file alone. File: ${where}`);
  }
  for (const p of autoDiscoveredLegacyPlugins(dir, { fsx, referenced: seen })) {
    add(`leftover plugin ${p.name}`, 'changed',
      `still on disk (${rel(p.file)}) and auto-discovered by OpenCode 2 (dead 1.x plugin). Fix: delete or move it aside by hand`);
  }
  const rtkFile = path.join(dir, 'plugins', 'rtk.ts');
  if (fsx.existsSync(rtkFile)) {
    let rtkText = '';
    try { rtkText = fsx.readFileSync(rtkFile, 'utf8'); } catch { /* unreadable */ }
    if (/RTK OpenCode plugin/.test(rtkText) && !/\bsetup\(/.test(rtkText)) {
      add('OpenCode rtk.ts', 'error', '1.x-only RTK plugin rejected by OpenCode 2 (missing setup()). Fix: update rtk to 1.2.0+ and run rtk init -g --opencode');
    }
  }
  const agentsDir = path.join(dir, 'agents');
  if (fsx.existsSync(agentsDir)) {
    const noModel = [];
    let gsdCount = 0;
    let names = [];
    try { names = fsx.readdirSync(agentsDir); } catch { /* unreadable */ }
    for (const name of names) {
      if (name.startsWith('gsd-') && name.endsWith('.md')) gsdCount++;
      if (!CORE_AGENTS.some((a) => name === `${a}.md`)) continue;
      let text = '';
      try { text = fsx.readFileSync(path.join(agentsDir, name), 'utf8'); } catch { continue; }
      if (hasMark(text) && !/^model:\s*\S/m.test(text)) noModel.push(name.slice(0, -3));
    }
    if (noModel.length) {
      add('OpenCode subagent models', 'changed',
        `${noModel.join(', ')} have no model set and inherit the expensive primary model. Fix: re-run with --profile <name>`);
    }
    if (gsdCount && state?.options && !state.options.tools?.some((t) => t.startsWith('open-gsd-core'))) {
      add('OpenCode leftover open-gsd-core agents', 'changed',
        `${gsdCount} gsd-*.md subagent files still in ${rel(agentsDir)} (the open-gsd-core tool is not enabled; each adds schema tokens every turn). Fix: delete them by hand if unused`);
    }
  }
}

// One row per leftover tool. Rows another check already made are not repeated: its open-gsd-core agent count, and the
// oh-my-openagent config entry, which gets the cache paths appended.
function staleLeftoverRows({ home, platform, fsx, rows }, add) {
  const counted = rows.some((r) => r.item === 'OpenCode leftover open-gsd-core agents');
  const agents = path.join(configHome(home), 'opencode', 'agents');
  const found = staleLeftovers({ home, fsx })
    .filter((x) => !(counted && path.dirname(x.path) === agents && x.path.endsWith('.md')));
  for (const tool of new Set(found.map((x) => x.tool))) {
    const mine = found.filter((x) => x.tool === tool);
    // A full install is hundreds of gsd-* entries: show one line per folder.
    const groups = new Map();
    for (const { path: p } of mine) {
      const key = path.basename(p).startsWith('gsd-') ? path.join(path.dirname(p), 'gsd-*') : p;
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    const list = [...groups].map(([key, ps]) => (ps.length > 1 ? `${homeRel(key, home, platform)} (${ps.length})` : homeRel(ps[0], home, platform))).join(', ');
    const broken = mine.find((x) => x.breaks);
    const detail = `${broken ? `${homeRel(broken.path, home, platform)} stops OpenCode from starting. ` : ''}left on disk: ${list}. Fix: check they are not your own, then delete by hand; lean-agents never deletes them`;
    const item = tool === 'oh-my-openagent' ? tool : `leftover ${tool}`;
    const row = rows.find((r) => r.item === item);
    if (row) row.detail += `; ${detail}`;
    else add(item, broken ? 'error' : 'note', detail);
  }
}

function print(rows) {
  const w = Math.min(48, Math.max(...rows.map((r) => r.item.length)));
  for (const r of rows) console.log(`${r.status.padEnd(8)} ${r.item.padEnd(w)} ${r.detail}`);
}
