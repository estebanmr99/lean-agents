// #923: 2.9.0 keeps only the Playwright CLI + skill. `--tools playwright-mcp` stops with a usage message, `playwright-extension`
// writes no MCP server, and --update / --remove-tools / --uninstall take out the Playwright MCP entries an earlier release
// wrote while they hold lean's value. Temp HOME, --no-exec: no external command runs.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { sha } from '../scripts/lib/fsops.mjs';
import { EXT_AGENTS } from '../scripts/lib/playwright-cli.mjs';
import { leanPlaywrightMcp } from '../scripts/lib/adapters/claude.mjs';
import { BUILTIN_MCP_NAMES } from '../scripts/lib/custom-mcp.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-923-'));
const run = (home, args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: hermeticEnv(home) });
function lean(home, args) {
  const r = run(home, args);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout;
}
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readJson = (fp) => parse(fs.readFileSync(fp, 'utf8'));
// The launches 2.7/2.8 wrote (core/mcp.json `playwright` and `playwright-extension`, pin 0.0.87).
const HEADLESS = ['npx', '-y', '@playwright/mcp@0.0.87', '--headless'];
const EXTENSION = ['npx', '-y', '@playwright/mcp@0.0.87', '--extension'];

test('#923 --tools playwright-mcp stops with a usage message pointing to --tools playwright', () => {
  for (const flag of ['--tools', '--add-tools']) {
    const home = tmp();
    const r = run(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude', flag, 'playwright,playwright-mcp']);
    assert.notEqual(r.status, 0, flag);
    assert.match(r.stderr, /playwright-mcp was removed in 2\.9\.0: use --tools playwright \(Playwright CLI \+ skill\)/, flag);
    assert.ok(!fs.existsSync(stateFile(home)), `${flag}: nothing was written`);
  }
  // Nor is it offered anywhere: --help lists no playwright-mcp.
  assert.doesNotMatch(lean(tmp(), ['--help']), /playwright-mcp/);
});

test('#923 playwright-extension for opencode-v2 installs the CLI + skill and writes no MCP entry', () => {
  assert.deepEqual(EXT_AGENTS, ['claude', 'antigravity', 'opencode-v2']);
  const home = tmp();
  const plan = lean(home, ['--yes', '--no-exec', '--dry-run', '--agents', 'opencode-v2,cursor,vscode-copilot', '--tools', 'playwright-extension', '--lang', 'en']);
  assert.match(plan, /playwright-cli skill for opencode \(opencode-v2\)/);
  assert.match(plan, /attach --extension=chrome/);
  // VS Code Copilot and Cursor get a note, no skill and no server.
  assert.match(plan, /cursor, vscode-copilot: playwright-extension adds nothing here/);
  assert.doesNotMatch(plan, /playwright-cli skill for (cursor|github-copilot)/);
  assert.doesNotMatch(plan, /@playwright\/mcp/);
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2,cursor', '--tools', 'playwright-extension', '--lang', 'en']);
  const oc = readJson(path.join(home, '.config', 'opencode', 'opencode.jsonc'));
  assert.deepEqual(Object.keys(oc.mcp?.servers ?? {}).filter((k) => k.startsWith('playwright')), []);
  const cursor = path.join(home, '.cursor', 'mcp.json');
  assert.ok(!fs.existsSync(cursor) || !Object.keys(readJson(cursor).mcpServers ?? {}).some((k) => k.startsWith('playwright')));
});

// A 2.8-style install: what 2.8.0 recorded for `playwright-mcp` and `playwright-extension` in OpenCode and Cursor.
function seed28() {
  const home = tmp();
  lean(home, ['--yes', '--no-exec', '--agents', 'opencode-v2,cursor', '--tools', 'serena,playwright', '--lang', 'en']);
  const S = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  const oc = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  const cursor = path.join(home, '.cursor', 'mcp.json');
  const add = (fp, entries, onDisk = entries) => {
    const doc = readJson(fp);
    for (const [keyPath, value] of onDisk) keyPath.reduce((o, k, i) => (i === keyPath.length - 1 ? (o[k] = value) : (o[k] ??= {})), doc);
    const leanText = (() => { const d = readJson(fp); for (const [keyPath, value] of entries) keyPath.reduce((o, k, i) => (i === keyPath.length - 1 ? (o[k] = value) : (o[k] ??= {})), d); return `${JSON.stringify(d, null, 2)}\n`; })();
    fs.writeFileSync(fp, `${JSON.stringify(doc, null, 2)}\n`);
    const rec = S.files.filter((f) => f.path === fp && f.kind === 'json').at(-1);
    rec.hash = sha(leanText);
    for (const [keyPath, value, tool] of entries) rec.applied.push({ path: keyPath, value, mode: 'setIfAbsent', tool });
  };
  add(oc, [
    [['mcp', 'servers', 'playwright'], { type: 'local', command: HEADLESS }, 'playwright-mcp'],
    [['mcp', 'servers', 'playwright-extension'], { type: 'local', command: EXTENSION }, 'playwright-extension'],
  ]);
  // Cursor's entry was edited by the user after lean wrote it: it is theirs now.
  const [command, ...args] = HEADLESS;
  add(cursor, [[['mcpServers', 'playwright'], { command, args }, 'playwright-mcp']], [[['mcpServers', 'playwright'], { command, args: [...args, '--isolated'] }]]);
  S.options.tools = [...S.options.tools, 'playwright-mcp', 'playwright-extension'];
  fs.writeFileSync(stateFile(home), JSON.stringify(S, null, 2));
  return { home, oc, cursor };
}

test('#923 --update on a 2.8 state removes lean\'s Playwright MCP entries and keeps one the user edited', () => {
  const { home, oc, cursor } = seed28();
  const out = lean(home, ['--update', '--yes', '--no-exec', '--lang', 'en']);
  const servers = readJson(oc).mcp.servers;
  assert.equal(servers.playwright, undefined, 'lean\'s playwright entry is gone');
  assert.equal(servers['playwright-extension'], undefined, 'lean\'s playwright-extension entry is gone');
  assert.ok(servers.serena, 'other servers stay');
  assert.match(out, /removed the Playwright MCP entry from .*opencode\.jsonc/);
  // The user's edited entry stays, and the run says so.
  assert.deepEqual(readJson(cursor).mcpServers.playwright.args, ['-y', '@playwright/mcp@0.0.87', '--headless', '--isolated']);
  assert.match(out, /kept your Playwright MCP entry in .*mcp\.json/);
  assert.match(out, /playwright-mcp was removed in 2\.9\.0/);
  const S = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  assert.ok(!S.options.tools.includes('playwright-mcp'), 'dropped from the saved tools');
  assert.ok(S.options.tools.includes('playwright-extension'), 'playwright-extension stays a tool');
  const ocEdits = S.files.filter((f) => f.path === oc).flatMap((f) => f.applied ?? []);
  assert.ok(!ocEdits.some((e) => String(e.path.at(-1)).startsWith('playwright')), 'its records went with the entries');
  // --uninstall still keeps the user's entry.
  lean(home, ['--uninstall', '--yes', '--no-exec']);
  assert.deepEqual(readJson(cursor).mcpServers.playwright.args, ['-y', '@playwright/mcp@0.0.87', '--headless', '--isolated']);
});

test('#923 --remove-tools playwright-mcp still finds a retired tool whose records are only JSON edits', () => {
  const { home, oc } = seed28();
  const out = lean(home, ['--remove-tools', 'playwright-mcp', '--yes', '--no-exec']);
  assert.match(out, /Removing tools: playwright-mcp/);
  assert.equal(readJson(oc).mcp.servers.playwright, undefined);
  // The extension entry is not playwright-mcp's: --update takes it (above), --remove-tools playwright-mcp does not.
  assert.ok(readJson(oc).mcp.servers['playwright-extension']);
});

test('#923 the retired names stay reserved and Claude Code\'s server is removed only with lean\'s launch', () => {
  for (const name of ['playwright', 'playwright-extension']) assert.ok(BUILTIN_MCP_NAMES.includes(name), name);
  assert.ok(leanPlaywrightMcp('playwright:\n  Command: npx\n  Args: -y @playwright/mcp@0.0.87 --headless\n'));
  // Only the exact launches lean shipped (core/mcp.json and core/pins.json history): each pin, with or without --headless, and @latest.
  for (const v of ['0.0.83', '0.0.85', '0.0.86', '0.0.87']) {
    assert.ok(leanPlaywrightMcp(`  Args: -y @playwright/mcp@${v} --headless`), v);
    assert.ok(leanPlaywrightMcp(`  Args: -y @playwright/mcp@${v}`), `${v} before --headless`);
  }
  assert.ok(leanPlaywrightMcp('  Args: -y @playwright/mcp@latest'));
  assert.ok(!leanPlaywrightMcp('  Args: -y @playwright/mcp@0.0.90 --headless --isolated'), 'another pin and a flag: the user\'s');
  assert.ok(!leanPlaywrightMcp('  Args: -y @playwright/mcp@0.0.87 --headless --isolated'), 'an extra flag: the user\'s');
  assert.ok(!leanPlaywrightMcp('  Args: -y @playwright/mcp@0.0.41 --headless'), 'a pin lean never shipped');
  assert.ok(!leanPlaywrightMcp('  Args: -y @playwright/mcp@latest --headless'), 'a launch lean never wrote is the user\'s');
  assert.ok(!leanPlaywrightMcp('  Args: -y @playwright/mcp@0.0.87 --extension'), 'Claude Code never got the extension server');
  assert.ok(!leanPlaywrightMcp(''));
});
