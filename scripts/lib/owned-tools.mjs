import { which } from './system.mjs';

// #839: rtk and context-mode are lean-owned. A package-manager install is pinned where the manager can pin it, and its undo
// is recorded only when the tool was missing before lean-agents installed it, so --uninstall (and --remove-tools) take back
// only a copy lean-agents installed. gh, git, uv, bun and the tool Node are installed if missing and never removed.
// A copy on PATH is claimed only while state.json still carries the install record this lean-agents wrote (`owner: 'lean'`).
// #839 review: no state field holds the binary path (lean.mjs never saved `c.bin`), so ownership is the record's own tool,
// its owner mark and its undo (a record without an undo installed nothing); anything else reads as not owned.
export const UNOWNED_NOTE = 'gh, git, uv, bun and the tool Node are installed only if missing and never removed: their version is not enforced';
export const OWNED_TOOLS = ['rtk', 'context-mode'];

// True while state.json says lean-agents installed this tool: its install record has an undo to run and is not marked
// `owner: 'user'` (a 2.6.0 context-mode record has an undo and no mark: lean ran it). A 2.6.0 rtk record (undo: []) and a
// missing one read as not owned, so their undo never runs.
// `usable` (used by --uninstall) also requires the record to follow the `remove install` step of a moved pin, if any.
export const ownsTool = (state, tool, { usable = false } = {}) => {
  const cmds = Array.isArray(state?.commands) ? state.commands : [];
  return cmds.some((c, i) => c && c.ok !== false && (c.owner ?? 'lean') === 'lean' && c.tool === tool
    && Array.isArray(c.undo) && c.undo.length > 0 && /^install /.test(c.desc ?? '')
    && (!usable || !/^remove install /.test(cmds[i - 1]?.desc ?? '')));
};

// Where the Windows winget manifest for rtk lives (the package id is rtk-ai.rtk).
export const RTK_WINGET = 'rtk-ai.rtk';
// Only tools a running OpenCode loads: others can be updated while it stays open. The step carries `oc`; the caller adds the
// flag only when an OpenCode agent is selected.
const OC_LOADS = new Set(OWNED_TOOLS);

// What installing one owned tool plans. rtk comes from the package manager lean already uses: Homebrew on macOS (it
// cannot install an older formula, so --doctor checks the version) and a version-pinned winget manifest on Windows.
// context-mode is `run` (the tool Node's npm install) with `undo`; the caller supplies both. `installed` is the copy on
// PATH (or the tool's own missing state); any copy already there is the user's and is left in place.
export function ownedToolStep(tool, { platform = process.platform, pin, installed = null, run = null, undo = null, env = undefined } = {}) {
  if (installed) return { tool, owner: 'user', desc: `${tool} ${installed} is yours: left in place, lean-agents does not own it`, oc: OC_LOADS.has(tool) };
  const next = `install ${tool} ${pin.version}`;
  if (tool === 'rtk') {
    const argv = platform === 'win32'
      ? ['winget', 'install', '--id', RTK_WINGET, '--version', pin.version.replace(/^v/, ''), '-e', '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements']
      : platform === 'darwin' ? ['brew', 'install', 'rtk'] : null;
    if (!argv) return { tool, desc: `rtk ${pin.version} has no pinned install for ${platform}: install it from https://github.com/rtk-ai/rtk#installation`, owner: 'none', manual: true };
    const back = platform === 'win32' ? ['winget', 'uninstall', '--id', RTK_WINGET, '-e'] : ['brew', 'uninstall', 'rtk'];
    return { tool, owner: 'lean', desc: next, run: [argv], undo: [back], oc: OC_LOADS.has(tool) };
  }
  // No run: the caller installs this tool from its own Node (context-mode above the Node floor), as it did before #839.
  if (!run?.length) return { tool, owner: 'lean', desc: next, oc: OC_LOADS.has(tool) };
  return { tool, owner: 'lean', desc: next, run, ...(undo?.length && { undo }), ...(env && { env }), oc: OC_LOADS.has(tool) };
}
