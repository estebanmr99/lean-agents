// --remove-tools: which recorded edits a tool's removal takes out. The plan (editsFor, shared, the printed lines) and the
// revert (revertToolEdits) both ask these one place, so a line the plan prints is a line the revert takes out.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { editChanged } from './fsops.mjs';

// OpenCode 2 and the Copilot harness: `mcp.servers.<id>`. Antigravity, Copilot and Cursor: `mcpServers.<id>`. VS Code: `servers.<id>`.
const MCP_PARENTS = [['mcp', 'servers'], ['mcpServers'], ['servers']];
const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../core/mcp.json');
let ids = null;
const coreIds = () => (ids ??= new Set(Object.keys(JSON.parse(readFileSync(CORE, 'utf8')).servers ?? {})));

// The core MCP tool id an edit writes, when its parent is exactly one lean writes in. Entry-level `customMcp` marks a file
// with a server of the same name, not of its own (2.6.0 recorded no tag at all), so it rules nothing out by itself.
// Any untagged edit outside those MCP parents (e.g. lean's own agents/model/repair writes) returns null and is never reverted
// by --remove-tools.
export function editTool(e) {
  if (e?.tool) return e.tool;
  const parent = e?.path?.slice(0, -1);
  if (!parent?.length || !MCP_PARENTS.some((p) => p.length === parent.length && p.every((k, i) => k === parent[i]))) return null;
  const key = e.path.at(-1);
  return coreIds().has(key) ? key : null;
}

// `doc` is the file as it is now, or null when it is gone. Every edit (tagged or not) counts only while the file still holds
// the value lean wrote it as (fsops.editChanged); one the user replaced is theirs, in a 2.6.0 file under another tool's key
// too. Claiming it would print `edited`/`Removed:` for an entry the revert leaves where it is.
export function editsToRevert(e, tools, doc) {
  const tool = editTool(e);
  if (!tools.includes(tool)) return null;
  return doc !== null && editChanged(doc, e) ? null : tool;
}
