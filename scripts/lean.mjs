#!/usr/bin/env node
// lean-agents engine: plan, apply, --update, --add-tools, --remove-tools, --uninstall, --doctor, and --usage.
// Official OSes: macOS and Windows.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import tty from 'node:tty';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { plan, apply, undo, describe, tilde, homeRel, sha, digestPath, userHash, managedUserHash, writePrivate, writePrivateAtomic, privateDir, retireOwned, retireKeep, revertToolEdits, classifyToolEdits, unsafe, unsafeSkill, remapUndo, refreshUndo } from './lib/fsops.mjs';
import { loadCore, renderRules, loadProfile, useToolNode, useUvTool } from './lib/render.mjs';
import { serenaBin, serenaInstallStep, uvToolEnv } from './lib/serena.mjs';
import { claudeAdapter, leanPlaywrightMcp } from './lib/adapters/claude.mjs';
import { opencodeV2Adapter, copilotMeterEntries } from './lib/adapters/opencode-v2.mjs';
import { antigravityAdapter } from './lib/adapters/antigravity.mjs';
import { vscodeCopilotAdapter } from './lib/adapters/vscode-copilot.mjs';
import { cursorAdapter } from './lib/adapters/cursor.mjs';
import { projectPlan, projectStateDir } from './lib/project.mjs';
import { version as binVersion, gitHint, detectAgents, packageManager, prereqFor, antigravityPrereqs, antigravityAppStep, leanIdeInstall, IDE_RETIRED, cursorAppPrereqs, bunInstall, bunPathCommand, bunPresent, which, run, quiet, exists, isolate, configHome, envDir } from './lib/system.mjs';
import { doctor } from './lib/doctor.mjs';
import { startFinisher, waitAndFinish, stopFinisher, FINISH_ARGS } from './lib/finisher.mjs';
import { OPEN_AGENTS, openAgents, holdBack, agentNames } from './lib/open-agents.mjs';
import { listProcesses, opencodeRunning, opencodePids, runningBlocker, opencodeDefers, touchesOpenCode, insideOpenCode, deferredStep, serviceStopRow, OPENCODE_STOP_FAILED } from './lib/opencode-service.mjs';
import { copilotUsage } from './lib/copilot-usage.mjs';
import { adhdCommand } from './lib/adhd.mjs';
import { redactText } from './lib/redact.mjs';
import { renderSummary, canOpen, openArgv, MANUAL_MODEL } from './lib/summary-html.mjs';
import { PINS, pinVersions, behindPins, pinTool, nodeRange, npmSpec, rtkPin, rtkTooOld, rtkUpdateAdvice, isSameStep } from './lib/pins.mjs';
import { ownedToolStep, ownsTool, OWNED_TOOLS, UNOWNED_NOTE } from './lib/owned-tools.mjs';
import { findNvm, installedNodes, nodeFromPath, satisfyingNodes, nodeFloorFix, resolveToolNodes, resolveWindowsContextMode, nvmLatest, nvmInstallArgv, nvmEnv, toolEnv, satisfies } from './lib/node-runtime.mjs';
import { canUseMenus, menuPrompter, menuProgress } from './lib/ui.mjs';
import { CATEGORIES, preset, onOff, fromPrivacy, privacyOf, childEnv, shareProxy, proxyReport } from './lib/network.mjs';
import { detectTerminals, installedAppPath, TERMINALS, parseTerminal, terminalCommands, installedAppVersions, appUpdateTarget, appRunning, terminalPrivacyNotes, orcaEnvSet, orcaPlannedChanges, ORCA_SKILLS, parseOrcaPlan, gitBashActions, stillNeeded, shellNotice } from './lib/terminals.mjs';
import { appUpdateRows, appRowLine, appAdoptQuestion, appAdoptHint, appAdoptAction } from './lib/update-plan.mjs';
import { leanUpdateCommands, setupDoctorCommands, cleanSlateCommands } from './lib/lean-update.mjs';
import { INSTALLABLE_HARNESSES, detectHarnesses, planHarnesses } from './lib/harness.mjs';
import { leanTeamCommands, leanTeamRosterAction, SKILLS_AGENT } from './lib/lean-team.mjs';
import { egmCommands } from './lib/egm.mjs';
import { removeLeftovers } from './lib/opencode1-legacy.mjs';
import { loadCustomMcp, redactCustomMcp, customSkillCommands } from './lib/custom-mcp.mjs';
import { toolEditName, removalEdits, mcpEditOwner } from './lib/remove-edits.mjs';
import { CLI_AGENTS, CLI_TOOL, EXT_AGENTS, SKILL, cliCommands, cliTool, migratePlaywrightMcp, PACKAGE, skillFile, sharesSkill, skillAgent, userCopiesHit, pwAgentless, pwUndoOrder } from './lib/playwright-cli.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTERS = {
  claude: claudeAdapter,
  'opencode-v2': opencodeV2Adapter,
  antigravity: antigravityAdapter,
  'vscode-copilot': vscodeCopilotAdapter,
  cursor: cursorAdapter,
};
const FIXED_PROFILE = { claude: 'claude-subscription', antigravity: 'antigravity', 'vscode-copilot': 'github-copilot' };
const OPENCODE_PROFILES = ['github-copilot', 'none'];
const AGENT_CLIS = { claude: 'claude', 'opencode-v2': 'opencode', cursor: 'cursor-agent', antigravity: 'agy' };
const EXTENSION_NOTE = 'install the Playwright Extension yourself from https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm . Each session asks you to approve the connection; optional auto-approve: docs/browser-extension.md';
const ATTACH_NOTE = 'in Claude Code, Antigravity and OpenCode, `playwright-cli attach --extension=chrome` connects the CLI to it (#843)';
// #923: VS Code Copilot and Cursor get no extension tool from lean-agents (no Playwright MCP server since 2.9.0).
const NO_EXT_NOTE = (agents) => `${agents.join(', ')}: playwright-extension adds nothing here (lean-agents writes no Playwright MCP server since 2.9.0); --tools playwright gives the Playwright CLI + skill`;

const MINIMAL_TOOLS = ['rtk', 'context-mode'];
const OPTIONAL_TOOLS = ['serena', 'playwright', 'caveman', 'copilot-usage', 'dcp', 'codeburn', 'lean-team'];
// Experimental: no real-binary CI proof for every agent yet, so --all-tools leaves them out; --tools and the menu still offer them.
const EXPERIMENTAL_TOOLS = ['ponytail', 'i-have-adhd', 'egm'];
const OPT_IN_TOOLS = ['playwright-extension', ...EXPERIMENTAL_TOOLS];
// Tools a release took out (#719, #923): `version` names it in the messages, `use` is the tool that replaces it. `--tools` stops on
// one with `use`; --update undoes a saved one's records (2.9.0 ones without asking: nothing else replaces their entries).
const RETIRED_TOOLS = { 'playwright-mcp': { version: '2.9.0', use: 'playwright' } };
const retiredIn = (t) => RETIRED_TOOLS[t]?.version ?? '2.0';
const TOOL_INFO = {
  serena: 'Serena MCP: symbol-level code navigation, so agents read less code',
  playwright: 'Playwright CLI + skill: lets agents drive a browser to check web UIs',
  'playwright-extension': 'Playwright extension mode: attaches to your signed-in Chrome (Claude Code, Antigravity and OpenCode: the Playwright CLI + skill, `playwright-cli attach --extension=chrome`)',
  caveman: 'Caveman skills: extra-compressed answers when you ask for them',
  'copilot-usage': 'Copilot usage: credits left in the OpenCode sidebar and /copilot-usage, read with gh (needs gh login; uses api.github.com even with --outbound off)',
  ponytail: 'Ponytail: code-quality guidance injected each turn (lite mode recommended)',
  'i-have-adhd': 'i-have-adhd: skimmable, action-first formatting for every answer',
  dcp: 'DCP: prunes stale tool output so OpenCode 2 sessions stay short (AGPL-3.0)',
  codeburn: 'Codeburn: usage and cost report across agents, run with npx',
  egm: 'EGM: elephant drafts a spec; fresh-context goldfish reviews it',
  'lean-team': 'lean-team: orchestrate workers with proof and fresh-context reviews',
};
// Tools that only apply to one agent: dropped (with a note) when that agent is not configured.
const AGENT_ONLY = { dcp: 'opencode-v2' };
const AGENT_SUPPORT = { egm: ['claude', 'antigravity'] };
// Tools that write no files, edits or commands (run on demand): --remove-tools only drops them from the saved setup.
const STATELESS_TOOLS = ['codeburn', 'egm'];

const REAL_HOME = os.homedir();

// PowerShell passes a leading ~ literally (#872). Expand only ~, ~/ and ~\ (not ~user); other values are left as they are.
function expandTilde(value, home) {
  if (value !== '~' && !value.startsWith('~/') && !value.startsWith('~\\')) return value;
  return path.join(home, value.slice(2));
}

const PATH_OPTIONS = new Set(['--home', '--project', '--custom-file']);

function parseArgs(argv) {
  const o = {
    command: 'install', dryRun: false, yes: false, agents: null, tools: null, privacy: null, profile: null,
    lang: null, home: os.homedir(), exec: true, shell: null, adhdAlways: null, ponytailMode: null, node: null,
    networkPreset: null, networkFlags: {}, gh: null, bun: null, terminals: null, app: false, cursorApp: false, core: true,
  };
  const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // A value option needs its value: a missing one, or another flag in its place, is a usage error (#891).
    const next = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs ${PATH_OPTIONS.has(a) ? 'a path' : 'a value'} (see --help)`);
      return v;
    };
    switch (a) {
      case '--dry-run': o.dryRun = true; break;
      case '--yes': case '-y': o.yes = true; break;
      case '--agents': o.agents = list(next()); break;
      case '--tools': o.tools = [...new Set([...MINIMAL_TOOLS, ...list(next())])]; break;
      case '--all-tools': o.tools = [...MINIMAL_TOOLS, ...OPTIONAL_TOOLS]; break;
      case '--no-tools': o.tools = []; break;
      case '--no-core': o.core = false; break;
      case '--terminal': o.terminals = parseTerminal(next()); break;
      case '--install-terminal': o.installTerminals = parseTerminal(next()); break;
      case '--install-harness': o.installHarnesses = list(next()); break;
      case '--bun': o.bun = true; break;
      case '--no-bun': o.bun = false; break;
      case '--antigravity-app': o.app = true; break;
      case '--no-app': o.app = false; break; // the default; kept as an alias
      case '--antigravity-ide': o.ideRetired = true; break; // #898: accepted, installs nothing
      case '--cursor-app': o.cursorApp = true; break;
      case '--privacy': o.privacy = next(); fromPrivacy(o.privacy); break;
      case '--gh': o.gh = true; break;
      case '--no-gh': o.gh = false; break;
      case '--json': o.json = true; break;
      case '--verbose': o.verbose = true; break;
      case '--network': o.networkPreset = onOff(a, next()); break;
      case '--telemetry': o.networkFlags.telemetry = onOff(a, next()); break;
      case '--auto-update': o.networkFlags.autoUpdate = onOff(a, next()); break;
      case '--outbound': o.networkFlags.outbound = onOff(a, next()); break;
      case '--profile': o.profile = next(); break;
      case '--lang': o.lang = next(); break;
      case '--home': o.home = path.resolve(expandTilde(next(), os.homedir())); break;
      case '--project': o.project = next(); if (!o.project?.trim()) throw new Error('--project needs a path: the value is empty'); break;
      case '--node': o.node = next().replace(/^v/, ''); break;
      case '--no-exec': o.exec = false; break;
      case '--shell': o.shell = next(); if (!['default', 'git-bash'].includes(o.shell)) throw new Error('--shell takes default or git-bash'); break;
      case '--adhd-always': o.adhdAlways = true; break;
      case '--no-adhd-always': o.adhdAlways = false; break;
      case '--ponytail-mode': o.ponytailMode = next(); if (!['lite', 'full', 'ultra', 'off'].includes(o.ponytailMode)) throw new Error('--ponytail-mode takes lite, full, ultra or off'); break;
      case '--update': o.command = 'update'; break;
      case '--finish': o.finish = true; break;
      case '--no-finisher': o.noFinisher = true; break;
      case '--wait-finish': o.command = 'wait-finish'; break; // internal: the background finisher (scripts/lib/finisher.mjs)
      case '--finisher-token': o.finisherToken = next(); break; // internal: names that waiter in finisher.json
      case '--add-tools': o.command = 'update'; o.addTools = list(next()); break;
      case '--remove-tools': o.command = 'remove-tools'; o.removeTools = list(next()); break;
      case '--remove-agents': o.command = 'remove-agents'; o.removeAgents = list(next()); break;
      case '--uninstall': o.command = 'uninstall'; break;
      case '--doctor': o.command = 'doctor'; break;
      case '--no-mcp': o.noMcp = true; break;
      case '--custom-file': o.customFile = next(); if (!o.customFile.trim()) throw new Error('--custom-file needs a path: the value is empty'); break;
      case '--usage': o.command = 'usage'; break;
      case '--help': case '-h': o.command = 'help'; break;
      case '--version': o.command = 'version'; break;
      default: throw new Error(`unknown option ${a} (see --help)`);
    }
  }
  // Tilde goes under --home, which may come before or after these flags; a relative path stays relative to the cwd.
  if (o.customFile) o.customFile = path.resolve(expandTilde(o.customFile, o.home));
  if (o.project) o.project = fs.realpathSync(path.resolve(expandTilde(o.project, o.home)));
  if (o.installHarnesses) {
    const unknown = o.installHarnesses.filter((h) => !INSTALLABLE_HARNESSES.includes(h));
    if (unknown.length) throw new Error(`unknown harnesses: ${unknown.join(', ')} (available: ${INSTALLABLE_HARNESSES.join(', ')})`);
  }
  if (!o.core && o.tools) o.tools = o.tools.filter((t) => !MINIMAL_TOOLS.includes(t));
  const gone = [...(o.tools ?? []), ...(o.addTools ?? [])].find((t) => RETIRED_TOOLS[t]?.use);
  if (gone) throw new Error(`${gone} was removed in ${RETIRED_TOOLS[gone].version}: use --tools ${RETIRED_TOOLS[gone].use} (${TOOL_INFO[RETIRED_TOOLS[gone].use].replace(/:.*/, '')}). --update removes the entries lean-agents wrote for it.`);
  return o;
}

const HELP = `Usage: lean-agents [options]

  --dry-run              Show every file change and command; change nothing
  --yes                  Accept defaults without asking
  --agents a,b           ${Object.keys(ADAPTERS).join(', ')} (default: detected)
  --tools a,b            Optional tools on top of rtk and context-mode: ${[...OPTIONAL_TOOLS, ...OPT_IN_TOOLS].join(', ')}
  --all-tools / --no-tools  (--all-tools leaves out ${OPT_IN_TOOLS.join(', ')})
  --no-core              Leave out ${MINIMAL_TOOLS.join(' and ')}; install only the --tools you list
  --privacy standard|strict  Same as --network on / --network off
  --network on|off       Preset for telemetry, auto-updates and other outbound calls
  --telemetry on|off, --auto-update on|off, --outbound on|off
  --profile github-copilot|none  Model profile for OpenCode 2 (none: set the subagent models yourself)
  --lang en|es           Language for rules and replies
  --terminal warp|orca|both|none
  --install-terminal warp|orca|both  Experimental, not CI-proven: also install the app (macOS/Windows) and keep it updated
                         (Orca and Warp on Windows: pinned, sha256-checked; Warp on macOS: Homebrew cask)
  --install-harness claude,opencode-v2,antigravity  Experimental, not CI-proven: install missing harnesses at their pins; only lean-owned harnesses update or uninstall
  --gh / --no-gh         Install GitHub CLI (gh) if missing (default: on)
  --bun / --no-bun       Install Bun for Context Mode (default: on)
  --antigravity-app      With Antigravity: also install the Antigravity App when missing (brew cask antigravity / winget
                         Google.Antigravity; Linux: download link). Never on a managed machine (admin_settings.json)
  --no-app               (default) no Antigravity App; accepted alias
  --antigravity-ide      no longer installs anything: the Antigravity IDE is not offered since 2.9.0 (use --antigravity-app)
  --cursor-app           With Cursor: also install the Cursor app when missing (opt-in)
  --shell default|git-bash  OpenCode 2 on Windows: set shell to Git Bash when found (default: git-bash)
  --adhd-always / --no-adhd-always  With i-have-adhd: use it on every answer (default: on)
  --ponytail-mode lite|full|ultra|off  With ponytail: its default mode (default: lite)
  --project <dir>        Write shared team files into one repository (AGENTS.md, .github/, .vscode/, .cursor/);
                         no --agents, no Node moves, no terminal apps, no commands run
  --node <version>       Use this installed Node version for Node-based tools (moves existing tools)
  --no-exec              Run no external commands
  --verbose              Print every command's output (default: one line per step, log under state dir)
  --json                 With --dry-run, --doctor or --yes: print one JSON object on stdout
  --update               Re-apply saved choices and update all managed tools/pins in one command
  --finish               With --update: finish the steps an earlier --update left for an agent that was open
  --no-finisher          With --update: do not start the background check that runs --update --finish once those agents close
  --add-tools a,b        --update that also adds these tools to your saved setup
  --remove-tools a,b     Remove these tools only (plan, confirm, undo their commands/files)
  --remove-agents a,b    Remove these agents only (plan, confirm, undo their files/commands)
  --uninstall            Undo everything lean-agents changed
  --doctor               Check the install
  --no-mcp               With --doctor: start no MCP server (no mcp list, opencode debug config or npx codeburn)
  --custom-file <path>   Custom MCP servers for every agent (default: <config>/lean-agents/custom.json, optional)
  --usage                Print GitHub Copilot credits left (one gh call, no model request)
  --version              Print the lean-agents version
`;

const NO_INPUT = 'no terminal to ask on: pass --yes to accept the defaults, or --dry-run with --agents and --tools to preview';
const DRY_RUN_HINT = 'to apply from a non-interactive shell, add --yes';

function ttyInput() {
  if (process.stdin.isTTY) return process.stdin;
  const fake = process.env.LEAN_AGENTS_TEST === '1' ? process.env.LEAN_TTY : undefined;
  if (fake === '1') return process.stdin;
  if (fake === '0') return null;
  try { return new tty.ReadStream(fs.openSync(process.platform === 'win32' ? 'CONIN$' : '/dev/tty', 'r')); } catch { return null; }
}
function hasTty() {
  const input = ttyInput();
  if (input && input !== process.stdin) input.destroy();
  return Boolean(input);
}

async function prompter(yes) {
  if (yes) return { ask: async (_q, def) => def, select: async ({ def }) => def, multi: async ({ defaults }) => defaults, close() {} };
  const input = ttyInput() ?? process.stdin;
  if (canUseMenus(input)) return menuPrompter(input);
  const rl = readline.createInterface({ input, output: process.stdout });
  const noInput = () => new Error(NO_INPUT);
  let closed = false;
  let fail = null;
  rl.once('close', () => { closed = true; fail?.(noInput()); });
  const ask = (q, def) => new Promise((res, rej) => {
    if (closed) return rej(noInput());
    fail = rej;
    rl.question(`${q} [${def}] `, (a) => res(a.trim() || def));
  });
  return {
    tty: Boolean(input.isTTY),
    ask,
    select: ({ ask: q, def }) => ask(q, def),
    multi: async ({ items, defaults }) => {
      const picked = [];
      for (const it of items) if (yesNo(await ask(it.ask, defaults.includes(it.value) ? 'y' : 'n'))) picked.push(it.value);
      return picked;
    },
    close: () => { fail = null; rl.close(); if (input !== process.stdin) input.destroy(); },
  };
}
const yesNo = (a) => /^(y|yes|s|si|sí)$/i.test(a);

let project = null;
function stateDir(home) {
  if (project) return projectStateDir(home, project);
  return path.join(home, '.config', 'lean-agents');
}
const writeRoots = (o) => [o.home, o.project, configHome(o.home), envDir(o.home, 'COPILOT_HOME', null)].filter(Boolean);
function readState(home) {
  const f = path.join(stateDir(home), 'state.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

const NODE_VERSION = process.env.LEAN_AGENTS_NODE ?? process.versions.node;
const NODE_TOOLS = [['context-mode', 'context-mode']];

const NETWORK_INFO = { telemetry: 'telemetry and error reports', autoUpdate: 'auto-updates', outbound: 'other outbound calls (session sharing, feedback, built-in providers)' };

async function chooseNetwork(o, saved, p, keptNetwork, keptLines) {
  const typed = fromPrivacy(o.privacy);
  const keptNet = keptNetwork?.network ?? fromPrivacy(keptNetwork?.privacy);
  const keptBase = !o.networkPreset && !typed && keptNet ? keptNet : null;
  let base = o.networkPreset ? preset(o.networkPreset) : typed ?? keptBase ?? saved?.network ?? fromPrivacy(saved?.privacy);
  if (!base && !Object.keys(o.networkFlags).length) {
    const a = await p.select({
      ask: 'Network: off (enterprise PC: no telemetry, auto-updates or sharing), on (personal PC), or choose per category?',
      message: 'Telemetry, auto-updates and other outbound calls',
      options: [
        { value: 'off', label: 'All off', hint: 'enterprise PC' },
        { value: 'on', label: 'All on', hint: 'personal PC, nothing changes' },
        { value: 'choose', label: 'Choose per category' },
      ],
      def: 'on',
    });
    if (a === 'off' || a === 'on') base = preset(a);
    else if (a === 'choose') {
      base = {};
      for (const c of CATEGORIES) base[c] = yesNo(await p.ask(`Keep ${NETWORK_INFO[c]} on?`, 'y')) ? 'on' : 'off';
    } else throw new Error(`network takes off, on or choose, not "${a}"`);
  }
  o.network = { ...(base ?? preset('on')), ...o.networkFlags };
  o.keepUpdater = o.network.autoUpdate === 'on';
  o.privacy = privacyOf(o.network);
  // #870: a plain re-run keeps the saved network instead of the "on" default, so name it in the kept line.
  if (keptBase && base === keptBase && CATEGORIES.some((c) => !(c in o.networkFlags))) {
    const sameAll = CATEGORIES.every((c) => o.network[c] === o.network[CATEGORIES[0]]);
    keptLines.push(`network ${sameAll ? o.network[CATEGORIES[0]] : CATEGORIES.map((c) => `${c} ${o.network[c]}`).join(', ')}`);
  }
  if (o.network.autoUpdate === 'on') o.retiredKeys = [...(o.retiredKeys ?? []), ['env', 'DISABLE_AUTOUPDATER'], ['update']];
}

// Settings keys an older release wrote for a tool that is gone; --update takes each back only while its value is still ours.
const RETIRED_KEYS = { 'code-mode': [['env', 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE']] };

async function choose(o, saved, kept, keptLines) {
  const p = await prompter(o.yes || (o.dryRun && (o.json || !process.stdin.isTTY)));
  const agentsGiven = Boolean(o.agents);
  if (!o.agents) {
    o.agents = saved?.agents ? [...saved.agents] : [];
    if (!saved) {
      const detected = detectAgents();
      const supported = Object.keys(detected).filter((a) => ADAPTERS[a]);
      const items = supported.map((a) => ({ value: a, label: `${a} ${detected[a]}`, ask: `Configure ${a} ${detected[a]}?` }));
      if (items.length) o.agents.push(...await p.multi({ message: 'Agents to configure (space to toggle, enter to confirm)', items, defaults: supported }));
    }
  }
  // Drop retired agent names from older state.json files gracefully on --update.
  if (saved) o.agents = o.agents.filter((a) => ADAPTERS[a]);
  for (const h of o.installHarnesses ?? []) {
    if (ADAPTERS[h] && !o.agents.includes(h)) o.agents.push(h);
  }
  if (!agentsGiven && !saved && !o.agents.length) {
    console.log('No supported agent found on PATH (claude, opencode, agy, code, cursor-agent). Use --agents to configure anyway.');
  }
  for (const a of o.agents) if (!ADAPTERS[a]) throw new Error(`agent "${a}" is not supported (available: ${Object.keys(ADAPTERS).join(', ')})`);

  const known = [...MINIMAL_TOOLS, ...OPTIONAL_TOOLS, ...OPT_IN_TOOLS];
  const removed = (saved?.tools ?? []).filter((t) => !known.includes(t));
  o.retiredKeys = removed.flatMap((t) => RETIRED_KEYS[t] ?? []);
  if (!o.tools) {
    for (const t of removed) console.log(RETIRED_KEYS[t] ? `${t} was removed in ${retiredIn(t)}: removing its settings` : `${t} was removed in ${retiredIn(t)}: dropped from your tools; \`--remove-tools ${t}\` undoes what it installed`);
    o.tools = saved?.tools ? saved.tools.filter((t) => known.includes(t)) : (o.core ? [...MINIMAL_TOOLS] : []);
    if (!saved) {
      const offered = [...OPTIONAL_TOOLS, ...OPT_IN_TOOLS];
      const items = offered.map((t) => ({ value: t, label: t, hint: `${EXPERIMENTAL_TOOLS.includes(t) ? 'experimental: ' : ''}${TOOL_INFO[t].replace(/^[^:]+: /, '')}`, ask: `Add ${TOOL_INFO[t]}?` }));
      const message = o.core ? `Optional tools (${MINIMAL_TOOLS.join(' and ')} are always included)` : 'Tools (--no-core: nothing else is added)';
      o.tools.push(...await p.multi({ message, items, defaults: [] }));
    }
  }
  if (o.addTools) o.tools = [...new Set([...o.tools, ...o.addTools])];
  if (o.agents.includes('opencode-v2') && !o.tools.includes('copilot-usage')) {
    const meters = copilotMeterEntries(path.join(configHome(o.home), 'opencode'), { home: o.home });
    if (meters.length) {
      const a = await p.ask('A hand-made copilot-usage TUI plugin is not loaded on OpenCode 2. Replace it with the managed copilot-usage tool? [y/n]', 'y');
      if (yesNo(a)) o.tools.push('copilot-usage');
    }
  }
  if (!o.core) o.tools = o.tools.filter((t) => !MINIMAL_TOOLS.includes(t));
  const unknown = o.tools.filter((t) => !known.includes(t));
  if (unknown.length) throw new Error(`unknown tools: ${unknown.join(', ')} (available: ${known.join(', ')})`);
  for (const [t, agent] of Object.entries(AGENT_ONLY)) {
    if (o.tools.includes(t) && !o.agents.includes(agent)) {
      console.log(`${t} skipped: it only works with ${agent}, which is not configured.`);
      o.tools = o.tools.filter((x) => x !== t);
    }
  }
  for (const [t, agents] of Object.entries(AGENT_SUPPORT)) {
    if (o.tools.includes(t) && !o.agents.some((a) => agents.includes(a))) {
      console.log(`${t} skipped: it only works with ${agents.join(' or ')}, neither of which is configured.`);
      o.tools = o.tools.filter((x) => x !== t);
    }
  }
  o.chosenTools = o.tools;
  // #870: a plain re-run has no saved state to choose from, so these four come from `kept` (the previous run's
  // options) instead: agents, tools and everything else are chosen again exactly as a first run would.
  if (o.tools.includes('i-have-adhd')) {
    if (o.adhdAlways == null && kept?.adhdAlways != null) keptLines.push(`adhdAlways ${kept.adhdAlways}`);
    o.adhdAlways ??= kept?.adhdAlways ?? saved?.adhdAlways ?? yesNo(await p.ask('Use i-have-adhd on every answer?', 'y'));
  }
  if (o.tools.includes('ponytail')) {
    if (o.ponytailMode == null && kept?.ponytailMode != null) keptLines.push(`ponytailMode ${kept.ponytailMode}`);
    o.ponytailMode ??= kept?.ponytailMode ?? saved?.ponytailMode ?? (await p.select({ ask: 'Ponytail default mode (lite/full/ultra/off)?', message: 'Ponytail default mode', options: ['lite', 'full', 'ultra', 'off'].map((v) => ({ value: v })), def: 'lite' }));
  }

  const needs = Object.fromEntries(NODE_TOOLS.filter(([tool]) => o.tools.includes(tool)).map(([tool, pin]) => [tool, { node: nodeRange(pin) }]));
  const nvm = findNvm({ env: process.env, home: o.home, platform: process.platform, realHome: REAL_HOME });
  o.nvm = nvm;
  const prevLeanNode = readState(o.home)?.leanNode;
  if (o.node) {
    const installed = nvm ? installedNodes(nvm) : [];
    const target = installed.find((n) => n.version === o.node) ?? (NODE_VERSION === o.node ? nodeFromPath(process.execPath, NODE_VERSION) : null);
    if (!target) throw new Error(`Node ${o.node} is not installed`);
    const bad = Object.entries(needs).find(([, range]) => !satisfies(target.version, range.node));
    if (bad) throw new Error(`Node ${o.node} does not satisfy ${bad[0]} (${bad[1].node})`);
    o.leanNode = { version: target.version, path: target.node };
    if (prevLeanNode && (prevLeanNode.version !== o.leanNode.version || prevLeanNode.path !== o.leanNode.path)) {
      o.moveLeanNodeFrom = prevLeanNode;
    }
    o.toolNode = target.version !== NODE_VERSION || target.node !== process.execPath ? { ...target, nvmDir: nvm?.dir } : null;
  } else if (Object.keys(needs).length > 0) {
    if (prevLeanNode?.path && fs.existsSync(prevLeanNode.path) && Object.values(needs).every((r) => satisfies(prevLeanNode.version, r.node))) {
      o.leanNode = prevLeanNode;
      o.toolNode = o.leanNode.version !== NODE_VERSION || o.leanNode.path !== process.execPath
        ? { ...nodeFromPath(o.leanNode.path, o.leanNode.version), nvmDir: nvm?.dir }
        : null;
    } else if (Object.values(needs).every((r) => satisfies(NODE_VERSION, r.node))) {
      o.leanNode = { version: NODE_VERSION, path: process.execPath };
      o.toolNode = null;
    } else {
      const fits = satisfyingNodes(needs, nvm);
      if (fits.length > 1) {
        const newest = fits.at(-1);
        const ver = await p.select({
          ask: `Select Node for lean tools (${fits.map((n) => n.version).join(', ')})?`,
          message: 'Select Node for lean tools',
          options: [...fits].reverse().map((n) => ({ value: n.version, label: `Node ${n.version}` })),
          def: newest.version,
        });
        const chosen = fits.find((n) => n.version === ver) ?? newest;
        o.leanNode = { version: chosen.version, path: chosen.node };
        o.toolNode = { ...chosen, nvmDir: nvm?.dir };
      } else if (fits.length === 1) {
        o.leanNode = { version: fits[0].version, path: fits[0].node };
        o.toolNode = { ...fits[0], nvmDir: nvm?.dir };
      } else {
        const resolved = resolveToolNodes({ pins: needs, active: NODE_VERSION, nvm, latest: (major) => nvmLatest(nvm, major, { run: quiet }) });
        for (const s of resolved.skipped) console.log(s.line);
        o.tools = o.tools.filter((t) => !resolved.skipped.some((s) => s.tool === t));
        o.toolNode = resolved.toolNode && { ...resolved.toolNode, nvmDir: nvm.dir };
        if (o.toolNode) o.leanNode = { version: o.toolNode.version, path: o.toolNode.node };
      }
    }
  } else if (prevLeanNode) {
    o.leanNode = prevLeanNode;
  }
  if (o.toolNode && o.agents.includes('claude') && o.tools.includes('context-mode')) console.log('Context Mode on Claude Code runs as an MCP server on its own Node: its hooks and skills (the plugin) are not installed.');

  // The flag itself, before the saved choice fills o.installTerminals in below.
  const requestedTerminals = o.installTerminals ? [...o.installTerminals] : [];
  o.adoptedTerminals = [...new Set([...(saved?.adoptedTerminals ?? []), ...(o.adoptedTerminals ?? [])])];
  o.declinedTerminals = [...new Set([...(saved?.declinedTerminals ?? []), ...(o.declinedTerminals ?? [])])];
  const canInstallApps = o.home === REAL_HOME && (process.platform === 'darwin' || process.platform === 'win32');
  if (o.project) {
    o.terminals = [];
    o.installTerminals = [];
  } else if (!o.terminals) {
    const found = detectTerminals(o.home, { system: o.home === REAL_HOME });
    o.terminals = saved ? saved.terminals ?? [] : found;
    o.installTerminals = o.installTerminals ?? saved?.installTerminals ?? [];
    const missing = canInstallApps && !saved ? TERMINALS.filter((t) => !found.includes(t) && !o.installTerminals.includes(t)) : [];
    if (!saved && (found.length || missing.length)) {
      const items = [
        ...found.map((t) => ({ value: t, label: `${t} integration (app already installed)`, ask: `Add the ${t} agent integration?` })),
        ...missing.map((t) => ({ value: t, label: `Install ${t} + integration`, ask: `Install the ${t} app and its agent integration?` })),
      ];
      const picked = await p.multi({ message: 'Terminals (Orca, Warp)', items, defaults: found });
      o.installTerminals = [...new Set([...o.installTerminals, ...picked.filter((t) => missing.includes(t))])];
      o.terminals = picked;
    }
    o.terminals = [...new Set([...o.terminals, ...o.installTerminals])];
  } else {
    o.installTerminals = o.installTerminals ?? saved?.installTerminals ?? [];
    o.terminals = [...new Set([...o.terminals, ...o.installTerminals])];
  }
  let appVersions;
  const installedApps = () => (appVersions ??= installedAppVersions({ home: o.home, platform: process.platform, system: o.home === REAL_HOME, run: o.exec ? quiet : () => ({ ok: false, out: '' }) }));
  const appPresent = (t) => Boolean(installedApps()[t] || installedAppPath({ home: o.home, app: t, platform: process.platform, system: o.home === REAL_HOME }) || detectTerminals(o.home, { system: o.home === REAL_HOME }).includes(t));
  // --install-terminal for an app the user installed themselves adopts it: updates follow the pin, --uninstall leaves it on disk.
  if (!o.project) {
    for (const t of requestedTerminals) {
      if (!(saved?.installTerminals ?? []).includes(t) && appPresent(t)) o.adoptedTerminals = [...new Set([...o.adoptedTerminals, t])];
    }
  }
  if (o.command === 'update' && !o.project) {
    // Keep the apps this install manages and add the ones --install-terminal asks for now.
    o.installTerminals = [...new Set([...(saved?.installTerminals ?? []), ...requestedTerminals])];
    o.terminals = [...new Set([...o.terminals, ...o.installTerminals])];
    // An explicit --install-terminal overrides an earlier "no".
    o.declinedTerminals = o.declinedTerminals.filter((a) => !requestedTerminals.includes(a));
    const apps = installedApps();
    const rows = appUpdateRows({ pins: PINS, installed: apps, managed: saved?.installTerminals ?? [], platform: process.platform });
    // --dry-run never asks: it plans adoptions, and non-interactively the hint names the flag.
    const canAsk = !o.yes && !o.dryRun;
    for (const row of rows) {
      if (row.action === 'update') continue;
      // A temp home cannot adopt an app (`--install-terminal` is refused there), so the hint is not a finding to report.
      if (o.home !== REAL_HOME) continue;
      const action = appAdoptAction({ row, requested: requestedTerminals, declined: o.declinedTerminals, canAsk });
      const answer = action === 'ask' ? await p.ask(appAdoptQuestion(row), 'n') : null;
      // A user-installed app: adopt it only on a yes, or when --install-terminal names it. Undo then leaves it alone.
      if (action === 'adopt' || (action === 'ask' && yesNo(answer))) {
        o.installTerminals = [...new Set([...o.installTerminals, row.app])];
        o.adoptedTerminals = [...new Set([...o.adoptedTerminals, row.app])];
        row.action = 'update';
        row.reason = null;
      } else {
        if (action === 'ask') o.declinedTerminals = [...new Set([...o.declinedTerminals, row.app])];
        // Same channel as the other update notes, so --json stdout stays one JSON object.
        (o.json ? console.error : console.log)(appAdoptHint(row));
      }
    }
    for (const row of rows) {
      if (row.action !== 'update' || row.app !== 'orca') continue;
      const target = appUpdateTarget({
        home: o.home, app: 'orca', platform: process.platform, system: o.home === REAL_HOME,
        running: o.exec && o.home === REAL_HOME && appRunning({ app: 'orca' }),
      });
      if (target.blocked) {
        row.action = 'held';
        row.reason = target.blocked;
      } else if (target.path) {
        o.appPaths = { ...o.appPaths, orca: target.path };
      }
    }
    o.appRows = rows;
    o.appUpdates = rows.filter((r) => r.action === 'update').map((r) => r.app);
  }
  if (o.installTerminals?.length && !canInstallApps) {
    for (const t of o.installTerminals) console.log(`! ${t} app: not installed (${o.home === REAL_HOME ? `unsupported platform ${process.platform}` : 'temp home'})`);
  }

  await chooseNetwork(o, saved, p, kept, keptLines);
  if (o.network.outbound === 'off' && o.tools.includes('copilot-usage')) {
    console.log('copilot-usage calls api.github.com with your gh login; --outbound off does not block it.');
  }
  o.gh ??= saved?.gh ?? (!which('gh') && yesNo(await p.ask('Install GitHub CLI (gh)? You log in yourself afterwards', 'y')));
  if (o.tools.includes('copilot-usage') && !o.gh && !which('gh')) console.log('copilot-usage needs gh to read your credits: install it yourself (https://cli.github.com/) and run gh auth login.');
  if (o.tools.includes('context-mode') && !o.project) o.bun ??= saved?.bun ?? (bunPresent(o.home) || yesNo(await p.ask('Install Bun so Context Mode runs faster?', 'y')));
  o.lang ??= saved?.lang ?? (await p.select({ ask: 'Language for rules and replies (en/es)?', message: 'Language for rules and replies', options: [{ value: 'en', label: 'English' }, { value: 'es', label: 'Español' }], def: 'en' }));
  if (o.agents.includes('opencode-v2') && !o.profile) {
    const profiles = OPENCODE_PROFILES;
    const from = kept?.agents?.includes('opencode-v2') ? kept : saved?.agents?.includes('opencode-v2') ? saved : null;
    if (from) keptLines?.push(`profile ${from.profile ?? 'none'}`);
    o.profile = from ? from.profile ?? 'none' : (await p.select({ ask: `OpenCode model profile (${profiles.join(', ')})?`, message: 'OpenCode model profile', options: profiles.map((v) => ({ value: v })), def: 'none' }));
  }
  // Passed, typed or saved by an older release: stop before anything is written, so no subagent silently loses its model.
  if (o.profile && !OPENCODE_PROFILES.includes(o.profile)) throw new Error(`OpenCode profile "${o.profile}" is unknown or was removed: only github-copilot and none are offered. Nothing was changed. Run again with --profile github-copilot, or --profile none and set the models yourself.`);
  if (o.profile === 'none') o.profile = null;
  o.shell ??= saved?.shell ?? 'git-bash';
  return p;
}

function buildPlan(o) {
  if (o.project) {
    const r = projectPlan(ROOT, o.project, o);
    return { planned: plan(r.actions, writeRoots(o), readState(o.home)?.files), commands: r.commands, warnings: [] };
  }
  o.prior = readState(o.home)?.commands ?? [];
  const directCtx = !o.toolNode && o.tools.includes('context-mode')
    ? resolveWindowsContextMode({ platform: process.platform, execPath: process.execPath, env: process.env, nvm: o.nvm, exec: o.exec })
    : null;
  const core = useUvTool(useToolNode(loadCore(ROOT), o.toolNode ?? directCtx, o.nvm), serenaBin(o.home, { realHome: o.home === REAL_HOME }));
  const rulesPath = path.join(stateDir(o.home), 'AGENTS.md');
  const rules = renderRules(ROOT, o);
  const actions = [{ kind: 'file', path: rulesPath, content: rules }];
  const commands = [];
  const warnings = [];
  // #777: a step an adapter plans ahead of every command (Claude Code's removal of its 2.6.0 MCP server, before the skill step).
  const before = [];
  for (const agent of o.agents) {
    const profile = loadProfile(ROOT, FIXED_PROFILE[agent] ?? o.profile);
    const r = ADAPTERS[agent]({ home: o.home, core, profile, opts: { ...o, before }, rules, adhdCommand: adhdCommand(o.home), rulesPath: rulesPath.split(path.sep).join('/') });
    actions.push(...r.actions);
    commands.push(...r.commands.map((c) => ({ ...c, agent })));
    warnings.push(...(r.warnings ?? []));
  }
  commands.unshift(...before.map((c) => ({ ...c, agent: 'claude' })));
  // #816: custom skills ride the same file as the team servers, one Skills CLI step per selected agent. The command
  // carries its own `customSkill` marker and `agent`, so state.json keeps them for --uninstall, --remove-agents and --doctor.
  commands.push(...customSkillCommands(o.agents, o.customSkills));
  commands.push(...leanUpdateCommands(o.agents), ...setupDoctorCommands(o.agents), ...cleanSlateCommands(o.agents));
  if (o.tools.includes('lean-team')) {
    actions.push(leanTeamRosterAction(o.home));
    commands.push(...leanTeamCommands(o.agents));
  }
  if (o.tools.includes('egm')) commands.push(...egmCommands(o.agents));
  commands.push(...terminalCommands({ home: o.home, terminals: o.terminals, installTerminals: o.installTerminals, updateApps: o.appUpdates, adoptedTerminals: o.adoptedTerminals, appPaths: o.appPaths, agents: o.agents, network: o.network, system: o.home === REAL_HOME, platform: process.platform, ...(o.path && { env: { ...process.env, PATH: o.path } }), ...(!o.exec && { run: () => ({ ok: false, out: '' }) }) }));
  actions.push(...gitBashActions({ home: o.home, terminals: o.terminals, agents: o.agents }));
  if (o.bun && o.network.telemetry === 'off') {
    actions.push({ kind: 'block', toml: true, path: path.join(o.home, '.bunfig.toml'), body: 'telemetry = false' });
  }
  return { planned: plan(actions, writeRoots(o), readState(o.home)?.files), commands, warnings };
}

// A prereq already on PATH is skipped, unless the tool is its own binary (rtk) or the Playwright CLI and its pin moved. npx and uvx
// tools share a runner, so a moved pin needs no step of its own. The Playwright CLI records `bin` as `playwright-cli`, the binary
// npm puts on PATH, while its sink is the `playwright` tool (playwright-cli.mjs): once lean installed it, a moved pin reinstalls it.
// #839: rtk and context-mode are lean-owned and planned by ownedToolStep.
const OWNED = new Set(OWNED_TOOLS);
const prereqSkip = (c, behind, prior = []) => {
  if (!c.bin || !which(c.bin)) return false;
  // #865: the CLI's pin is the `playwright` tool's (pins.mjs PIN_TOOL), also when `playwright-extension` installed it.
  const cli = c.bin === CLI_TOOL;
  if (!behind.has(cli ? 'playwright' : c.tool)) return true;
  return !(c.bin === c.tool || (c.installed && prior.some((p) => p.ok && p.installed && (p.tool === c.tool || (cli && p.source === PACKAGE)))));
};

// --update leaves a step that succeeded before and whose pin did not move (#724). Only the steps below keep their record when
// something is already there (skipIfExists or skipIfOutput); every other step, and every REPEATABLE one with nothing there,
// runs again. `prior` is empty outside --update (a plain re-run repeats everything) and after a lean-agents upgrade (a release
// can change a step's arguments without moving a pin).
const REPEATABLE = (a) => (a[0] === 'claude' && a[1] === 'plugin' && (a[2] === 'install' || (a[2] === 'marketplace' && a[3] === 'add')))
  || (a[0] === 'rtk' && a[1] === 'init') || (a[0] === 'npx' && a.some((x) => /^skills(@|$)/.test(x)) && a.includes('add'));
const pinSkip = (c, behind, prior) => Boolean(c.tool && c.run?.length && c.run.every(REPEATABLE)
  && !behind.has(c.tool) && !behind.has(`${c.tool}-cli`) // the Orca skill's pin is orca-cli; pinTool() has no mapping for it
  && !(c.desc?.startsWith('playwright-cli skill for ') && behind.has('playwright')) // #865: the skill rides the CLI's pin for playwright-extension too
  && prior?.some((r) => r.ok && r.desc === c.desc));

function prereqCommands(o, behind = new Set()) {
  const pm = packageManager();
  // #777: the Playwright CLI is a global npm install at the pin, like context-mode's; it goes before the agent steps.
  // A pin that moved reinstalls, even where a copy is on PATH (a re-run keeps the copy the user has).
  // The undo names the prefix this install uses (npm's env setting, or `npm prefix -g` on a real run).
  const npmPrefix = () => process.env.NPM_CONFIG_PREFIX || process.env.npm_config_prefix || (o.exec && !o.dryRun && ((r) => r.ok && r.out.trim().split(/\r?\n/)[0])(quiet(['npm', 'prefix', '-g']))) || null;
  // #843: `playwright-extension` for EXT_AGENTS installs the same CLI, tagged with that tool unless `playwright` is selected.
  const pwTool = cliTool(o.tools, o.agents);
  // #863: the prefix is only for the undo of an install lean runs, so `npm prefix -g` is not asked when a copy stays as it is.
  const present = Boolean(pwTool && which(CLI_TOOL, o.path ? { ...process.env, PATH: o.path } : process.env) && !behind.has('playwright'));
  const out = pwTool ? cliCommands(o.agents, { present, prefix: present ? null : npmPrefix(), tool: pwTool }) : [];
  const tn = o.toolNode;
  const oc = o.agents.some((a) => a.startsWith('opencode'));
  if (tn?.install) out.push({ tool: 'node', desc: `install Node ${tn.install} with nvm (your default Node stays as it is)`, run: [nvmInstallArgv(tn.install)], undo: [], env: nvmEnv(tn.nvmDir) });
  const prior = readState(o.home)?.commands ?? [];
  const mine = (t) => ownsTool({ commands: prior }, t);
  for (const t of [...o.tools, ...(o.gh ? ['gh'] : [])]) {
    // #839: an owned tool is installed at its pin, once. A copy already on PATH that state.json does not credit to lean-agents
    // is the user's: no step, so nothing installs over it and nothing is ever undone. A copy lean-agents installed is skipped
    // like any prereq already there (`bin`, or `skipIfExists` on the tool Node) unless its pin moved.
    if (OWNED.has(t)) {
      if (which(t) && !mine(t)) continue;
      // The rtk step comes from the package manager; context-mode is the tool Node's own npm (skipped while its package.json is
      // there), or `npm` on PATH when the active Node is already above the floor. Both are undone only while lean owns them.
      const step = t === 'rtk'
        ? ownedToolStep('rtk', { pin: rtkPin() })
        : tn
          ? { tool: t, owner: 'lean', oc: true, desc: `install context-mode on Node ${tn.version}`, run: [[tn.node, tn.npmCli, 'install', '-g', '--prefix', tn.dir, npmSpec('context-mode')]], undo: [[tn.node, tn.npmCli, 'uninstall', '-g', '--prefix', tn.dir, 'context-mode']], skipIfExists: path.join(tn.modules, 'context-mode', 'package.json'), env: toolEnv(tn) }
          : { tool: t, owner: 'lean', oc: true, desc: 'install context-mode', run: [['npm', 'install', '-g', npmSpec('context-mode')]], undo: [['npm', 'uninstall', '-g', 'context-mode']] };
      const { oc: loadedByOpenCode, ...plain } = step;
      if (step.manual) { out.push({ tool: t, desc: step.desc, run: [], undo: [], manual: true, ...(loadedByOpenCode && oc && { opencode: true }) }); continue; }
      // The reinstall at a moved pin takes the place of the record it follows: one lean-owned copy per tool.
      const replaces = prior.find((r) => r.ok && ownsTool({ commands: [r] }, t));
      out.push({ ...plain, ...(!plain.skipIfExists && { bin: t }), ...(loadedByOpenCode && oc && { opencode: true }), ...(replaces && { replaces }) });
      continue;
    }
    const p = prereqFor(t, pm);
    if (!p || prereqSkip({ tool: t, bin: p.bin }, behind)) continue;
    if (p.install) out.push({ tool: t, desc: `install ${p.bin}`, run: p.install, undo: [], optional: t === 'gh', bin: p.bin });
    else out.push({ tool: t, desc: `${p.bin} is missing: install it from ${p.manual}`, run: [], undo: [], manual: true, optional: t === 'gh', bin: p.bin });
  }
  // #919: one pinned Serena install every agent's MCP entry runs, after the uv prereq above. A team repo (--project) keeps uvx.
  if (o.tools.includes('serena') && !o.project) {
    // A `serena-agent` the user installed with uv (under any bin dir) is theirs: lean installs nothing over it.
    const realHome = o.home === REAL_HOME;
    const listed = !mine('serena') && /^serena-agent\s/m.test(quiet(['uv', 'tool', 'list'], 30000, uvToolEnv(o.home, { realHome })).out ?? '');
    const step = serenaInstallStep({ home: o.home, realHome, mine: mine('serena'), listed });
    if (!step) console.log('Serena: your own copy is installed (uv tool), so lean-agents leaves it as it is and does not own it.');
    const replaces = step && prior.find((r) => r.ok && ownsTool({ commands: [r] }, 'serena'));
    if (step) out.push({ ...step, ...(replaces && { replaces }) });
  }
  if (o.agents.includes('antigravity')) {
    for (const c of antigravityPrereqs(pm, process.platform, o.home, o.app)) {
      if (c.note) console.log(c.desc);
      else out.push({ tool: 'antigravity', undo: [], ...c });
    }
  }
  if (o.agents.includes('cursor') && o.cursorApp) {
    for (const c of cursorAppPrereqs(pm, process.platform, o.home)) {
      if (c.note) console.log(c.desc);
      else out.push({ tool: 'cursor-app', ...c });
    }
  }
  if (o.bun && o.tools.includes('context-mode') && !which('bun') && bunPresent(o.home)) {
    if (process.platform === 'win32') out.push(bunPathCommand(o.home));
    else console.log('! Bun is in ~/.bun/bin but not on PATH; Context Mode needs it on PATH here. Add that folder to PATH.');
  }
  if (o.bun && o.tools.includes('context-mode') && !bunPresent(o.home)) {
    const b = bunInstall(o.home, stateDir(o.home), process.platform, pm);
    if (b) out.push(b);
    else console.log('! Bun needs Homebrew on macOS (or Windows): install from https://bun.com/docs/installation. Context Mode will run on Node.');
  }
  if (o.moveLeanNodeFrom) {
    const nodeTools = new Set(NODE_TOOLS.map(([t]) => t));
    for (const c of o.prior ?? []) {
      if (!nodeTools.has(c.tool) || !ownsTool({ commands: [c] }, c.tool)) continue;
      // #839: the old copy's Node may also name the home (#759 masks it in the step's own output), so match `on Node <version>`.
      if (c.desc?.includes(`on Node ${o.moveLeanNodeFrom.version}`)) {
        out.push({ tool: c.tool, desc: `remove ${c.tool} from old Node ${o.moveLeanNodeFrom.version}`, run: c.undo, undo: [], env: c.env, removeCmdDesc: c.desc });
      }
    }
  }
  return out;
}

function retiringNames(o) {
  return ['lean-copilot-usage-statusline.mjs', ...(o.adhdAlways === false ? ['.i-have-adhd-always'] : [])];
}

function retiringPaths(state, o) {
  const names = retiringNames(o);
  return (state?.files ?? [])
    .filter((f) => f.kind === 'file' && names.includes(path.basename(f.path)) && fs.existsSync(f.path) && !retireKeep(f.path, state.files))
    .map((f) => f.path);
}

// What a JSON file edit changes, for --dry-run --json. A user's old value can hold a secret, so it is redacted by key and by text.
function jsonEdits(f, home) {
  const secret = /key|token|secret|pass|pwd|auth|cookie|session|credential/i;
  const secretFlag = /^--?[\w-]*(?:key|token|secret|pass|pwd|auth|cookie)[\w-]*$/i;
  // `hidden`: inside a whole env or headers object, where any name can hold a secret.
  const clean = (v, hidden = false) => {
    if (Array.isArray(v)) return v.map((x, i) => (secretFlag.test(v[i - 1]) ? '[redacted]' : clean(x, hidden)));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [redactText(k, { home }), secret.test(k) ? '[redacted]' : clean(x, hidden || /^(env|environment|headers)$/i.test(k))]));
    if (hidden) return '[redacted]';
    return typeof v === 'string' ? redactText(v.replace(/(--?[\w-]*(?:key|token|secret|pass|pwd|auth|cookie)[\w-]*(?:\s*=\s*|\s+))(?:"[^"]*"|'[^']*'|\S+)/gi, '$1[redacted]'), { home }) : v ?? null;
  };
  return f.applied.map((e) => {
    const key = e.path.join('.');
    // plan() drops `previous` for a legacy entry it moves for good, so read that one from the file.
    const previous = e.upgraded ? e.previous ?? e.path.reduce((v, k) => v?.[k], parse(f.before, [], { allowTrailingComma: true })) : e.previous;
    const [old, next] = e.mode === 'arrayAdd' ? [e.replaced, e.value]
      : e.mode === 'arrayRemove' ? [e.value]
        : e.mode === 'remove' ? [previous] : [previous, e.value];
    const hide = secret.test(key) || e.path.some((k) => /^(env|environment|headers)$/i.test(k));
    const safe = (v) => (hide && v != null ? '[redacted]' : clean(v));
    return { key: redactText(key, { home }), mode: e.mode ?? 'set', old: safe(old), new: safe(next) };
  });
}

function printJson(o, planned, commands, behind, retiring = []) {
  // Shared helpers: case-insensitive on Windows, so a `c:\` path cannot leak a `C:\` home (#717).
  const rel = (t) => homeRel(t, o.home);
  // Paths only: the machine-readable plan is run by a consumer, so masking the user or host word would mangle argv.
  const inText = (t) => tilde(t, o.home);
  const out = {
    agents: o.agents, tools: o.tools, privacy: o.privacy, lang: o.lang, profile: o.profile ?? null, terminals: o.terminals,
    gh: !!o.gh, bun: !!o.bun, network: o.network,
    files: planned.map((f) => ({ status: f.status, path: rel(f.path), note: f.note ?? null, ...(f.applied && { edits: jsonEdits(f, o.home) }) })),
    ...(retiring.length && { retiring: retiring.map((f) => ({ path: rel(f), note: 'removed only if still marked as managed' })) }),
    // A command that carries a secret (a team server's env in `claude mcp add-json`) is redacted like the human output.
    commands: commands.map((c) => ({ tool: c.tool ?? null, desc: inText(c.desc), agent: c.agent ?? null, ...(c.opencode && { opencode: true }), ...(c.filesOnly && { filesOnly: true }), ...(c.refresh && { refresh: c.refresh.map((a) => a.map((x) => redactText(inText(x), { home: o.home }))) }), run: [...c.run, ...(c.always ?? [])].map((a) => a.map((x) => redactText(inText(x), { home: o.home }))) })),
    ...(behind && { behind }),
    ...(o.customMcp?.length && { customMcp: redactCustomMcp(o.customMcp) }),
    ...(o.customSkills?.length && { customSkills: o.customSkills.map((s) => ({ skill: s.skill, source: s.source })) }),
    ...(o.appRows?.length && { apps: o.appRows }),
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

function printApplied(o, files, commands, errors, pending) {
  const inText = (t) => tilde(t, o.home).replace(/(^|[\s'"=(])(?:\/|[A-Za-z]:[\\/])[^\s'")]*/g, '$1<outside-home>');
  const rel = (t) => { const r = path.relative(o.home, t); return r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r) ? '<outside-home>' : r.split(path.sep).join('/') || '.'; };
  process.stdout.write(`${JSON.stringify({
    ok: errors.length === 0,
    files: files.map((f) => rel(f.path)),
    commands: commands.map((c) => ({ ...c, desc: inText(c.desc), ...(c.run && { run: c.run.map((a) => a.map(inText)) }) })),
    errors: errors.map(inText),
    version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
    ...(pending && { pending: { ...pending, steps: pending.steps.map((s) => ({ ...s, desc: inText(s.desc) })) } }),
  }, null, 2)}\n`);
}

function printPlan(o, planned, commands, behind = new Set(), retiring = [], prior = []) {
  console.log(`\nlean-agents plan for ${o.agents.join(', ') || 'no agents'}`);
  if (o.project) console.log(`  project: ${o.project}`);
  console.log(`  tools: ${o.tools.join(', ') || 'none'} | privacy: ${o.privacy} | lang: ${o.lang} | profile: ${o.profile ?? 'none'}`);
  if (o.terminals.length) console.log(`  terminals: ${o.terminals.join(', ')}`);
  if (o.network.telemetry === 'off') for (const n of terminalPrivacyNotes(o.terminals, { orcaEnvSet: orcaEnvSet({ system: o.home === REAL_HOME }) })) console.log(`  ${n}`);
  if (o.tools.includes('context-mode')) console.log(`  bun: ${o.bun ? `on${bunPresent(o.home) ? ' (already installed)' : ''}` : 'off'}`);
  console.log(`  network: ${CATEGORIES.map((c) => `${c} ${o.network[c]}`).join(', ')}`);
  // A plan names the Node that installs (#839): `--update` on another Node has the runner's own setup-node on PATH too, and
  // without this line a reader cannot tell which one received context-mode.
  if (o.tools.includes('context-mode') && o.leanNode) console.log(`  Node for context-mode: ${o.leanNode.version}`);
  // Built-in adapters add these to each client in 730b; here the plan only lists names and env key names, never values.
  if (o.customMcp?.length) console.log(`  custom MCP: ${o.customMcp.map((s) => `${s.name} (${s.command}${Object.keys(s.env).length ? `, env: ${Object.keys(s.env).join(',')}` : ''})`).join(', ')}`);
  if (o.customSkills?.length) console.log(`  custom skills: ${o.customSkills.map((s) => `${s.skill} (${s.source})`).join(', ')}`);
  const net = proxyReport();
  if (net.length) console.log(`  proxy and CA (passed to every command): ${net.join(' ')}`);
  if (o.tools.includes('playwright-extension')) console.log(`  signed-in browser: ${EXTENSION_NOTE}`);
  if (o.tools.includes('playwright-extension') && o.agents.some((a) => EXT_AGENTS.includes(a))) console.log(`  signed-in browser: ${ATTACH_NOTE}`);
  const noExt = o.tools.includes('playwright-extension') ? o.agents.filter((a) => !EXT_AGENTS.includes(a)) : [];
  if (noExt.length) console.log(`  signed-in browser: ${NO_EXT_NOTE(noExt)}`);
  console.log('\nFiles:');
  console.log(describe(planned, o.home, !o.verbose));
  if (retiring.length) {
    console.log('\nFiles to retire (only if still marked as managed):');
    for (const f of retiring) console.log(`  - ${tilde(f, o.home)}`);
  }
  if (commands.length) {
    console.log('\nCommands:');
    for (const c of commands) {
      const there = pinSkip(c, behind, prior) || (!behind.has(c.tool) && ((c.skipIfExists && exists(c.skipIfExists)) || (o.exec && !o.dryRun && c.skipIfOutput && quiet(c.skipIfOutput.cmd).ok)));
      console.log(redactText(`  - ${c.desc}${c.agent ? ` (${c.agent})` : ''}${there ? ': already there, skipped' : ''}`, { home: o.home }));
      if (there) continue;
      for (const argv of [...c.run, ...(c.always ?? [])]) console.log(`      $ ${redactText(tilde(argv.join(' '), o.home), { home: o.home })}`);
    }
  }
  console.log('');
}

const rtkUpdateHow = () => rtkUpdateAdvice(which('rtk'), { localAppData: process.env.LOCALAPPDATA, brewPrefixes: [process.env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local/Cellar'].filter(Boolean) });

function stopStartedOpenCode(o, before) {
  if (!o.exec || o.dryRun) return;
  const row = serviceStopRow({ before, agents: o.agents });
  if (!row) return;
  const say = o.json ? console.error : console.log;
  say(`- ${row.desc}`);
  const ok = run(row.run[0], { dryRun: false, log: (l) => say(tilde(l, o.home)), json: o.json });
  say(ok ? 'lean-agents stopped the OpenCode 2 background service its commands started.' : OPENCODE_STOP_FAILED);
}

// #898: an Antigravity IDE that lean-agents installed before 2.9.0 is offered for removal on --update, only on the user's
// yes (default no; --yes and --dry-run only say it). An IDE the user installed has no record and is never touched.
async function offerIdeRemoval(o, saved) {
  const ide = leanIdeInstall(saved);
  if (!ide) return saved;
  const how = ide.uninstall.join(' ');
  const say = o.json ? console.error : console.log;
  if (o.yes || o.dryRun || o.json || !o.exec) {
    say(`Antigravity IDE: lean-agents installed it earlier and no longer offers it (#898). Run lean-agents --update in a terminal to be asked about removing it, or run: ${how}`);
    return saved;
  }
  const q = await prompter(false);
  let yes;
  try { yes = yesNo(await q.ask('lean-agents installed the Antigravity IDE earlier; it is no longer offered (the Antigravity App replaces it). Uninstall the IDE now?', 'n')); } finally { q.close(); }
  if (!yes) { say(`Antigravity IDE kept. To remove it later: ${how}`); return saved; }
  if (!run(ide.uninstall, { dryRun: false, log: say })) { say(`! could not uninstall the Antigravity IDE; its record stays. Try: ${how}`); return saved; }
  const next = { ...saved, commands: saved.commands.filter((c) => c !== ide.record) };
  writePrivateAtomic(path.join(stateDir(o.home), 'state.json'), `${JSON.stringify(next, null, 2)}\n`);
  say('Antigravity IDE uninstalled.');
  return next;
}

async function install(o) {
  if (o.json && !o.yes && !o.dryRun) throw new Error('--json needs --yes: the menus would write questions to stdout');
  const state = readState(o.home);
  let saved = o.command === 'update' ? state : null;
  if (o.command === 'update' && !saved) throw new Error('nothing to update: lean-agents is not installed (run lean-agents first)');
  if (o.finish && o.command !== 'update') throw new Error('--finish goes with --update: lean-agents --update --finish');
  if (o.finish && !saved.pending?.steps?.length) { console.log('Nothing pending: every step of the last --update ran.'); return; }
  // #870: a plain re-run keeps the saved network and mode choices; agents and tools are chosen again as on a first run.
  const keptChoice = o.command !== 'update' && !o.project ? state?.options : null;
  const keptLines = keptChoice ? [] : null;
  if (!o.yes && !o.dryRun && !hasTty()) throw new Error(NO_INPUT);
  // #719: offer the saved undo of tools retired in 2.0 that still have records (RETIRED_KEYS tools are cleaned by choose()).
  // #923: a tool retired in 2.9.0 (RETIRED_TOOLS) is undone without asking; --no-exec leaves its commands for a later run (its
  // JSON entries still go, through the Playwright migration below).
  const all = [...MINIMAL_TOOLS, ...OPTIONAL_TOOLS, ...OPT_IN_TOOLS];
  const retiredLeft = saved && !o.dryRun && !o.json ? (saved.options?.tools ?? []).filter((t) => !all.includes(t) && !RETIRED_KEYS[t] && hasRecords(saved, t)) : [];
  const auto = retiredLeft.filter((t) => RETIRED_TOOLS[t] && o.exec);
  const asked = retiredLeft.filter((t) => !RETIRED_TOOLS[t]);
  for (const t of auto) console.log(`${t} was removed in ${retiredIn(t)}: undoing what it installed (${RETIRED_TOOLS[t].use} replaces it)`);
  if (asked.length) {
    const q = await prompter(o.yes);
    let yes;
    try { yes = yesNo(await q.ask(`${asked.join(', ')} was removed in 2.0. Undo what it installed now?`, 'n')); } finally { q.close(); }
    if (yes) auto.push(...asked);
  }
  if (auto.length) { await removeTools({ ...o, removeTools: auto, yes: true }); saved = readState(o.home); }
  if (o.command === 'update' && saved) saved = await offerIdeRemoval(o, saved);

  const trackService = o.exec && !o.dryRun;
  let opencodeBefore = null;
  if (trackService) { try { opencodeBefore = new Set(opencodePids()); } catch { /* cannot list */ } }
  const p = await choose(o, saved?.options, keptChoice, keptLines);
  // #870: one line naming every saved choice this re-run kept.
  if (keptLines?.length) (o.json ? console.error : console.log)(`kept your saved choices: ${keptLines.join(', ')}; flags such as --network and --profile change them`);

  const prior = o.command !== 'update' && !o.json && !o.project ? state?.options : null;
  const dropped = (prior ?? saved?.options)?.agents?.filter((a) => ADAPTERS[a] && !o.agents.includes(a)) ?? [];
  if (dropped.length && !o.project && !o.json) console.log(`${dropped.join(', ')}: no longer configured; its files stay. \`--remove-agents ${dropped.join(',')}\` removes them`);
  const same = (a, b) => [...a].sort().join() === [...b].sort().join();
  const profile = (v) => (v === 'none' ? null : v ?? null);
  if (prior?.agents?.length && (!same(prior.agents, o.agents) || profile(prior.profile) !== profile(o.profile))) {
    console.log(`Note: your saved setup is ${prior.agents.join(', ')} with profile ${prior.profile ?? 'none'}; this run changes it. To keep it, use --update, or --add-tools a,b to add tools.`);
  }

  // #730: only install and update read the team file, so a bad one stops the run before anything is written while
  // --doctor, --remove-tools and --remove-agents (planFor) keep working. Values stay as "${VAR}". #816 adds its skills.
  const custom = loadCustomMcp({ home: o.home, file: o.customFile });
  o.customMcp = custom.servers;
  o.customSkills = custom.skills;
  const { planned, commands: agentCommands, warnings = [] } = buildPlan(o);
  for (const w of warnings) (o.json ? console.error : console.log)(tilde(w, o.home));
  const harnesses = o.exec ? detectHarnesses({ home: o.home, state: saved?.harnesses, system: o.home === REAL_HOME }) : (saved?.harnesses ?? {});
  const mayInstallHarness = o.home === REAL_HOME;
  const harnessPlan = mayInstallHarness
    ? planHarnesses({ requested: o.installHarnesses ?? [], installed: harnesses, saved: saved?.harnesses, update: o.command === 'update', platform: process.platform, home: o.home })
    : { actions: [], commands: [], notes: [] };
  if (harnessPlan.actions?.length) planned.push(...plan(harnessPlan.actions, writeRoots(o), readState(o.home)?.files));
  if (!mayInstallHarness && ((o.installHarnesses?.length ?? 0) || (o.command === 'update' && Object.values(saved?.harnesses ?? {}).some((h) => h.owner === 'lean')))) {
    harnessPlan.notes.push('Harness installs need the real home; skipped.');
  }
  for (const note of harnessPlan.notes) (o.json ? console.error : console.log)(note);
  const behind = new Set((saved ? behindPins(saved) : []).map((b) => pinTool(b.tool)));
  const prereqs = o.exec ? prereqCommands(o, behind) : [];
  const say = o.json ? console.error : console.log;
  if (o.ideRetired) say(IDE_RETIRED);
  // --no-exec checks nothing on the machine, so the App step is only said, not planned (#898).
  const appStep = !o.exec && o.app && o.agents.includes('antigravity') && antigravityAppStep(packageManager(), process.platform);
  if (appStep) say(`Antigravity App (runs without --no-exec, unless the App is managed by your organization or already installed): ${appStep.desc}\n      $ ${appStep.run[0].join(' ')}`);
  const done = saved?.version === JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ? saved.commands : [];
  const installsAntigravity = harnessPlan.commands.some((c) => c.harness === 'antigravity' && !c.manual);
  // A step with no run (an rtk on PATH is not lean-agents', so nothing installs it) is never applied: it is only said.
  const real = (list) => list.filter((c) => c.run?.length || c.manual || c.filesOnly || c.refresh || c.removeCmdDesc);
  const commands = real([...prereqs.filter((c) => !c.removeCmdDesc && !(installsAntigravity && /^(?:install agy|agy is missing:)/.test(c.desc))), ...harnessPlan.commands, ...agentCommands, ...prereqs.filter((c) => c.removeCmdDesc)]);

  if (o.exec) {
    const missing = new Map();
    for (const c of commands) {
      if (c.agent && AGENT_CLIS[c.agent]) {
        const cli = AGENT_CLIS[c.agent];
        const plannedHarness = harnessPlan.commands.some((h) => h.harness === c.agent && !h.manual);
        if ((c.run ?? []).some((argv) => argv[0] === cli) && !which(cli) && !plannedHarness) {
          if (!missing.has(cli)) missing.set(cli, { agent: c.agent, steps: [] });
          missing.get(cli).steps.push(c.desc);
        }
      }
    }
    if (missing.size > 0) {
      for (const [cli, info] of missing) {
        const others = o.agents.filter((a) => a !== info.agent).join(',') || 'none';
        const warn = `! the ${cli} CLI is not on PATH: ${info.steps.length} steps need it (${info.steps.join(', ')}). Install ${cli} first, or leave it out with --agents ${others}`;
        (o.json ? console.error : console.log)(warn);
      }
      if (!o.dryRun) {
        stopStartedOpenCode(o, opencodeBefore);
        p.close();
        console.log('nothing changed');
        process.exitCode = 1;
        return;
      }
    }
  }

  const rtkV = o.exec && commands.some((c) => c.tool === 'rtk') && which('rtk') ? binVersion('rtk') : null;
  if (rtkTooOld(rtkV)) {
    const skipped = commands.filter((c) => c.tool === 'rtk' && (c.run ?? []).some((argv) => argv[0] === 'rtk'));
    for (const c of skipped) commands.splice(commands.indexOf(c), 1);
    const warn = `! rtk ${rtkV} (${which('rtk')}) is older than ${rtkPin().min}, which lean-agents needs: skipped ${skipped.length} RTK steps. Update rtk (${rtkUpdateHow()}), then run --update`;
    (o.json ? console.error : console.log)(warn);
  }

  let running = o.command === 'update' && o.exec ? runningBlocker(commands) : null;
  const deferred = [];
  const optionalFailed = new Set();
  const sawOpenCode = () => { try { return opencodeRunning(listProcesses()); } catch { return false; } };
  // An agent open now (the skill may be running inside one of them): what it holds waits in `pending` and everything else
  // runs. OpenCode open inside this session or in another window defers its steps instead of refusing the run.
  if (o.command === 'update' && o.exec && !o.dryRun) {
    const ocOpen = opencodeDefers(running, () => o.agents.some((a) => a.startsWith('opencode')) && sawOpenCode());
    let open = [];
    // Tests set LEAN_OPEN_PROCESSES (with LEAN_AGENTS_TEST=1): parallel test files run stub `claude` processes, and the
    // developer's own Claude Code may be open, so the host's process list must not decide a test. LEAN_PLATFORM lets a
    // test on one OS take the other's rule. A process list that cannot be read defers nothing for these agents.
    const fake = process.env.LEAN_AGENTS_TEST === '1' ? process.env.LEAN_OPEN_PROCESSES : undefined;
    const platform = (process.env.LEAN_AGENTS_TEST === '1' && process.env.LEAN_PLATFORM) || process.platform;
    try { open = openAgents(fake !== undefined ? fake.split(',').filter(Boolean) : listProcesses(), o.agents); } catch { open = []; }
    const held = holdBack({ commands, planned, open: [...(ocOpen ? ['opencode-v2'] : []), ...open], home: o.home, ocDir: path.join(configHome(o.home), 'opencode') + path.sep, touches: touchesOpenCode, platform });
    for (const d of held) {
      const step = { ...deferredStep(d, o.home), agent: d.agent };
      deferred.push(step);
      const why = d.agent === 'opencode-v2' ? (insideOpenCode() ? 'OpenCode is running this session' : 'OpenCode is open') : `${OPEN_AGENTS[d.agent].name} is open`;
      (o.json ? console.error : console.log)(`deferred (${why}): ${step.desc}`);
    }
    if (ocOpen) running = null;
  }
  const deferredLine = () => {
    if (!deferred.length) return;
    const ids = deferred.map((d) => d.agent);
    const n = `${deferred.length} deferred step${deferred.length === 1 ? '' : 's'}`;
    const where = ids.includes('opencode-v2') && insideOpenCode() ? ' in a terminal' : '';
    (o.json ? console.error : console.log)(`Close ${agentNames(ids)}, then run \`lean-agents --update --finish\`${where} to finish ${n}.`);
  };
  // Still refused: OpenCode steps when the process list cannot be read (runningBlocker's other text). Whether OpenCode is
  // open is unknown, and `--finish` could not tell either, so deferring would leave those steps pending with no way out.
  if (running && !o.dryRun) { p.close(); console.error(`! ${running}`); (o.json ? console.error : console.log)('nothing changed'); process.exitCode = 1; return; }
  if (running) (o.json ? console.error : console.log)(`! blocker: ${running}`);

  const noGit = gitHint(packageManager());
  if (noGit) console.log(noGit);
  // #839: what lean-agents installs but never removes is said once, when it installs an owned tool and when --doctor
  // reports on one (with --update: only when that run leaves something installed beyond it).
  const installsOwned = commands.some((c) => OWNED.has(c.tool) && c.run?.length && !prereqSkip(c, behind));
  if (installsOwned && (o.command !== 'update' || behindPins(saved ?? { pins: {} }).some((b) => !OWNED.has(pinTool(b.tool))))) (o.json ? console.error : console.log)(`Note: ${UNOWNED_NOTE}.`);
  const retiring = retiringPaths(saved, o);
  if (o.json && o.dryRun) { p.close(); return printJson(o, planned, commands.filter((c) => !pinSkip(c, behind, done)), saved ? behindPins(saved) : undefined, retiring); }
  printPlan(o, planned, commands, behind, o.dryRun ? retiring : [], done);
  if (saved && behindPins(saved).length) {
    console.log('Pins that will change (old -> new):');
    for (const b of behindPins(saved)) console.log(`  ${b.tool}: ${b.installed} -> ${b.pinned}`);
  }
  if (o.appRows?.length) {
    console.log('Terminal apps:');
    for (const r of o.appRows) console.log(`  ${appRowLine(r)}`);
  }
  if (o.dryRun) {
    p.close();
    console.log('Dry run: nothing was changed.');
    if (!hasTty()) console.log(DRY_RUN_HINT);
    return;
  }

  try { if (!yesNo(await p.ask('Apply these changes?', 'y'))) { console.log('Cancelled.'); return; } } finally { p.close(); }
  const ui = p.menus ? await menuProgress() : null;
  Object.assign(process.env, childEnv(o.network));
  // --update replaces a team server by running `c.refresh` first: a server no longer there (`claude mcp remove`) must not
  // stop the install, so the remove is best effort and the add decides the step.
  const refresh = (c) => Boolean(c.refresh?.length);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(stateDir(o.home), 'backups', stamp);
  let logFile = o.verbose || o.json ? null : path.join(stateDir(o.home), 'logs', `${stamp}.log`);
  if (logFile) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
      if (process.platform !== 'win32') fs.chmodSync(path.dirname(logFile), 0o700);
      fs.closeSync(fs.openSync(logFile, 'a', 0o600));
    } catch (e) { console.log(`! cannot write the step log (${e.code ?? e.message}); showing every command's output instead.`); logFile = null; }
  }
  const tail = [];
  const showFailure = (c) => console.log(`${redactText(tail.slice(-20).map((l) => `    ${l}`).join('\n'), { home: o.home })}\n  ! failed: ${redactText(c.desc, { home: o.home })}. full output: ${tilde(logFile, o.home)}`);
  let total = logFile && o.exec ? commands.filter((c) => !c.manual && c.run?.length && !prereqSkip(c, behind) && !pinSkip(c, behind, done) && (refresh(c) || behind.has(c.tool) || !((c.skipIfExists && exists(c.skipIfExists)) || (c.skipIfOutput && quiet(c.skipIfOutput.cmd).ok)))).length : 0;
  let step = 0;
  const stepLine = (c, ok, word = ok ? 'ok' : 'FAILED') => console.log(redactText(`[${step}/${Math.max(total, step)}] ${c.desc} ${word}`, { home: o.home }));
  const previous = readState(o.home);
  // #777 migration: a lean-written `playwright` MCP entry an earlier release saved in a JSON config is removed with its state
  // record, so the plan below writes the file without it. An entry that differs from what lean wrote is the user's: it stays and
  // is reported. #876: VS Code's and Cursor's user files move too. A `--project` repo file is not migrated (#923: one 2.8
  // wrote stays until `--project --uninstall`). Claude Code's entry
  // lives in ~/.claude.json, removed by the adapter's own step (PW_MCP in claude.mjs). #923: whatever tools are chosen, and the
  // `playwright-extension` entries too: 2.9.0 writes no Playwright MCP server.
  if (previous && o.agents.some((a) => CLI_AGENTS.includes(a))) {
    const now = (fp) => { try { return fs.lstatSync(fp).isFile() ? fs.readFileSync(fp, 'utf8') : null; } catch { return null; } };
    const r = migratePlaywrightMcp({
      files: previous.files ?? [],
      read: now,
      dryRun: o.dryRun,
      home: o.home,
      agents: o.agents,
      revert: (files, fp) => revertToolEdits(files, fp, ['playwright-mcp'], { toolOf: mcpEditOwner, roots: writeRoots(o), backupDir: path.join(stateDir(o.home), 'backups', stamp), home: o.home, dryRun: o.dryRun }),
    });
    previous.files = r.files;
    for (const fp of r.gone) console.log(`  removed the Playwright MCP entry from ${tilde(fp, o.home)} (lean-agents writes none since 2.9.0; the CLI + skill replace it)`);
    for (const fp of r.kept) console.log(`  kept your Playwright MCP entry in ${tilde(fp, o.home)}: it differs from what lean-agents wrote. Remove it by hand to use the CLI + skill alone.`);
  }
  // The files as the run leaves them: the state's own chain after the migration, plus this run's planned writes (a 2.6.0
  // `playwright` entry was a file record, not a step, so no command in this run carries it).
  const rep = (files) => files.map((f) => ({ path: f.path, kind: f.kind, tool: f.tool, applied: f.applied, backup: f.backup, created: f.created, hash: f.hash, ignore: f.ignore, userHash: f.userHash }));
  const runFiles = () => [...rep(previous?.files ?? []), ...planned.filter((p) => p.kind === 'json' && p.status !== 'skip').map((p) => ({ path: p.path, kind: 'json', applied: p.edits, hash: p.hash }))];
  // #777: Claude Code's step asks `claude mcp get` first and removes its 2.6.0 server only while it holds lean's command. It
  // runs before the rest. A dry run or --no-exec asks nothing and leaves the step in the plan. An answer other than lean's
  // takes the step out of the plan, so the user's server stays, and reports it.
  if (!o.dryRun && o.exec) {
    for (const c of commands.filter((x) => x.onlyIfOutput)) {
      const r = quiet(c.onlyIfOutput.cmd);
      commands.splice(commands.indexOf(c), 1);
      if (c.onlyIfOutput.test(r.out)) commands.splice(0, 0, c);
      else {
        if (c.kept) console.log(c.kept);
        if (total && c.run?.length) total--;
        // The server is the user's now: the earlier record's undo must not remove it on --uninstall.
        if (previous?.commands) previous.commands = previous.commands.filter((p) => p.desc !== c.desc);
      }
    }
  }
  if (previous?.files) {
    const retiring = retiringNames(o);
    const r = retireOwned(previous.files, retiring, o.retiredKeys);
    previous.files = r.files;
    for (const f of r.removed) {
      const reason = path.basename(f) === 'lean-copilot-usage-statusline.mjs' ? 'copilot-usage is OpenCode-only' : 'no longer planned';
      console.log(`  removed ${tilde(f, o.home)} (${reason})`);
    }
    for (const k of r.kept) console.log(`  kept ${tilde(k.path, o.home)} (${tilde(k.why, o.home)})`);
    // A planned write holds the text read at plan time: re-plan the JSON files this pass changed on disk. This covers the
    // #777 migration, which rewrote files before the plan was made; a skip has no write to re-plan.
    planned.forEach((x, i) => { if (x.kind === 'json' && x.status !== 'skip' && x.status !== 'unchanged') planned[i] = plan([x], writeRoots(o), previous.files)[0]; });
  }
  const files = [];
  const ran = [];
  let failed = 0;
  // #897: steps Claude Code refused for the organization's policy, and whether one did in this run.
  let blocked = 0;
  let claudePolicy = false;
  // Tools left as they are (lean-agents did not install them): their pin stays the old one.
  const kept = new Set();
  let finished = false;
  const tracked = () => [...(previous?.files ?? []), ...files];
  // Only regular files are read: a recorded Orca skill folder (#728) is a directory, and reading it would throw EISDIR.
  const snap = () => new Map(tracked().map((f) => [f.path, fs.existsSync(f.path) && fs.statSync(f.path).isFile() ? sha(fs.readFileSync(f.path, 'utf8')) : null]));
  const refreshHashes = (before) => { for (const [fp, h] of snap()) if (h !== null && h !== before.get(fp)) for (const f of tracked()) if (f.path === fp) { f.hash = h; if (Array.isArray(f.ignore) && f.ignore.every((e) => Array.isArray(e?.path))) { const u = userHash(fs.readFileSync(fp, 'utf8'), f.ignore); if (u) f.userHash = u; } } };
  const refreshUserHashes = () => {
    for (const pl of planned) {
      if (pl.kind !== 'json' || !pl.userHash || !fs.existsSync(pl.path)) continue;
      const f = tracked().filter((e) => e.path === pl.path).at(-1);
      if (!f) continue;
      const managed = [...(pl.edits ?? []).map((e) => e.path), ...(f.applied ?? []).map((e) => e.path)];
      const u = userHash(fs.readFileSync(pl.path, 'utf8'), pl.ignore);
      const baseline = pl.baseline ?? pl.after;
      if (u !== userHash(baseline, pl.ignore) || managedUserHash(baseline, pl.ignore, managed) !== u) {
        const prev = previous?.files?.filter((e) => e.path === pl.path).at(-1);
        if (prev?.userHash) { f.userHash = prev.userHash; f.ignore = prev.ignore; }
        else { delete f.userHash; delete f.ignore; if (prev?.hash) f.hash = prev.hash; }
        continue;
      }
      f.ignore = pl.ignore;
      f.userHash = u;
    }
  };
  const pendingRec = () => (deferred.length ? { since: previous?.pending?.since ?? new Date().toISOString(), steps: deferred.map(({ file, ...d }) => d) } : finished ? undefined : previous?.pending);
  const pendingJson = () => (deferred.length ? pendingRec() : undefined);
  const save = () => {
    const state = {
      version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
      installedAt: previous?.installedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      // A deferred or failed optional step keeps the old pin, so --doctor lists it as behind and --update retries it.
      pins: Object.fromEntries(Object.entries(pinVersions()).map(([k, v]) => [k, optionalFailed.has(pinTool(k)) || kept.has(pinTool(k)) || deferred.some((d) => d.file || d.tool === pinTool(k)) ? previous?.pins?.[k] ?? 'unknown' : v])),
      options: { agents: o.agents, tools: o.chosenTools ?? o.tools, privacy: o.privacy, network: o.network, keepUpdater: !!o.keepUpdater, gh: o.gh, terminals: o.terminals, installTerminals: o.installTerminals ?? [], adoptedTerminals: o.adoptedTerminals ?? [], declinedTerminals: o.declinedTerminals ?? [], lang: o.lang, profile: o.profile, bun: o.bun, shell: o.shell, adhdAlways: o.adhdAlways ?? null, ponytailMode: o.ponytailMode ?? null, ...(o.customSkills?.length && { customSkills: o.customSkills }) },
      ...(o.leanNode && { leanNode: o.leanNode }),
      ...(o.toolNode && { toolNode: { version: o.toolNode.version, installedByLean: !!o.toolNode.install || (previous?.toolNode?.version === o.toolNode.version && !!previous.toolNode.installedByLean) } }),
      // A record whose file is gone and that no current agent or tool plans is dead weight (#719: doctor called it missing).
      // A server added between runs leaves settings.json unchanged, and apply() skips that entry: its record goes on the
      // retained one, so --doctor still knows the server (#730 review).
      files: [...(previous?.files ?? []).filter((f) => fs.existsSync(f.path) || planned.some((p) => p.path === f.path)).map((f) => { const p = planned.find((x) => x.path === f.path && x.customMcp?.length); return p && p.customMcp !== f.customMcp ? { ...f, customMcp: p.customMcp } : f; }), ...files],
      ...(pendingRec() && { pending: pendingRec() }),
      ...(previous?.opencode1 && { opencode1: previous.opencode1 }), // 1.2.x record: --uninstall still needs it (#720)
      harnesses: (() => {
        const current = o.exec ? detectHarnesses({ home: o.home, state: previous?.harnesses, system: o.home === REAL_HOME }) : (previous?.harnesses ?? {});
        const tracked = { ...current };
        for (const [id, h] of Object.entries(previous?.harnesses ?? {})) {
          if (h.owner === 'lean' && !tracked[id]) tracked[id] = { ...h, version: null };
        }
        for (const c of ran.filter((x) => x.harness && x.ok)) {
          const h = tracked[c.harness] ?? previous?.harnesses?.[c.harness] ?? {};
          const pinKey = c.harness === 'claude' ? 'claude-code' : c.harness === 'opencode-v2' ? 'opencode-v2' : c.harness === 'warp' ? 'warp-app' : c.harness === 'orca' ? 'orca-app' : c.harnessSource === 'brew' ? 'antigravity-cask' : 'antigravity-cli-win';
          const pin = PINS[pinKey];
          tracked[c.harness] = { version: h.version ?? (c.harnessSource === 'brew' ? 'unknown' : pin?.version ?? null), path: h.path ?? null, source: h.source ?? c.harnessSource ?? 'unknown', owner: 'lean', ...(c.harnessSource === 'npm' && { node: process.execPath }) };
        }
        return tracked;
      })(),
      // Skipped commands (already there) keep their record, but take the undo this package planned for them (#14).
      // A custom skill's desc carries its source, so a ref bump would leave the old record beside the new one: one record
      // per (customSkill, agent), the latest (#816).
      commands: [...refreshUndo(previous?.commands ?? [], commands).filter((c) => !ran.some((r) => (r.ok && r.harness && c.harness === r.harness && c.harnessSource !== 'npm') || (r.ok && r.migratedFromNpm && c.harness === r.migratedFromNpm) || (r.ok && r.removeCmdDesc && c.desc === r.removeCmdDesc) || r.desc === c.desc || (r.ok && r.replaces && (r.replaces === c.replaces || c.replaces?.desc === r.desc || c.desc === r.replaces)) || (r.customSkill && c.customSkill === r.customSkill && c.agent === r.agent))), ...ran],
    };
    privateDir(stateDir(o.home), stateDir(o.home));
    writePrivateAtomic(path.join(stateDir(o.home), 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
  };

  let serviceStopped = false;
  const stopOnce = () => { if (serviceStopped) return; serviceStopped = true; stopStartedOpenCode(o, opencodeBefore); };
  try {
    let applied = false;
    try { apply(planned, backupDir, o.home, writeRoots(o), files); applied = true; refreshUserHashes(); } catch (e) {
      if (o.json) printApplied(o, files, [], [e.message], pendingJson());
      throw e;
    } finally { if (applied || files.length) save(); }
    const report = [];
    const errors = [];
    // Buffers a command's own stdout and stderr for the old Node copy's undo, which prints the home and the user name.
    const drainInto = (buf) => (stdout, stderr) => {
      for (const s of [stdout, stderr]) {
        const t = String(s ?? '');
        if (t) buf.push(...t.split(/\r?\n/).filter(Boolean));
      }
    };
    if (o.exec) {
      for (const [i, c] of commands.entries()) {
        if (prereqSkip(c, behind, previous?.commands ?? []) || pinSkip(c, behind, done)) continue;
        if (c.manual) { console.log(`! ${c.desc}`); if (!c.optional) { failed++; errors.push(c.desc); } continue; }
        if (c.migratedFromNpm && !ran.some((r) => r.harness === c.migratedFromNpm && r.ok)) {
          console.log(`  - kept the old npm ${c.migratedFromNpm}: the native install failed`);
          continue;
        }
        if (c.removeCmdDesc && ran.some((r) => r.tool === c.tool && !r.removeCmdDesc && !r.ok)) {
          console.log(`  - kept ${c.tool} on old Node: the new install failed`);
          continue;
        }
        const there = (c.skipIfExists && exists(c.skipIfExists)) || (c.skipIfOutput && quiet(c.skipIfOutput.cmd).ok);
        // #839: a step that runs whether or not its output exists is still reached, so the loop's own `i` would take a saved pin
        // as "already at it" and drop the step that installs it (--update on a moved pin).
        step++;
        if (there && !refresh(c)) {
          if (!behind.has(c.tool)) { step--; continue; }
          // Only a copy an earlier run installed is replaced; one the user put there stays theirs.
          if (!previous?.commands?.some((r) => r.ok && isSameStep(r.desc, c.desc, there) && (!OWNED.has(c.tool) || ownsTool({ commands: [r] }, c.tool)))) { console.log(`  - ${c.desc}: left as it is; lean-agents did not install it.`); kept.add(c.tool); step--; continue; }
          tail.length = 0;
          // Same masking as a plain step: the undo's argv and its own output can carry the home path and the user name.
          const undoBuf = [];
          const undoOk = c.undo.every((argv) => run(argv, { dryRun: false, log: (l) => undoBuf.push(tilde(l, o.home)), env: c.env, json: o.json, logFile, tail, capture: drainInto(undoBuf) }));
          if (undoBuf.length) console.log(redactText(undoBuf.join('\n'), { home: o.home }));
          if (!undoOk) {
            if (logFile) console.log(redactText(tail.slice(-20).map((l) => `    ${l}`).join('\n'), { home: o.home }));
            const why = redactText(`could not remove the old ${c.desc}`, { home: o.home });
            console.log(`  ! ${why}; left as it is.`);
            failed++; step--;
            errors.push(why);
            continue;
          }
        }
        if (ui) ui.step(i + 1, commands.length, c.desc);
        else if (!logFile) console.log(`- ${c.desc}`);
        // #777: an `installed` step carries `source` even without an undo: --remove-tools still records the CLI it installed.
        // #839: the owner is recorded only for the copy this step installed; a dry run or a refusal leaves the old record.
        const owns = c.owner === 'lean' && !o.dryRun ? { owner: 'lean' } : {};
        // A deleted file is not yet recorded when this step's filesystem edit runs, so a step that edits one keeps only the undone
        // copy's undo: that copy is gone, and running its undo at --uninstall would delete the file the user has now.
        // The old copy's bookkeeping (`removeCmdDesc`, its `env`, whether OpenCode loaded it) rides the record a replacement writes.
        const prior = c.replaces;
        const undoMain = c.undo?.length ? c.undo : (prior?.undo ?? c.undo);
        const rec = { desc: c.desc, ok: false, undo: undoMain, ...owns, ...(c.tool && { tool: c.tool }), ...(c.installed && { installed: true }), ...(c.source && { source: c.source }), ...(c.replaces && { replaces: c.replaces.desc }), ...(prior?.opencode && { opencode: true }), ...(c.customMcp && { customMcp: c.customMcp }), ...(c.customSkill && { customSkill: c.customSkill }), ...(c.agent && { agent: c.agent }), ...((c.env ?? prior?.env) && { env: c.env ?? prior?.env }), ...(c.harness && { harness: c.harness, harnessSource: c.harnessSource }), ...(c.migratedFromNpm && { migratedFromNpm: c.migratedFromNpm }), ...((prior?.removeCmdDesc ?? c.removeCmdDesc) && { removeCmdDesc: prior?.removeCmdDesc ?? c.removeCmdDesc }) };
        ran.push(rec);
        save();
        const codes = [];
        const before = snap();
        tail.length = 0;
        // #897: Claude Code refuses `mcp add` with "not allowed by enterprise policy" when the organization's managed settings
        // block it. That is the admin's decision, not a failure: the step is recorded as blocked, never worked around (no direct
        // ~/.claude.json write), and the later Claude MCP adds of this run are skipped. Verbose runs inherit the terminal, so
        // these steps capture their output there to read the refusal. A skipped step is skipped before its refresh, so the
        // team server an earlier run added is not removed for an add that never runs.
        const mcpAdd = policyStep(c);
        if (mcpAdd && claudePolicy) {
          console.log(redactText(`  - ${c.desc}: skipped, Claude Code refused an MCP server for your organization's policy earlier in this run.`, { home: o.home }));
          if (logFile && !ui) stepLine(c, false, 'blocked by policy');
          rec.blocked = 'policy';
          blocked++;
          report.push({ desc: c.desc, ok: false, exit: null, blocked: 'policy' });
          save();
          continue;
        }
        // A refresh step is a best-effort remove before the add: its failure is reported, never counted.
        // #897: `removed` is whether it took the old entry out, so a refused add can say the server is gone.
        let removed = false;
        if (c.refresh?.length) {
          for (const argv of c.refresh) run(argv, { dryRun: false, log: (l) => tail.push(tilde(l, o.home)), env: c.env, json: o.json, codes, logFile, tail });
          removed = codes.every((x) => x === 0);
          if (logFile && !ui) console.log(redactText(`  - ${c.desc}: refresh ${removed ? 'ok' : 'found nothing to remove'}`, { home: o.home }));
        }
        // An old Node copy's undo prints the home path and the user name, in its argv and in its own output (#759): the
        // lines are buffered and masked as one block, since a path inside an argv does not end the line.
        const plain = (l) => { const t = tilde(l, o.home); return console.log(redactText(t, { home: o.home })); };
        const logBuf = [];
        const out = c.removeCmdDesc ? (l) => logBuf.push(tilde(l, o.home)) : plain;
        const policyBuf = [];
        const policyCapture = mcpAdd && !logFile && !c.removeCmdDesc ? { capture: (so, se) => { const t = `${so ?? ''}${se ?? ''}`; policyBuf.push(t); for (const l of t.split(/\r?\n/).filter(Boolean)) out(l); } } : {};        const ok = c.run.every((argv, i) => {
          // A plan-carrying step prints one object at the end of its output: keep every line of that step (only the last command's).
          if (!(c.orcaPlan && i > 0)) tail.length = 0;
          return run(argv, { dryRun: false, log: out, env: c.env, json: o.json, codes, logFile, tail, keep: Boolean(c.orcaPlan), ...policyCapture, ...(c.removeCmdDesc && { capture: drainInto(logBuf) }) });
        });
        const refused = !ok && mcpAdd && POLICY_REFUSAL.test([...tail, ...policyBuf].join('\n'));
        if (logBuf.length) console.log(redactText(logBuf.join('\n'), { home: o.home }));
        // #728: Orca writes the copies itself; its plan (the step's output) becomes one file row per copy it wrote, with a digest.
        // --uninstall removes a row only while that digest still matches (fsops undo), so an edited copy stays.
        if (ok && c.orcaPlan) {
          const plan = parseOrcaPlan(tail.join('\n'));
          for (const ch of orcaPlannedChanges(plan)) {
            if (!['write', 'link', 'replace'].includes(ch.action)) continue;
            const hash = digestPath(ch.path);
            // A recorded row, not a pending one: the copy is already on disk, so the plan carries an empty action that applies nothing.
            // `orca-skill`, not `file`: a folder copy is removed whole only while its digest matches (undo's own branch).
            const row = { kind: 'orca-skill', path: ch.path, content: '', home: o.home, tool: 'orca', skill: ch.skill, action: ch.action, hash, noBackup: true, silent: true };
            // Only a skill's own folder, inside the roots, becomes a deletable row: any other path Orca reports stays on disk.
            const blocked = ORCA_SKILLS.includes(ch.skill) && path.basename(ch.path) === ch.skill ? unsafeSkill(ch.path, writeRoots(o)) : 'not a skill folder';
            if (hash !== null && !blocked) {
              planned.push({ ...row, before: null, after: null, status: 'unchanged' });
              files.push(row);
            } else if (hash !== null) {
              console.log(`  ! Orca wrote ${ch.path} (${blocked}): not recorded, so --uninstall leaves it.`);
            }
          }
        }
        // Installers add their folder to PATH for new shells only; later steps in this run (claude plugin ...) need the binary now.
        const newBin = !ok ? null
          : c.harness === 'claude' && c.harnessSource === 'native' ? path.join(o.home, '.local', 'bin')
            : c.harness === 'opencode-v2' && c.harnessSource === 'zip' ? path.join(o.home, '.opencode', 'bin')
              : c.harness === 'antigravity' && c.harnessSource === 'zip' && process.env.LOCALAPPDATA ? path.win32.join(process.env.LOCALAPPDATA, 'agy', 'bin') : null;
        if (newBin && !String(process.env.PATH ?? '').split(path.delimiter).some((entry) => entry.toLowerCase() === newBin.toLowerCase())) process.env.PATH = `${newBin}${path.delimiter}${process.env.PATH ?? ''}`;
        for (const argv of c.always ?? []) run(argv, { dryRun: false, log: out, env: c.env, json: o.json, logFile, tail });
        if (refused) {
          claudePolicy = true;
          blocked++;
          if (logFile && !ui) stepLine(c, false, 'blocked by policy');
          if (ui) ui.result(true, `${c.desc} (blocked by policy)`);
          // #897: the refresh already removed the team server, so the refusal leaves it uninstalled: say so, by name.
          const gone = removed && c.customMcp ? ` The team server "${c.customMcp}" was removed: --update takes it out before adding it again, and the policy now refuses the add. Once your admin allows it, run lean-agents --update to restore it.` : '';
          console.log(redactText(`  ! ${c.desc}: blocked by your organization's Claude Code policy. Ask your admin to allow it (managed MCP settings); lean-agents does not work around it.${gone}`, { home: o.home }));
          refreshHashes(before);
          report.push({ desc: c.desc, ok: false, exit: codes.at(-1) ?? null, blocked: 'policy', ...(gone && { removed: true }) });
          rec.blocked = 'policy';
          if (gone) rec.removed = true;
          save();
          continue;
        }
        if (logFile && !ui) stepLine(c, ok);
        if (logFile && !ok && !ui) showFailure(c);
        else if (logFile && !ok) console.log(redactText(tail.slice(-20).map((l) => `    ${l}`).join('\n'), { home: o.home }));
        refreshHashes(before);
        report.push({ desc: c.desc, ok, exit: codes.at(-1) ?? null });
        // An old Node copy's undo names the home path in its own desc; both the JSON list and the line carry that masking.
        const why = c.removeCmdDesc ? redactText(`could not remove the old ${c.removeCmdDesc}`, { home: o.home }) : redactText(c.desc, { home: o.home });
        if (!ok && !c.optional) errors.push(why);
        if (ui) ui.result(ok || c.optional, c.desc);
        else if (!ok && !c.optional && !logFile) console.log(c.removeCmdDesc
          ? `  ! ${why}; left as it is.`
          : `  ! failed: ${why}. Run the command above by hand, then --doctor.`);
        if (!ok && c.optional) {
          console.log(c.tool === 'gh' ? '! gh install failed; install it yourself (--no-gh skips it).'
            : c.tool === 'lean-update' || c.tool === 'setup-doctor' ? `! ${c.tool} skill failed to install; it is retried on the next --update.`
              : c.tool === 'bun' || c.tool === 'bun-path' ? '! Bun install failed; Context Mode will run on Node.'
                : `! ${c.desc} failed; the rest of the install stands and --update retries it.`);
          optionalFailed.add(c.tool); ran.pop(); save(); step--; continue;
        }
        if (!ok) failed++;
        rec.ok = ok;
        save();
      }
    }
    if (blocked) console.log(`\n${blocked} step(s) blocked by your organization's Claude Code policy (not failures); \`--doctor\` lists them.`);
    if (failed) {
      console.log(redactText(`\n${failed} step(s) failed; see the lines marked ! above. Backups: ${backupDir}`, { home: o.home }));
      ui?.summary('Summary', [`${failed} of ${commands.length} commands failed`, redactText(`Backups: ${backupDir}`, { home: o.home })], false);
      deferredLine();
      process.exitCode = 1;
      return o.json && printApplied(o, files, report, errors, pendingJson());
    }
    finished = true;
    save();
    if (o.json) printApplied(o, files, report, errors, pendingJson());
    console.log(redactText(`\nDone. Backups: ${backupDir}`, { home: o.home }));
    deferredLine();
    // A background check runs the pending part once those agents close. Tests start it only when they ask (LEAN_FINISHER=1).
    if (deferred.length && o.exec && !o.noFinisher && (process.env.LEAN_AGENTS_TEST !== '1' || process.env.LEAN_FINISHER === '1')) {
      try {
        const f = startFinisher({ dir: stateDir(o.home), script: path.join(ROOT, 'scripts', 'lean.mjs'), home: o.home });
        (o.json ? console.error : console.log)(redactText(f.started
          ? `A background check runs it for you once they are closed (it gives up after 24 h; --doctor shows how it went). Log: ${tilde(f.log, o.home)}`
          : 'The background check started by an earlier --update is still waiting and will run it once they are closed.', { home: o.home }));
      } catch (e) { (o.json ? console.error : console.log)(`! could not start the background check (${e.code ?? e.message}); run the command above yourself.`); }
    }
    if (o.project) return console.log('Next: review and commit these files. Each teammate runs the installer once for the tools (rtk, context-mode, ...).');
    console.log('Next: restart your agents, log in to your providers, then run --doctor.');
    if (o.agents.includes('opencode-v2') && !o.profile) console.log(MANUAL_MODEL.en);
    const shell = shellNotice();
    if (shell) console.log(shell.text);
    const todo = stillNeeded({ home: o.home, terminals: o.terminals, agents: o.agents, exec: o.exec, ...(o.path && { env: { ...process.env, PATH: o.path } }) }).filter((t) => !t.check?.());
    if (todo.length) console.log(`Still needed from you:\n${todo.map((t) => `  - ${t.text}`).join('\n')}`);
    if (o.tools.includes('playwright-extension')) console.log(`Signed-in browser: ${EXTENSION_NOTE}`);
    if (o.tools.includes('playwright-extension') && o.agents.some((a) => EXT_AGENTS.includes(a))) console.log(`Signed-in browser: ${ATTACH_NOTE}`);
    if (o.gh) console.log('GitHub CLI: run `gh auth login` yourself; lean-agents never handles tokens.');
    if (o.network.telemetry === 'off' && o.agents.includes('claude')) console.log('Strict privacy: also turn off "Help improve Claude" in your claude.ai privacy settings.');
    if (o.network.telemetry === 'off' && o.agents.includes('cursor')) console.log('Strict privacy: turn on Privacy Mode in Cursor settings. It is stored on your account.');
    if (o.network.telemetry === 'off' && o.agents.includes('antigravity')) console.log('Strict privacy: turn off "Enable Telemetry" in Antigravity settings. It is stored on your account.');
    summaryPage(o);
    ui?.summary('Summary', [`${files.length} files written, ${ran.length} commands run`, redactText(`Backups: ${backupDir}`, { home: o.home })], true);
  } finally { stopOnce(); }
}

// The how-to-use page (#181): rewritten after each install or update, opened on a real terminal, removed by --uninstall.
function summaryPage(o) {
  const state = readState(o.home);
  if (!state) return;
  const file = path.join(stateDir(o.home), 'summary.html');
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  // o.tools, not the saved choice: a tool this run skipped is not on the page.
  writePrivate(file, renderSummary({ state: { ...state, options: { ...state.options, tools: o.tools } }, version, home: o.home }));
  console.log(`Summary page: ${tilde(file, o.home)}`);
  if (canOpen({ json: o.json, dryRun: o.dryRun, tty: process.stdin.isTTY && process.stdout.isTTY })) quiet(openArgv(process.platform, file), 15000);
}

// #832: lean-team, lean-update, setup-doctor and clean-slate undo per agent, which leaves ~/.agents/skills behind while another skill
// agent's folder exists. --uninstall removes every agent, so it drops -a once per skill (`remove <name> -g -y`, the 2.6.0
// shape); the shared -g key then runs one command for all agents. Every other record (a custom skill) keeps its undo.
const LEAN_SKILLS = new Set(['lean-team', 'lean-update', 'setup-doctor', 'clean-slate']);
// #876: the playwright-cli skill keeps -a: an agent-less remove also deletes a copy of the user's in any agent's folder (skills
// 1.11.0 remove.ts). Its undos run per agent, Claude Code's and Antigravity's first (pwUndoOrder), so the shared copy goes too.
// #897: Claude Code 2.1.345's refusal of `claude mcp add` / `add-json` under its organization's managed settings (issue #897
// log: `Cannot add MCP server "serena": not allowed by enterprise policy`). Only these add steps are read for it.
const POLICY_REFUSAL = /not allowed by enterprise policy/i;
const policyStep = (c) => (c.run ?? []).some((a) => a[0] === 'claude' && a[1] === 'mcp' && (a[2] === 'add' || a[2] === 'add-json'));
const PW_SKILL = `${SKILL} skill for `;
const undoAll = (c) => {
  if (!LEAN_SKILLS.has(c.tool)) return c;
  const undo = c.undo.map((argv) => {
    const i = argv.indexOf('-a');
    return i === -1 ? argv : argv.filter((_, j) => j !== i && j !== i + 1);
  });
  return { ...c, undo };
};
// #876: one rule for --uninstall, --remove-tools and --remove-agents. A playwright-cli `skills remove` that would also delete
// a copy of the user's (playwright-cli.mjs userCopiesHit) is not run; lean's ~/.agents/skills copy for that agent stays too.
// Nor is an agent-less one (a record saved without -a): it reaches every agent's folder. True when the argv is held back.
// #923: Claude Code's `playwright` MCP server is removed only while it still holds lean's launch (`claude mcp get`); a server
// the user changed stays, and one already gone has nothing to remove.
const keepsUserPw = (argv, home) => {
  if (argv.join(' ') === 'claude mcp remove --scope user playwright') {
    const r = quiet(['claude', 'mcp', 'get', 'playwright']);
    if (r.ok && !leanPlaywrightMcp(r.out)) console.log('  kept your Playwright MCP server in Claude Code: it differs from what lean-agents added. `claude mcp remove --scope user playwright` removes it.');
    return !r.ok || !leanPlaywrightMcp(r.out);
  }
  if (pwAgentless(argv)) { console.log(`  skipped ${argv.join(' ')}: without -a it would reach every agent's skill folder. Remove lean's ${SKILL} copies by hand.`); return true; }
  const hit = userCopiesHit(home, argv);
  for (const p of hit) console.log(`  kept your ${SKILL} copy in ${tilde(p, home)}: the Skills CLI would delete it too, so lean's copy in ${tilde(path.dirname(skillFile(home, 'vscode-copilot')), home)} was left as well. Remove that one by hand if you no longer want it.`);
  return hit.length > 0;
};

// #839: an owned tool's install (brew, winget, npm) is undone only while state.json says lean-agents installed it: its
// record carries `owner: 'lean'` under an `install <tool>` desc. Its setup steps (`rtk init`, the Context Mode plugin) keep
// the undo they saved, as before; lean-agents does not own a copy it did not install, so a 2.6.0 record (undo: []) stops here.
// #919: Serena's `install serena` record is gated the same way, so a failed install never uninstalls a copy the user made later.
const ownedUndo = (c, S) => !(OWNED.has(c.tool) || c.tool === 'serena') || !/^install /.test(c.desc ?? '') || ownsTool(S, c.tool, { usable: true });

async function uninstall(o) {
  const S = readState(o.home);
  if (!S) return console.log('Nothing to uninstall (no state.json found).');
  const priorCommands = (S.commands ?? []).filter((c) => c.undo?.length && ownedUndo(c, S)).map(undoAll);
  const cmds = [...priorCommands.filter((c) => !c.harness).reverse(), ...priorCommands.filter((c) => c.harness).reverse()];
  if (o.dryRun) {
    console.log(`This restores ${S.files.length} files and undoes ${cmds.length} commands.`);
    for (const c of cmds) console.log(`  - undo: ${c.desc}${c.agent ? ` (${c.agent})` : ''}`);
    console.log('Nothing changed.');
    return;
  }
  const p = await prompter(o.yes);
  try {
    if (!yesNo(await p.ask(`Undo ${S.files.length} file edits and ${cmds.length} commands?`, 'y'))) { console.log('Cancelled.'); return; }
  } finally { p.close(); }
  if (!o.exec && cmds.length) throw new Error('--no-exec cannot undo the commands this install ran; run --uninstall without --no-exec');
  // First, so a background --update --finish cannot run while (or after) this undoes the install.
  const fin = stopFinisher(stateDir(o.home));
  if (fin === 'busy') throw new Error('a background `lean-agents --update --finish` is running right now; run --uninstall again in a few minutes');
  if (fin === 'stopped') console.log('- stopped the background check that was waiting to run --update --finish');
  if (fin === 'left') console.log('- the background check that was waiting to run --update --finish stops by itself within a minute');
  Object.assign(process.env, childEnv(S.options?.network ?? fromPrivacy(S.options?.privacy) ?? {}));
  let failed = 0;
  const kept = [];
  const undone = new Set(); // several agents share one global undo (`skills remove <name> -g`); run it once
  for (const c of pwUndoOrder(cmds)) {
    console.log(`- undo: ${c.desc ?? c.agent ?? 'command'}`);
    const bad = [];
    for (const argv of c.undo) {
      const cmd = remapUndo(argv); // the package folder that installed it may be gone (#14)
      const key = JSON.stringify([cmd, c.env ?? null]);
      if (undone.has(key) || keepsUserPw(argv, o.home)) continue;
      if (run(cmd, { dryRun: false, log: (l) => console.log(tilde(l, o.home)), env: c.env })) undone.add(key);
      else bad.push(argv);
    }
    if (bad.length) {
      if (c.ok === false) {
        console.log('  (it did not finish, so there may be nothing to remove)');
      } else {
        console.log('  ! failed. Run the command above by hand, then --uninstall again.');
        failed += bad.length;
        kept.push({ ...c, undo: bad });
      }
    }
  }
  for (const [what, file] of undo(S.files, writeRoots(o))) console.log(`  ${what.padEnd(20)} ${tilde(file, o.home)}`);
  if (S.opencode1) {
    const r = removeLeftovers(S.opencode1, { home: o.home, ...(!o.exec && { runPs: () => false }) });
    for (const [what, file] of r.report) console.log(`  ${what.padEnd(20)} ${tilde(file, o.home)}`);
    if (r.failed) failed++;
    else delete S.opencode1;
  }
  const dir = stateDir(o.home);
  const logs = path.join(dir, 'logs');
  if (fs.existsSync(logs)) fs.rmSync(logs, { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'summary.html'), { force: true });
  if (failed) {
    writePrivateAtomic(path.join(dir, 'state.json'), `${JSON.stringify({ ...S, files: [], commands: kept.reverse(), updatedAt: new Date().toISOString() }, null, 2)}\n`);
    console.log(`Not finished: ${failed} undo command(s) failed. Run --uninstall again once fixed.`);
    process.exitCode = 1;
    return;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.renameSync(path.join(dir, 'state.json'), path.join(dir, `state.uninstalled-${stamp}.json`));
  const backups = path.join(dir, 'backups');
  if (fs.existsSync(backups)) console.log(redactText(`Backups are kept in ${tilde(backups, o.home)}.`, { home: o.home }));
  console.log('Uninstalled.');
}

// A tool's records in a state: its files, its edits in shared JSON files (#923: a 2.7/2.8 `playwright-mcp` entry is an edit
// tagged in a file record of no tool) and the commands with an undo.
const hasRecords = (S, t) => (S.files ?? []).some((f) => f.tool === t || (f.kind === 'json' && f.applied?.some((e) => toolEditName(e) === t)))
  || (S.commands ?? []).some((c) => c.tool === t && c.undo?.length);

async function removeTools(o) {
  const S = readState(o.home);
  if (!S) throw new Error('nothing installed (no state.json found)');
  const req = [...new Set(o.removeTools ?? [])];
  if (!req.length) throw new Error('--remove-tools needs at least one tool name');
  const known = [...MINIMAL_TOOLS, ...OPTIONAL_TOOLS, ...OPT_IN_TOOLS];
  // A retired tool (#719, #923) can still be removed while its records remain.
  const retired = (t) => !known.includes(t) && hasRecords(S, t);
  const unknown = req.filter((t) => !known.includes(t) && !retired(t));
  if (unknown.length) {
    console.error(`lean-agents: unknown tools: ${unknown.join(', ')} (available: ${known.join(', ')})`);
    process.exitCode = 2;
    return;
  }
  const profile = S.options?.profile;
  if (profile && S.options.agents?.includes('opencode-v2') && !OPENCODE_PROFILES.includes(profile)) console.log(`! your saved OpenCode profile "${profile}" is no longer offered: next time run --update --profile github-copilot or --update --profile none`);
  const saved = S.options?.tools ?? [];
  const present = req.filter((t) => saved.includes(t) || retired(t));
  const absent = req.filter((t) => !present.includes(t));
  for (const t of absent) console.log(`! ${t} is not in your installed tools`);
  if (!present.length) return console.log('Nothing to remove.');

  // A declared skill and a declared server are not tools: no `tool` tag, so --remove-tools never offers them (that
  // untagged-desc fallback skips `customSkill`/`customMcp`; a skill named "caveman.extra" must not answer `caveman`).
  const matchCmd = (c, t) => c.tool === t || (!c.tool && !c.customMcp && !c.customSkill && new RegExp(`(?<![\\w-])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(c.desc ?? ''));
  // #777: the records a request for `t` acts on (remove-edits.mjs removalEdits): `playwright` and `playwright-mcp` never take each other's.
  const editNames = (t) => removalEdits(t, saved);
  const filesFor = (t) => (S.files ?? []).filter((f) => editNames(t).includes(f.tool));
  // A CLI step records `source` whether or not it has an undo (the copy that was already there has none).
  const cmdsFor = (t) => (S.commands ?? []).filter((c) => matchCmd(c, t) && (c.undo?.length || c.source));
  // Only a regular JSON file lean recorded: an entry can name a directory (a skill's folder) or symlink.
  const textOfPath = (fp) => { try { return fs.lstatSync(fp).isFile() ? fs.readFileSync(fp, 'utf8') : null; } catch { return null; } };
  // #840: 2.6.0 saved MCP edits untagged; lib/remove-edits decides which tool an edit belongs to, and classifyToolEdits
  // evaluates each file's whole state chain once (latest entry per slot decides), shared with revertToolEdits below.
  const jsonChains = new Map();
  for (const f of S.files ?? []) {
    if (f.kind !== 'json') continue;
    if (!jsonChains.has(f.path)) jsonChains.set(f.path, []);
    jsonChains.get(f.path).push(f);
  }
  // Edits a tool made inside a JSON file it shares with others (opencode.jsonc plugins, MCP configs): reverted one by one.
  const presentEdits = [...new Set(present.flatMap(editNames))];
  const classified = new Map(
    [...jsonChains].map(([fp, chain]) => [fp, classifyToolEdits(chain, textOfPath(fp), presentEdits, { toolOf: toolEditName })]),
  );
  const editsIn = (t) => (S.files ?? []).filter((f) => {
    if (f.kind !== 'json' || f.tool === t) return false;
    const c = classified.get(f.path);
    return f.applied?.some((e) => editNames(t).includes(toolEditName(e)) && (c?.revert.has(e) || c?.dropOnly.has(e)));
  });

  const removable = [];
  const userCopy = []; // an owned tool whose copy on disk is not lean-agents': the copy and its record stay (#839)
  const keptEdits = []; // `Kept: <tool> in <file>` when an edit is the user's: its record stays, so a retry can take it
  // #843: with Claude Code or Antigravity the shared CLI + skill carry one tag, so the other Playwright tool has no record of its own; it can still leave the saved tools.
  const sharedPw = (t) => ((t === 'playwright-extension' && saved.includes('playwright')) || (t === 'playwright' && saved.includes('playwright-extension'))) && (S.options?.agents ?? []).some((a) => EXT_AGENTS.includes(a));
  for (const t of present) {
    // An entry the user replaced keeps its record, so the tool has that to remove once the user restores lean's value.
    const kept = [...classified].filter(([, c]) => editNames(t).some((x) => c.keptTools.has(x))).map(([fp]) => fp);
    for (const file of kept) keptEdits.push({ tool: t, file });
    if (!filesFor(t).length && !cmdsFor(t).length && !editsIn(t).length && !kept.length && !STATELESS_TOOLS.includes(t) && !sharedPw(t)) {
      console.log(`! ${t}: no per-tool record; any files stay until --uninstall`);
    } else removable.push(t);
  }
  // #839: a copy the user installed before lean-agents is not ours: its record and the copy stay, it just leaves the
  // saved tools, and the plan runs no undo for it.
  for (const t of req.filter((t) => present.includes(t) && OWNED.has(t) && !ownsTool(S, t))) {
    if (removable.includes(t)) removable.splice(removable.indexOf(t), 1);
    userCopy.push(t);
  }
  if (!removable.length && !userCopy.length) return console.log('Nothing to remove.');
  // A tool whose copy the user installed alone: nothing to undo, so it goes straight to the saved tools and state.
  if (!removable.length) {
    for (const t of userCopy) console.log(`! ${t}: lean-agents did not install this copy; it stays (and so does its record)`);
    if (o.dryRun) return console.log('Dry run: nothing was changed.');
    const p = await prompter(o.yes);
    try {
      if (!yesNo(await p.ask(`Remove ${userCopy.join(', ')} from your tools?`, 'y'))) { console.log('Cancelled.'); return; }
    } finally { p.close(); }
    writePrivateAtomic(path.join(stateDir(o.home), 'state.json'),
      `${JSON.stringify({ ...S, updatedAt: new Date().toISOString(), options: { ...S.options, tools: saved.filter((t) => !userCopy.includes(t)) } }, null, 2)}\n`);
    return console.log(`Removed: ${userCopy.join(', ')}.`);
  }
  // #777: the CLI + skill (`playwright`) and the MCP server (`playwright-mcp`) are two tools: each takes out only its own
  // records (editNames). `playwright` also takes the MCP entries VS Code and Cursor got for it while `playwright-mcp` is not saved.
  const removing = [...new Set(removable.flatMap(editNames))];
  const files = (S.files ?? []).filter((f) => removable.some((t) => editNames(t).includes(f.tool)));
  const shared = (S.files ?? []).filter((f) => f.kind === 'json' && f.applied?.some((e) => removing.includes(toolEditName(e)) && classified.get(f.path)?.revert.has(e)));
  // Every file an edit of a removable tool is in, taken out now or kept for the user: the revert reads both.
  const sharedPaths = new Set((S.files ?? []).filter((f) => f.kind === 'json' && f.applied?.some((e) => removing.includes(toolEditName(e)))).map((f) => f.path));
  for (const fp of sharedPaths) {
    const blocked = unsafe(fp, writeRoots(o));
    if (blocked) {
      console.error(`lean-agents: ${tilde(fp, o.home)}: ${blocked}; remove these tools by hand`);
      process.exitCode = 1;
      return;
    }
  }
  // #832: a lean skill is removed for every agent (one agent-less `remove <skill> -g -y`, as --uninstall does); every
  // other record keeps the undo it saved and a failed lean-skill undo stays as saved.
  // #777: the `playwright` CLI is one global install shared by every agent: removing the tool removes it, `playwright-mcp` never does.
  // A record with no undo (the CLI that was already on PATH) runs nothing: lean did not install it, so it stays on the machine.
  // #843: the CLI + skill serve `playwright` and, for Claude Code and Antigravity, `playwright-extension`. Removing one while the
  // other stays keeps them and retags the records to the one that stays, whichever tag an earlier run left on them.
  const pwKeep = removable.includes('playwright-extension') && !removable.includes('playwright') && saved.includes('playwright') ? 'playwright'
    : removable.includes('playwright') && !removable.includes('playwright-extension') && saved.includes('playwright-extension') && (S.options?.agents ?? []).some((a) => EXT_AGENTS.includes(a)) ? 'playwright-extension' : null;
  const handover = pwKeep ? (S.commands ?? []).filter((c) => c.tool === (pwKeep === 'playwright' ? 'playwright-extension' : 'playwright') && (c.source === PACKAGE || EXT_AGENTS.includes(c.agent))) : [];
  const owned = (S.commands ?? []).filter((c) => removable.some((t) => matchCmd(c, t)) && c.undo?.length && ownedUndo(c, S) && !handover.includes(c));
  // #863: a failed undo keeps the record as it was saved (its per-agent `-a`), never the agent-less form undoAll ran.
  const asSaved = new Map();
  const cmds = owned.map((c) => { const m = undoAll(c); asSaved.set(m, c); return m; });
  // A CLI install with no undo (copied from PATH) goes as a record only, with the tool that recorded it (#843: playwright-extension too).
  const cliCopied = (removable.includes('playwright') || removable.includes('playwright-extension')) && (S.commands ?? []).some((c) => c.source && !c.undo?.length);
  // One agent-less lean-skill undo serves every agent (the run dedupes it too): the plan prints it once.
  const undos = new Map(cmds.map((c) => [JSON.stringify([c.undo, c.env ?? null]), c]));
  console.log(`Removing tools: ${removable.join(', ')} (${files.length} files, ${shared.length} shared config edits, ${undos.size} commands)`);
  for (const f of shared) {
    const keys = [...new Set(f.applied.filter((e) => removing.includes(toolEditName(e)) && classified.get(f.path)?.revert.has(e)).map((e) => e.path.join('.')))];
    console.log(`  - edit: ${tilde(f.path, o.home)} (${keys.join(', ')})`);
  }
  for (const k of keptEdits.filter((k, i, a) => a.findIndex((x) => x.tool === k.tool && x.file === k.file) === i)) console.log(`Kept: ${k.tool} in ${tilde(k.file, o.home)} (changed after lean wrote it)`);
  for (const c of undos.values()) {
    console.log(`  - undo: ${c.desc}`);
    for (const argv of c.undo) console.log(`      $ ${tilde(argv.join(' '), o.home)}`);
  }
  if (o.dryRun) return console.log('Dry run: nothing was changed.');
  const p = await prompter(o.yes);
  try {
    if (!yesNo(await p.ask(`Remove ${removable.join(', ')}?`, 'y'))) { console.log('Cancelled.'); return; }
  } finally { p.close(); }
  if (!o.exec && cmds.length) throw new Error('--no-exec cannot undo commands; run without --no-exec');

  const keepCmds = [];
  const failedTools = new Set();
  let failed = 0;
  const undone = new Set(); // several agents share one global undo (`skills remove <name> -g`); run it once
  for (const c of pwUndoOrder([...cmds].reverse())) {
    console.log(`- undo: ${c.desc}`);
    const ok = c.undo.every((argv) => {
      const cmd = remapUndo(argv); // the package folder that installed it may be gone (#14)
      const key = JSON.stringify([cmd, c.env ?? null]);
      if (undone.has(key) || keepsUserPw(argv, o.home)) return true;
      const done = run(cmd, { dryRun: false, log: (l) => console.log(tilde(l, o.home)), env: c.env });
      if (done) undone.add(key);
      return done;
    });
    if (!ok) {
      console.log('  ! failed');
      failed++;
      keepCmds.push(asSaved.get(c) ?? c);
      for (const t of removable) if (matchCmd(c, t)) failedTools.add(t);
    }
  }
  const keptFiles = [];
  // A tool whose command could not be undone keeps its files too, so it stays whole for the next try.
  const fileUndo = files.filter((f) => !sharedPaths.has(f.path) && !failedTools.has(f.tool));
  for (const f of [...fileUndo].reverse()) {
    const out = undo([f], writeRoots(o)); // empty when already deleted: only the record goes
    for (const res of out) console.log(`  ${res[0].padEnd(20)} ${tilde(res[1], o.home)}`);
    if (out.some((res) => res[0].startsWith('left'))) keptFiles.push(f);
  }
  let nextFiles = (S.files ?? []).filter((f) => !fileUndo.includes(f));
  const backupDir = path.join(stateDir(o.home), 'backups', new Date().toISOString().replace(/[:.]/g, '-'));
  // The edits of each tool that came out, the way every edit resolver names its owner (#777).
  const reverting = removable.filter((t) => !failedTools.has(t)).flatMap(editNames);
  for (const fp of sharedPaths) {
    const r = revertToolEdits(nextFiles, fp, reverting, { toolOf: toolEditName, roots: writeRoots(o), backupDir, home: o.home });
    nextFiles = r.entries;
    const chain = nextFiles.filter((f) => f.path === fp);
    const dropped = chain.filter((f) => f.kind === 'json' && reverting.includes(f.tool) && !(f.applied ?? []).length);
    nextFiles = nextFiles.filter((f) => !dropped.includes(f));
    if (!fs.existsSync(fp)) continue;
    const parsed = parse(fs.readFileSync(fp, 'utf8'), [], { allowTrailingComma: true });
    if (dropped.some((f) => f.created) && !chain.some((f) => !dropped.includes(f)) && parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !Object.keys(parsed).length) {
      fs.rmSync(fp);
      continue;
    }
    if (r.edited) console.log(`  ${'edited'.padEnd(20)} ${tilde(fp, o.home)}`);
  }
  // A tool stays when any edit it owns remains in nextFiles (kept because the user changed it).
  // A file record carries no `tool` (state keeps one per write, not per tool): the edits' resolver names the owner, per tool.
  const removed = new Set(removable.filter((t) => !failedTools.has(t) && !nextFiles.some((f) => f.kind === 'json' && f.applied?.some((e) => editNames(t).includes(toolEditName(e))))));
  for (const t of userCopy) if (!failedTools.has(t)) removed.add(t);
  const nextState = {
    ...S,
    updatedAt: new Date().toISOString(),
    options: { ...S.options, tools: saved.filter((t) => !removed.has(t) && !userCopy.includes(t)) },
    files: [...nextFiles, ...keptFiles],
    // #777: a CLI install with no undo (copied from PATH) is dropped with the tool: nothing leaned on its package.
    commands: [...(S.commands ?? []).filter((c) => !owned.includes(c) && !(cliCopied && !handover.includes(c) && c.source && !c.undo?.length && (c.tool ? removable.includes(c.tool) : removable.includes('playwright')))).map((c) => (handover.includes(c) ? { ...c, tool: pwKeep } : c)), ...keepCmds],
  };
  writePrivateAtomic(path.join(stateDir(o.home), 'state.json'), `${JSON.stringify(nextState, null, 2)}\n`);
  if (failed) {
    console.log(`Not finished: ${failed} undo command(s) failed.`);
    process.exitCode = 1;
    return;
  }
  const stillKept = [...new Set(keptEdits.map((k) => k.tool))].filter((t) => !removed.has(t));
  for (const t of userCopy) console.log(`! ${t}: lean-agents did not install this copy; it stays (and so does its record)`);
  const gone = [...removed, ...userCopy];
  if (gone.length) console.log(`Removed: ${gone.join(', ')}.`);
  if (stillKept.length) console.log(`Kept: ${stillKept.join(', ')} (changed after lean wrote it; run --remove-tools again once lean's value is back).`);
  else if (!removed.size) console.log(`Kept: ${removable.join(', ')} (entries lean does not own stay).`);
}

// The plan the saved options would produce for these agents; used to tell which records an agent owns.
function planFor(o, S, agents) {
  // The declared servers and skills come from state.json, not from custom.json: a broken or missing file must not block a
  // removal. A skill comes back from its successful records (skill and source, the agent from its own record), not from
  // S.options.customSkills, which --update overwrites.
  const customMcp = (S.files ?? []).flatMap((f) => f.customMcp ?? []);
  const customSkills = [...new Map((S.commands ?? []).filter((c) => c.ok && c.customSkill && SKILLS_AGENT[c.agent]).map((c) => [c.customSkill, { skill: c.customSkill, source: / \((.+)\)$/.exec(c.desc)?.[1] }])).values()];
  return buildPlan({ ...o, ...S.options, home: o.home, json: false, agents: agents.filter((a) => ADAPTERS[a]), tools: (S.options?.tools ?? []).filter((t) => TOOL_INFO[t]), customMcp: customMcp.filter((s, i) => customMcp.findIndex((x) => x.name === s.name) === i), customSkills: customSkills.filter((s) => s.source) });
}

// --remove-agents (#719): undo the files and commands only the named agents plan; what a remaining agent also plans stays.
async function removeAgents(o) {
  const S = readState(o.home);
  if (!S) throw new Error('nothing installed (no state.json found)');
  const req = [...new Set(o.removeAgents ?? [])];
  if (!req.length) throw new Error('--remove-agents needs at least one agent name');
  const unknown = req.filter((a) => !ADAPTERS[a]);
  if (unknown.length) {
    console.error(`lean-agents: unknown agent: ${unknown.join(', ')} (available: ${Object.keys(ADAPTERS).join(', ')})`);
    process.exitCode = 2;
    return;
  }
  const saved = S.options?.agents ?? [];
  const left = saved.filter((a) => !req.includes(a));
  if (saved.length && !left.length) {
    console.error('lean-agents: that would remove every agent; use --uninstall instead');
    process.exitCode = 2;
    return;
  }
  // An agent already dropped with --agents (or left after a failed undo) is still removable while it has records.
  const keep = planFor(o, S, left);
  const mine = planFor(o, S, req);
  const keepPaths = new Set(keep.planned.map((f) => f.path));
  const keepDescs = new Set(keep.commands.map((c) => c.desc));
  const minePaths = new Set(mine.planned.map((f) => f.path).filter((p) => !keepPaths.has(p)));
  const mineDescs = new Set(mine.commands.map((c) => c.desc).filter((d) => !keepDescs.has(d)));
  const files = (S.files ?? []).filter((f) => minePaths.has(f.path));
  const owned = (c) => (req.includes(c.agent) || mineDescs.has(c.desc)) && !keepDescs.has(c.desc);
  // #832: lean-team, lean-update and setup-doctor undo per agent now. A record saved before this round (or by 2.6.0,
  // `remove <skill> -g -y`) would drop the skill for every agent, so the plan's per-agent undo for the same desc runs
  // instead; every other record (a custom skill) keeps the undo it saved.
  const perAgent = new Map(mine.commands.filter((p) => (p.undo?.[0] ?? []).includes('-a')).map((p) => [p.desc, p.undo]));
  const undoOf = (c) => (LEAN_SKILLS.has(c.tool) ? perAgent.get(c.desc) ?? c.undo : c.undo);
  // #876: the Skills CLI's `remove -a github-copilot` also deletes the ~/.agents/skills copy OpenCode or Cursor reads (skills
  // 1.11.0 remove.ts and real runs, docs/compatibility.md), so a playwright-cli skill shared with an agent that stays is dropped from the state, never undone.
  const sharedPw = (c) => c.desc?.startsWith(PW_SKILL) && keep.commands.some((k) => k.desc?.startsWith(PW_SKILL) && sharesSkill(skillAgent(k), skillAgent(c)));
  const kept = (S.commands ?? []).filter((c) => c.undo?.length && owned(c) && sharedPw(c));
  const cmds = (S.commands ?? []).filter((c) => c.undo?.length && owned(c) && !sharedPw(c)).map((c) => ({ ...c, undo: undoOf(c) }));
  const stale = (S.commands ?? []).filter((c) => !c.undo?.length && owned(c));
  const recorded = new Set((S.files ?? []).map((f) => f.path));
  const leftover = (a) => {
    const pa = planFor(o, S, [a]);
    const descs = new Set(pa.commands.map((c) => c.desc));
    return [...cmds, ...stale].some((c) => c.agent === a || descs.has(c.desc)) || pa.planned.some((f) => minePaths.has(f.path) && recorded.has(f.path));
  };
  const gone = req.filter((a) => saved.includes(a) || leftover(a));
  for (const a of req.filter((x) => !saved.includes(x))) console.log(`! ${a} is not in your configured agents${gone.includes(a) ? '; removing its leftover records' : ''}`);
  if (!gone.length) return console.log('Nothing to remove.');
  const filePaths = [...new Set(files.map((f) => f.path))];
  console.log(`Removing agents: ${gone.join(', ')} (${filePaths.length} files, ${cmds.length} commands)`);
  for (const fp of filePaths) console.log(`  - file: ${tilde(fp, o.home)}`);
  for (const c of cmds) {
    console.log(`  - undo: ${c.desc}`);
    for (const argv of c.undo) console.log(`      $ ${tilde(argv.join(' '), o.home)}`);
  }
  for (const c of kept) console.log(`  - keep: ${c.desc} (the same folder serves an agent that stays)`);
  if (o.dryRun) return console.log('Dry run: nothing was changed.');
  const p = await prompter(o.yes);
  try {
    if (!yesNo(await p.ask(`Remove ${gone.join(', ')}?`, 'y'))) { console.log('Cancelled.'); return; }
  } finally { p.close(); }
  if (!o.exec && cmds.length) throw new Error('--no-exec cannot undo commands; run without --no-exec');
  const keepCmds = [];
  const undone = new Set(); // agents can share one global undo; run it once
  for (const c of pwUndoOrder([...cmds].reverse())) {
    console.log(`- undo: ${c.desc}`);
    const ok = c.undo.every((argv) => {
      const cmd = remapUndo(argv);
      const key = JSON.stringify([cmd, c.env ?? null]);
      if (undone.has(key) || keepsUserPw(argv, o.home)) return true;
      const done = run(cmd, { dryRun: false, log: (l) => console.log(tilde(l, o.home)), env: c.env });
      if (done) undone.add(key);
      return done;
    });
    if (!ok) { console.log('  ! failed'); keepCmds.push(c); }
  }
  // Files go even if a command failed: they are lean's own records, and the failed command stays recorded for a retry.
  const keptFiles = [];
  // One undo call over every record, as --uninstall does: it reads repeated records of one path together.
  for (const [what, file] of undo(files, writeRoots(o))) {
    console.log(`  ${what.padEnd(20)} ${tilde(file, o.home)}`);
    if (what.startsWith('left')) keptFiles.push(...files.filter((f) => f.path === file));
  }
  writePrivateAtomic(path.join(stateDir(o.home), 'state.json'), `${JSON.stringify({
    ...S,
    updatedAt: new Date().toISOString(),
    options: { ...S.options, agents: left },
    files: [...(S.files ?? []).filter((f) => !files.includes(f)), ...keptFiles],
    commands: [...(S.commands ?? []).filter((c) => !cmds.some((x) => x.desc === c.desc && x.agent === c.agent && x.tool === c.tool) && !stale.includes(c) && !kept.includes(c)), ...keepCmds],
  }, null, 2)}\n`);
  if (keepCmds.length) {
    console.log(`Not finished: ${keepCmds.length} undo command(s) failed; run --remove-agents again after fixing them.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Removed: ${gone.join(', ')}.`);
}

function checkNodeFloor(o) {
  const floor = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).engines.node;
  const fake = (process.env.LEAN_AGENTS_NODE ?? '').replace(/-.*/, '');
  const override = /^v?\d+(\.\d+){0,2}$/.test(fake) ? fake.replace(/^v/, '').split('.').concat('0', '0').slice(0, 3).join('.') : null;
  const running = [process.versions.node, override].find((v) => v && !satisfies(v, floor));
  if (!running) return;
  const readOnly = ['help', 'version', 'doctor', 'usage'].includes(o.command) || o.dryRun;
  const allow = process.env.LEAN_AGENTS_ALLOW_OLD_NODE === '1';
  const nvm = findNvm({ env: process.env, home: os.homedir(), platform: process.platform, realHome: REAL_HOME });
  const fix = nodeFloorFix(floor, nvm ? installedNodes(nvm) : []);
  console.error(`lean-agents: Node ${running} is older than ${floor.replace(/^>=/, '')}, which lean-agents needs. Fix: ${fix}, or run install.sh.${readOnly || allow ? '' : ' Set LEAN_AGENTS_ALLOW_OLD_NODE=1 to run anyway.'}`);
  if (!readOnly && !allow) process.exit(1);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  checkNodeFloor(o);
  if (o.project && o.agents?.length) throw new Error('--project writes repository files only: run --agents in a separate install');
  if (o.project) { project = o.project; o.agents = []; o.exec = false; }
  if (o.json) console.log = console.error;
  isolate(o.home);
  shareProxy();
  if (o.command === 'help') return console.log(HELP);
  if (o.command === 'version') return console.log(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  if (o.command === 'doctor') {
    const state = readState(o.home);
    const planned = state?.options ? new Set(planFor(o, state, state.options.agents ?? []).planned.map((f) => f.path)) : null;
    return process.exit(doctor({ home: o.home, state, planned, exec: o.exec, nodeVersion: NODE_VERSION, json: o.json, noMcp: o.noMcp }) ? 0 : 1);
  }
  if (o.command === 'usage') {
    const network = { ...(o.networkPreset ? preset(o.networkPreset) : fromPrivacy(o.privacy) ?? readState(o.home)?.options.network ?? {}), ...o.networkFlags };
    return console.log(network.outbound === 'off' ? 'usage skipped: outbound calls are off (no request to api.github.com)' : copilotUsage());
  }
  if (o.command === 'uninstall') return uninstall(o);
  if (o.command === 'remove-tools') return removeTools(o);
  if (o.command === 'remove-agents') return removeAgents(o);
  if (o.command === 'wait-finish') {
    const dir = stateDir(o.home);
    const fake = process.env.LEAN_AGENTS_TEST === '1' ? process.env.LEAN_OPEN_PROCESSES : undefined;
    const result = await waitAndFinish({
      dir,
      token: o.finisherToken,
      readPending: () => readState(o.home)?.pending?.steps ?? [],
      listProcesses: () => (fake !== undefined ? fake.split(',').filter(Boolean) : listProcesses()),
      runFinish: () => {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', o.home, ...FINISH_ARGS], { encoding: 'utf8', env: process.env, input: '' });
        return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
      },
      sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      ...(process.env.LEAN_AGENTS_TEST === '1' && process.env.LEAN_FINISHER_POLL_MS && { poll: Number(process.env.LEAN_FINISHER_POLL_MS) }),
    });
    process.exitCode = result === 'done' || result === 'stopped' ? 0 : 1;
    return;
  }
  return install(o);
}

main().catch((e) => {
  console.error(`lean-agents: ${e.message}`);
  process.exit(1);
});
