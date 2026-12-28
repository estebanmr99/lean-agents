// Known-good versions of everything fetched at run time (core/pins.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare } from './node-runtime.mjs';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'core', 'pins.json');
export const PINS = JSON.parse(fs.readFileSync(FILE, 'utf8')).pins;

function pin(key) {
  const p = PINS[key];
  if (!p) throw new Error(`no pin for ${key} in core/pins.json`);
  return p;
}

export const npmSpec = (key) => `${pin(key).source}@${pin(key).version}`;
// owner/repo#ref: `skills add` ignores a trailing @tag (installs HEAD) but honors #tag and #<commit sha> (verified skills 1.5.18 and 1.7.4).
// A pin without `sha` (lean-update until its tag exists) falls back to the tag. `repo` is for an npm package whose skill ships in
// its GitHub repo instead (@playwright/cli -> microsoft/playwright-cli).
// #900: the caveman skill's `/caveman ultra` and `/caveman wenyan` aliases load ultracave and megacave, so those ship too.
export const CAVEMAN_SKILLS = ['caveman', 'caveman-compress', 'caveman-stats', 'ultracave', 'megacave'];
export const skillSource = (key) => `${pin(key).repo ?? pin(key).source}#${pin(key).sha ?? pin(key).version}`;
// Tag-pinned marketplaces use version; tagless repos with ref: 'commit' pin by commit SHA (verified Claude Code 2.1.339, 2026-12-07).
// shortcut: Claude Code 2.1.322 clones `#ref` as a branch (a SHA fails), so a commit pin adds its branch; verify-pins and
// --update still check the SHA. Use the SHA here once the claude-code pin is 2.1.339+ (where `#<sha>` worked, 2026-12-08).
export const marketplaceSource = (key) => `${pin(key).source}#${pin(key).ref === 'commit' ? pin(key).branch : pin(key).version}`;
// What `uvx --from` takes: the commit SHA, so a moved tag cannot change what runs.
export const gitSpec = (key) => `git+https://github.com/${pin(key).source}@${pin(key).sha}`;
// npm or git spec for a {pin:key} placeholder in core/mcp.json.
export const pinSpec = (key) => (pin(key).kind === 'git' ? gitSpec(key) : npmSpec(key));
// The `engines.node` range the pinned npm version declares (">=24.15.0"), or undefined when it declares none.
export const nodeRange = (key) => pin(key).node;
export const bunPin = () => pin('bun');
export const rtkPin = () => pin('rtk');
// An rtk older than the pinned min lacks flags the rtk steps use (0.42 has no `--agent antigravity`, #467).
export const rtkTooOld = (v) => Boolean(v) && compare(v, pin('rtk').min) < 0;
export const skillsCli = () => npmSpec('skills-cli');
// `download` pins (Bun) are verified by SHA256 at install time; `tool` (uv, gh) and `cask` (Antigravity) pins are
// package-manager installs we cannot pin, so they are a minimum and a known-good version, not something state.json
// records. `release` pins (rtk) are recorded and tracked since 3.0: lean-agents owns the copy it installs (#839).
const tracked = (p) => !p.ciOnly && !['download', 'tool', 'cask'].includes(p.kind);
// [{ key, source, via, version, min }] for the tools the update plan reports against: rtk, uv, gh, the Antigravity cask and Bun.
export const toolPins = () => Object.entries(PINS).filter(([, p]) => ['tool', 'cask', 'release'].includes(p.kind) || p.tagPrefix)
  .map(([key, p]) => ({ key, source: p.source, via: p.via ?? p.kind, version: p.version, min: p.min ?? null }));
// The advice for an old rtk, by where the resolved binary lives (not by package manager): winget or brew only when it came from them.
export function rtkUpdateAdvice(bin, { localAppData, brewPrefixes = ['/opt/homebrew', '/usr/local/Cellar'] } = {}) {
  const norm = (p) => String(p).replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
  const under = (p, dir) => Boolean(p && dir) && norm(p).startsWith(`${norm(dir)}\\`);
  if (under(bin, localAppData && `${localAppData}\\Microsoft\\WinGet`)) return 'winget upgrade --id rtk-ai.rtk -e';
  if (brewPrefixes.some((d) => under(bin, d))) return 'brew upgrade rtk';
  const from = `from https://github.com/rtk-ai/rtk/releases`;
  return bin ? `replace ${bin} with rtk ${rtkPin().version} ${from}` : `install rtk ${rtkPin().version} ${from}`;
}

// A step recorded under another Node version is the same step: `install context-mode on Node 22.20.0` matches a Node 24 run.
// A step recorded under another Node counts as ours only while this Node does not already have the tool (#702).
// #839: an rtk step names the version it installs, so a pin move makes it a new step (2.6.0's `install rtk` stays recorded).
export const isSameStep = (recorded, desc, installedHere = false) => {
  const m = /^(.*on Node )/.exec(desc);
  const pinned = /^install (rtk) v\d/.exec(desc);
  return recorded === desc || (!installedHere && Boolean(m) && recorded.startsWith(m[1]))
    || (Boolean(pinned) && installedHere && recorded.replace(/ v\d[\d.]*$/, '') === pinned[0].replace(/ v\d.*$/, ''));
};

export const pinVersions = () => Object.fromEntries(Object.entries(PINS).filter(([, p]) => tracked(p)).map(([k, p]) => [k, p.version]));

// Pin keys that differ from the tool name lean-agents saves in state.json options.tools.
const PIN_TOOL = { 'playwright-cli': 'playwright', 'opencode-dcp': 'dcp', 'ponytail-plugin': 'ponytail', 'context-mode-plugin': 'context-mode' };
export const pinTool = (key) => PIN_TOOL[key] ?? key;
// True when the saved options use this pin; the Skills CLI and the lean-update, setup-doctor and clean-slate skills ride along with every install.
export const pinInUse = (key, options) => key === 'skills-cli' || key === 'lean-update' || key === 'setup-doctor' || key === 'clean-slate'
  || (key === 'orca-cli' ? (options.terminals ?? []).includes('orca')
    : key === 'warp-opencode' ? (options.terminals ?? []).includes('warp')
      : key === 'warp-claude-plugin' ? (options.terminals ?? []).includes('warp') && (options.agents ?? []).includes('claude')
        // #865/#923: playwright-extension installs the same CLI + skill for Claude Code, Antigravity and OpenCode (playwright-cli.mjs EXT_AGENTS).
        : key === 'playwright-cli' ? (options.tools ?? []).includes('playwright') || ((options.tools ?? []).includes('playwright-extension') && (options.agents ?? []).some((a) => a === 'claude' || a === 'antigravity' || a === 'opencode-v2'))
          : (options.tools ?? []).includes(PIN_TOOL[key] ?? key));

function savedCommitSha(saved, key, p) {
  if (typeof saved.pinShas?.[key] === 'string') return saved.pinShas[key];
  const files = saved.files ?? [];
  for (let i = files.length - 1; i >= 0; i--) {
    const hit = (files[i]?.ignore ?? []).find((e) => e?.repo === p.source && typeof e.ref === 'string');
    if (hit) return hit.ref;
  }
  const prefix = `${p.source}#`;
  for (const c of saved.commands ?? []) {
    const add = (c?.run ?? []).find((a) => a[0] === 'claude' && a[1] === 'plugin' && a[2] === 'marketplace' && a[3] === 'add' && a[4]?.startsWith(prefix));
    if (add) return add[4].slice(prefix.length);
  }
  return null;
}

// [{ tool, installed, pinned }] for pins in use whose saved version (or commit sha for ref: 'commit' pins) differs from core/pins.json now.
export function behindPins(saved, pins = PINS) {
  const out = [];
  for (const [k, v] of Object.entries(saved.pins ?? {})) {
    const p = pins[k];
    if (!p || !tracked(p) || !pinInUse(k, saved.options)) continue;
    if (p.version !== v) {
      out.push({ tool: k, installed: v, pinned: p.version });
    } else if (p.ref === 'commit' && p.sha) {
      const have = savedCommitSha(saved, k, p);
      if (have && have !== p.sha) {
        out.push({ tool: k, installed: `${v}@${have.slice(0, 7)}`, pinned: `${p.version}@${p.sha.slice(0, 7)}` });
      }
    }
  }
  return out;
}
