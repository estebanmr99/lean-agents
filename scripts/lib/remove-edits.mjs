// --remove-tools: which recorded edits a tool's removal takes out. The plan (editsFor, shared, the printed lines) and the
// revert (revertToolEdits) both ask these one place, so a line the plan prints is a line the revert takes out.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { getAt } from './fsops.mjs';

// OpenCode 2 and the Copilot harness: `mcp.servers.<id>`. Antigravity, Copilot and Cursor: `mcpServers.<id>`. VS Code: `servers.<id>`.
const MCP_PARENTS = [['mcp', 'servers'], ['mcpServers'], ['servers']];
const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../core/mcp.json');
let ids = null;
const coreIds = () => (ids ??= new Set(Object.keys(JSON.parse(readFileSync(CORE, 'utf8')).servers ?? {})));

// The core MCP tool id an edit writes, when its parent is exactly one lean writes in. Entry-level `customMcp` marks a file
// with a server of the same name, not of its own (2.6.0 recorded no tag at all), so it rules nothing out by itself.
export function editTool(e) {
  if (e.tool) return e.tool;
  const parent = e.path?.slice(0, -1);
  if (!MCP_PARENTS.some((p) => p.length === parent.length && p.every((k, i) => k === parent[i]))) return null;
  const key = e.path.at(-1);
  return coreIds().has(key) ? key : null;
}

// An edit's value first, else the value of an entry it upgraded (the old command `upgradeIf` replaced, still there if the
// file was never written): either one still there means the entry is lean's to take.
const sameValue = (text, e, v) => isDeepStrictEqual(v, e.value) || (e.mode === 'upgradeIf' && e.legacy?.some((l) => isDeepStrictEqual(v, l)));

// `doc` is the file as it is now, or null when it is gone. A tagged edit resolves by itself, but an untagged MCP edit counts
// only while the file still holds the value lean wrote it as: in a 2.6.0 file the entry under another tool's key can be the
// user's own, and claiming it would print `edited`/`Removed:` for an entry the revert then leaves where it is.
export function editsToRevert(e, tools, doc) {
  const tool = editTool(e);
  if (!tools.includes(tool)) return null;
  if (e.tool || !doc) return tool;
  return sameValue(doc, e, getAt(doc, e.path)) ? tool : null;
}
