// --remove-tools: which recorded edits a tool's removal takes out. The plan (editsFor, shared, the printed lines) and the
// revert (revertToolEdits) both ask these one place, so a line the plan prints is a line the revert takes out.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as fsops from './fsops.mjs';
// #846: fsops imports keptEdits back (a cycle), so the bindings are read at call time, after both modules have loaded.
const editChanged = (...a) => fsops.editChanged(...a);
const editSlotKey = (...a) => fsops.editSlotKey(...a);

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
// too. Claiming it would print `edited`/`Removed:` for an entry the revert leaves where it is. --uninstall asks the same.
export function editsToRevert(e, tools, doc) {
  const tool = editTool(e);
  if (!tools.includes(tool)) return null;
  return doc !== null && editChanged(doc, e) ? null : tool;
}

// `doc` is the file as it is now, or null: the edits of one file's records the user replaced after lean wrote them (#840's
// rule, which --uninstall asks too). A superseded slot (install at v1, --update at v2) is judged on its latest write, so a
// lock or pin bumped afterwards is still lean's. A list entry lean moved in place from a value the user had chosen (a pin bump)
// is not the user's: taking it out would put their choice back.
export function keptEdits(chain, doc) {
  if (doc === null) return [];
  const slots = new Map();
  // A record with edits is the later say on a slot than an edit-less header of the same file (--update copies one).
  const said = [...chain].sort((a, b) => (a.applied?.length ? 0 : 1) - (b.applied?.length ? 0 : 1));
  for (const entry of said) for (const e of entry.applied ?? []) slots.set(editSlotKey(e), [...(slots.get(editSlotKey(e)) ?? []), e]);
  return [...slots.values()].flatMap((list) => {
    const e = list.at(-1);
    const bump = e.mode === 'arrayAdd' && !!e.legacy && Array.isArray(e.previous) && e.previous.includes(e.value);
    // #846: an entry the user replaced after lean wrote it stays, whatever lean filled; only a key lean rewrote over an old
    // one (the tool's own section) is lean's to take out.
    if (!editChanged(doc, e) || bump || e.skeleton) return [];
    // Only the latest record of a superseded slot decides, and the record kept is it alone: an older record of the same slot
    // must never come back as the newest (install at v1, --update to v2, the user restores v2 -> the v1 record stays out, #846).
    return [e];
  });
}
