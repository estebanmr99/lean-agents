// #923: 2.9.0 writes no Playwright MCP server, so tests that undo one start from the entries and records 2.7/2.8 left: the
// `playwright` server (tool `playwright-mcp`) in every MCP config lean wrote, the `playwright-extension` server where 2.8 wrote
// it (OpenCode, VS Code, the Copilot harness, Cursor) and Claude Code's `claude mcp add` record. Comments and other keys stay.
import fs from 'node:fs';
import path from 'node:path';
import { modify, applyEdits } from 'jsonc-parser';
import { sha } from '../../scripts/lib/fsops.mjs';

export const PW_PIN = '@playwright/mcp@0.0.87';
const HEADLESS = ['npx', '-y', PW_PIN, '--headless'];
const EXTENSION = ['npx', '-y', PW_PIN, '--extension'];
// [file pattern, server parent, entry shape, 2.8 wrote playwright-extension there]
const CLIENTS = [
  [/[\\/]opencode[\\/]opencode\.jsonc$/, ['mcp', 'servers'], (c) => ({ type: 'local', command: c }), true],
  [/[\\/]\.gemini[\\/]config[\\/]mcp_config\.json$/, ['mcpServers'], ([command, ...args]) => ({ command, args }), false],
  [/[\\/]User[\\/]mcp\.json$/, ['servers'], ([command, ...args]) => ({ type: 'stdio', command, args }), true],
  [/[\\/]\.copilot[\\/]mcp-config\.json$/, ['mcpServers'], ([command, ...args]) => ({ command, args }), true],
  [/[\\/]\.cursor[\\/]mcp\.json$/, ['mcpServers'], ([command, ...args]) => ({ command, args }), true],
];
export const pwEntry = (file, launch = HEADLESS) => CLIENTS.find(([re]) => re.test(file))?.[2](launch);

// Adds the 2.8 entries to every client config the state records (the latest record of each file), as lean wrote them, and
// saves `playwright-mcp` (and `playwright-extension` with `extension`) in the tools. Returns the files it changed.
export function seedPlaywrightMcp28(stateFile, { extension = true } = {}) {
  const S = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const changed = [];
  for (const fp of new Set(S.files.filter((f) => f.kind === 'json').map((f) => f.path))) {
    const client = CLIENTS.find(([re]) => re.test(fp));
    if (!client || !fs.existsSync(fp)) continue;
    const [, parent, shape, ext] = client;
    const entries = [[[...parent, 'playwright'], shape(HEADLESS), 'playwright-mcp'], ...(extension && ext ? [[[...parent, 'playwright-extension'], shape(EXTENSION), 'playwright-extension']] : [])];
    let text = fs.readFileSync(fp, 'utf8');
    for (const [keyPath, value] of entries) text = applyEdits(text, modify(text, keyPath, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
    fs.writeFileSync(fp, text);
    const rec = S.files.filter((f) => f.path === fp && f.kind === 'json').at(-1);
    rec.hash = sha(text);
    for (const [keyPath, value, tool] of entries) rec.applied.push({ path: keyPath, value, mode: 'setIfAbsent', tool });
    changed.push(fp);
  }
  if (S.options.agents.includes('claude')) {
    S.commands.push({ desc: 'playwright MCP server (user scope)', ok: true, undo: [['claude', 'mcp', 'remove', '--scope', 'user', 'playwright']], tool: 'playwright-mcp' });
  }
  S.options.tools = [...new Set([...S.options.tools, 'playwright-mcp', ...(extension ? ['playwright-extension'] : [])])];
  fs.writeFileSync(stateFile, JSON.stringify(S, null, 2));
  return changed;
}

export const seedHome = (home, opts) => seedPlaywrightMcp28(path.join(home, '.config', 'lean-agents', 'state.json'), opts);
