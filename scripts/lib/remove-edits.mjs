// --remove-tools and #777's --update migration: which recorded edits a tool's removal takes out. The plan (editsFor, shared,
// the printed lines) and the revert (revertToolEdits) both ask these one place, so a line the plan prints is a line the revert takes out.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { editChanged } from './fsops.mjs';

// OpenCode 2 and the Copilot harness: `mcp.servers.<id>`. Antigravity, Copilot and Cursor: `mcpServers.<id>`. VS Code: `servers.<id>`.
const MCP_PARENTS = [['mcp', 'servers'], ['mcpServers'], ['servers']];
const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../core/mcp.json');
let ids = null;
// #777: the `playwright-mcp` tool wrote the core `playwright` entry, so its id resolves to that server. #923: the Playwright MCP
// servers left core/mcp.json in 2.9.0; their ids stay here so the entries earlier releases wrote are still lean's to take back.
export const RETIRED_MCP = ['playwright', 'playwright-extension'];
const coreIds = () => (ids ??= new Set([...Object.keys(JSON.parse(readFileSync(CORE, 'utf8')).servers ?? {}), ...RETIRED_MCP, 'playwright-mcp']));

// The core MCP tool id an edit writes, when its parent is exactly one lean writes in. Entry-level `customMcp` marks a file
// with a server of the same name, not of its own (2.6.0 recorded no tag at all), so it rules nothing out by itself.
// Any untagged edit outside those MCP parents (e.g. lean's own agents/model/repair writes) returns null and is never reverted
// by --remove-tools.
export function editTool(e) {
  if (e?.tool) return e.tool;
  const parent = e?.path?.slice(0, -1);
  return mcpServer(e?.path);
}

// The core server an edit's path names (`mcp.servers.<id>`, `mcpServers.<id>`, `servers.<id>`), or null.
function mcpServer(p) {
  const parent = p?.slice(0, -1);
  if (!parent?.length || !MCP_PARENTS.some((q) => q.length === parent.length && q.every((k, i) => k === parent[i]))) return null;
  const key = p.at(-1);
  return coreIds().has(key) ? key : null;
}

// #777: the `playwright` tool is now the CLI + skill and the MCP entry is the `playwright-mcp` tool's. The entry keeps its old
// shape and key (`playwright`) in every client, so only the record's tag is renamed: a 2.6.0 edit was untagged under the core key
// `playwright`, and an entry tagged `playwright-mcp` resolves to that same core id here. Every other `playwright` edit entry is
// the CLI's own (the skill's files, removing Claude Code's `playwright` server) and stays with the `playwright` tool.
const isMcpEntry = (e) => (e?.tool ? e.tool === 'playwright-mcp' : editTool(e) === 'playwright' && e?.path?.at(-1) === 'playwright');
export const toolEditName = (e) => (isMcpEntry(e) ? 'playwright-mcp' : editTool(e));
// #777: a Playwright MCP server slot (`mcp.servers.playwright`, `mcpServers.playwright`), tagged or not (2.6.0 tagged nothing).
// #923: the `playwright-extension` slot too: 2.9.0 writes no Playwright MCP server, so both are retired entries.
export const isPlaywrightMcpEntry = (e) => RETIRED_MCP.includes(mcpServer(e?.path));
// #777/#923 migration in --update: a Playwright MCP server entry, tagged or not, is taken out as `playwright-mcp`; every other
// edit (the CLI's own, the skill's files) returns null and stays.
export const mcpEditOwner = (e) => (isPlaywrightMcpEntry(e) ? 'playwright-mcp' : null);
// #777: the edit owners (toolEditName) a request for `t` takes out. `playwright-mcp` takes its own entries only, never the CLI
// + skill. `playwright` takes the CLI + skill, and the MCP entries VS Code and Cursor got for it only while `playwright-mcp` is
// not saved: with both saved those entries belong to `playwright-mcp`. `saved` is the tools the state keeps.
export const removalEdits = (t, saved = []) => (t === 'playwright' && !saved.includes('playwright-mcp') ? ['playwright', 'playwright-mcp'] : [t]);

// `doc` is the file as it is now, or null when it is gone. Every edit (tagged or not) counts only while the file still holds
// the value lean wrote it as (fsops.editChanged); one the user replaced is theirs, in a 2.6.0 file under another tool's key
// too. Claiming it would print `edited`/`Removed:` for an entry the revert leaves where it is.
export function editsToRevert(e, tools, doc) {
  const tool = editTool(e);
  if (!tools.includes(tool)) return null;
  return doc !== null && editChanged(doc, e) ? null : tool;
}
