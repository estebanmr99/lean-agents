// File operations: plan each change without touching disk, then apply with backups.
// Three action kinds:
//   file  - a whole file lean-agents owns (rules, agent definitions, loaders)
//   json  - edits to a JSON/JSONC file the user owns; comments and formatting survive
//   block - a marked block inside a text file the user owns (CLAUDE.md, AGENTS.md);
//           toml: true uses # markers and puts the block first, so its keys stay top-level;
//           id: '<name>' uses # markers named by id (shell rc files: several blocks per file, and HTML markers break the shell)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, modify, applyEdits, findNodeAtLocation, parseTree } from 'jsonc-parser';
import * as removeEdits from './remove-edits.mjs';

// Rename that waits out a file another process holds for a moment (Windows antivirus or indexer: EBUSY, EPERM, EACCES on a file
// just written). Retries `tries` times, `ms` apart; if it still fails, the error says so and keeps its code.
const waitMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function renameRetry(from, to, { rename = fs.renameSync, sleep = waitMs, tries = 8, ms = 250 } = {}) {
  for (let i = 1; ; i++) {
    try { return rename(from, to); } catch (e) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      if (i >= tries) throw Object.assign(new Error(`${e.message} (still locked after ${tries} tries over ${Math.round(((tries - 1) * ms) / 1000)} s: another program holds it; close it and try again)`), { code: e.code });
      sleep(ms);
    }
  }
}

export const OWNED_MARK = 'managed by lean-agents';
const BLOCK_START = '<!-- lean-agents:start -->';
const BLOCK_END = '<!-- lean-agents:end -->';
const TOML_START = '# lean-agents:start';
const TOML_END = '# lean-agents:end';
const FORMAT = { formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' } };

export const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
// What a path holds, without following it: a link by its target, a file by its bytes, a folder by every file under it (#728: Orca
// installs skills as folders of files, and only an unchanged copy is lean-agents' to remove).
export function digestPath(p, lstat = fs.lstatSync) {
  let stat;
  try { stat = lstat(p); } catch { return null; } // a path that is gone (or a dangling link Windows refuses) is simply not there
  if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(p)}`;
  if (stat.isFile()) return `sha256:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`;
  const hash = crypto.createHash('sha256');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = path.join(d, e.name);
      hash.update(`${e.name}\0`);
      if (e.isDirectory()) walk(f); else if (e.isSymbolicLink()) hash.update(fs.readlinkSync(f)); else hash.update(fs.readFileSync(f));
    }
  };
  walk(p);
  return `sha256:${hash.digest('hex')}`;
}

// Only a regular file's text: a recorded Orca skill folder (#728) exists but cannot be read as text (EISDIR).
const read = (p) => {
  try { return fs.lstatSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null; } catch { return null; }
};

// The mark counts only in the first lines (a skill's frontmatter pushes it past line 5), so a user file that merely mentions it stays theirs.
const OWNED_LINES = 10;
export const hasMark = (text) => text.split('\n', OWNED_LINES).join('\n').includes(OWNED_MARK);

// True when `child` is `root` or below it, after resolving symlinks. Fails closed: any realpath error other than a
// missing path (EACCES, ELOOP, ...) or a dangling symlink means "not inside". Win32 paths are compared case-insensitively.
export function isInside(child, root, { platform = process.platform, realpath = fs.realpathSync.native } = {}) {
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  // \\?\UNC\server\share is \\server\share; any other \\?\ prefix is dropped.
  const bare = (p) => p.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
  const canon = (p) => {
    try {
      let abs = P.resolve(p);
      if (win) abs = bare(abs);
      const tail = [];
      for (;;) {
        try {
          const real = realpath(abs);
          const joined = tail.length ? P.join(real, ...tail.reverse()) : real;
          return win ? bare(joined).toLowerCase() : joined;
        } catch (e) {
          if (!e || !['ENOENT', 'ENOTDIR'].includes(e.code)) throw e;
          // "Missing" for a link that exists means it dangles: a write would follow it to an unknown place.
          if (isLink(abs)) throw e;
          const up = P.dirname(abs);
          if (up === abs) throw e;
          tail.push(P.basename(abs));
          abs = up;
        }
      }
    } catch { return null; }
  };
  // `..` is collapsed here before symlinks are resolved, but after them by the OS: such a path cannot be checked.
  if ([child, root].some((p) => p.split(win ? /[\\/]/ : '/').includes('..'))) return false;
  const childCanon = canon(child);
  const rootCanon = canon(root);
  if (!childCanon || !rootCanon) return false;
  const rel = P.relative(rootCanon, childCanon);
  return rel === '' || (!rel.startsWith('..') && !P.isAbsolute(rel));
}

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

// Why a target must not be written, or null. A symlinked target or a real parent outside the roots is never touched (edit by hand).
export function unsafe(target, roots) {
  if (isLink(target)) {
    let real = '?';
    try { real = fs.realpathSync(target); } catch { /* dangling link */ }
    return `symlink to ${real}; edit by hand`;
  }
  if (!roots?.length) return null;
  const dir = path.dirname(path.resolve(target));
  return roots.filter(Boolean).some((r) => isInside(dir, r)) ? null : 'outside home and project';
}

// The same question for a copy or link Orca wrote (#728), which --uninstall removes whole. A link is judged by where it sits,
// never by its target (it may dangle; removing it does not follow it). A root, or a folder holding one, is never removed.
export function unsafeSkill(target, roots) {
  const abs = path.resolve(target);
  const all = (roots ?? []).filter(Boolean).map((r) => path.resolve(r));
  if (all.some((r) => r === abs || (!isLink(abs) && isInside(r, abs)))) return 'a root folder';
  return all.some((r) => isInside(path.dirname(abs), r)) ? null : 'outside home and project';
}

// Backups can hold secrets from the user's config: owner-only files in owner-only dirs.
export function writePrivate(file, text) {
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}
// state.json: a crash or full disk mid-write must not truncate the only record of what to undo, so write a temp file
// in the same folder (the rename stays on one volume), fsync it, then swap it in. Any failure keeps the old file.
export function writePrivateAtomic(file, text, { rename = renameRetry } = {}) {
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    rename(tmp, file);
  } catch (e) {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already failing */ }
    try { fs.unlinkSync(tmp); } catch { /* never created, or already renamed */ }
    throw e;
  }
}
export const dropBackups = (dir) => fs.rmSync(dir, { recursive: true, force: true });
export function privateDir(dir, stop) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (let d = dir; ; d = path.dirname(d)) {
    fs.chmodSync(d, 0o700);
    if (d === stop || path.dirname(d) === d) break;
  }
}

// Package name of an npm plugin spec: 'pkg@1.2.3' and '@scope/pkg@1.2.3' lose the version.
const pkgName = (v) => (typeof v === 'string' ? v.replace(/(?!^)@[^@/]*$/, '') : v);

// Exported for lib/remove-edits.mjs: is the value lean recorded still at this key path?
export function getAt(text, keyPath) {
  const tree = parseTree(text);
  if (!tree) return undefined;
  const node = findNodeAtLocation(tree, keyPath);
  return node === undefined ? undefined : parse(text.slice(node.offset, node.offset + node.length));
}
// An edit whose current value on disk is not what lean left behind: the user changed it, so it is theirs and every revert
// leaves it alone. A key or element the user already deleted counts as removed (false), not changed; unparseable JSONC
// fails closed (true, keep it). Shared by --remove-tools' plan and revert so both agree.
export const editChanged = (text, e) => {
  const errors = [];
  parse(text.replace(/^\uFEFF/, ''), errors, { allowTrailingComma: true });
  if (errors.length) return true;
  const v = getAt(text, e.path);
  if (v === undefined) return false;
  // An arrayAdd added a value to the list: unchanged while it is still there or already deleted; changed if the user
  // replaced a pinned package with another version of the same package, or replaced the list with a non-array.
  if (e.mode === 'arrayAdd') {
    if (!Array.isArray(v)) return true;
    if (v.some((x) => isDeepStrictEqual(x, e.value))) return false;
    return !!(e.legacy && typeof e.value === 'string' && v.some((x) => pkgName(x) === pkgName(e.value)));
  }
  // An arrayRemove dropped a value: unchanged while it stays off the list (or the list is gone); changed if the user put it back.
  if (e.mode === 'arrayRemove') return Array.isArray(v) && v.some((x) => isDeepStrictEqual(x, e.value));
  // A remove dropped a key: unchanged while the key is still gone; changed if the user put a value back.
  if (e.mode === 'remove') return v !== undefined;
  // Every key-writing mode (set, setIfAbsent, upgradeIf): a key the user already deleted counts as removed, not changed;
  // otherwise it is lean's only while the current value still matches what lean wrote.
  return valueChanged(v, e.value);
};

// The same as editChanged, for a value already at the edit's path: lean's only while it deep-equals what lean wrote. The one
// exception is a tool's extra sibling key at the TOP level of lean's non-empty object (a marketplace `installLocation`, a
// refreshed `hash`): every key lean wrote must still be there, deep-equal, and anything else at that level is the tool's.
// Any difference inside a value lean wrote (a key added to `{}` or `env`, an item added to `[]`, at any depth) is the user's.
export const valueChanged = (a, b) => {
  if (isDeepStrictEqual(a, b)) return false;
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(a) || !plain(b)) return true;
  return !Object.keys(b).length || !Object.keys(b).every((k) => Object.hasOwn(a, k) && isDeepStrictEqual(a[k], b[k]));
};

// True when `current` is the old shape in `legacy` (`*` in a string is a wildcard, `{semver}` is digits.digits.digits).
// On Windows, path separators and letter case vary (c:\ vs C:\, / vs \), so matching is case- and slash-insensitive.
export function isLegacy(current, legacy = [], { win = process.platform === 'win32' } = {}) {
  const norm = (s) => (win ? s.replace(/\\/g, '/') : s);
  const eq = (a, b) => typeof b === 'string' && typeof a === 'string'
    ? new RegExp(`^${norm(b).split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\{semver\\\}/g, '\\d+\\.\\d+\\.\\d+')}$`, win ? 'i' : '').test(norm(a))
    : a && b && typeof a === 'object' && typeof b === 'object' ? Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => eq(a[k], b[k])) : a === b;
  return legacy.some((l) => eq(current, l));
}

// modify(), but a delete of a key an earlier delete already emptied, and any edit that leaves nothing to change, is a no-op:
// jsonc-parser throws on an empty document, and a chain of entries reverts into one.
const dropKey = (text, keyPath, format) => {
  const tree = parseTree(text);
  if (!tree || !findNodeAtLocation(tree, keyPath)) return text;
  return applyEdits(text, modify(text, keyPath, undefined, format));
};

// Removes one array element with a text splice so the rest keeps its layout (jsonc-parser's modify leaves broken text
// when it drops the last element). Returns null when the value is not there.
function removeArrayValue(text, keyPath, value) {
  const tree = parseTree(text);
  const array = tree && findNodeAtLocation(tree, keyPath);
  if (array?.type !== 'array') return null;
  const kids = array.children ?? [];
  const index = kids.findIndex((n) => JSON.stringify(parse(text.slice(n.offset, n.offset + n.length))) === JSON.stringify(value));
  if (index < 0) return null;
  const node = kids[index];
  const end = node.offset + node.length;
  // The value and its own comma go; comments and the neighbours' layout stay. No comma after: the last element, so the
  // comma before it goes instead. A value alone on its line takes the line with it.
  const cut = (s, from, to) => {
    const lead = /[ \t]*$/.exec(s.slice(0, from))[0].length;
    const trail = /^[ \t]*\r?\n/.exec(s.slice(to));
    if (trail && s[from - lead - 1] === '\n') return s.slice(0, from - lead) + s.slice(to + trail[0].length);
    return s.slice(0, from) + s.slice(to);
  };
  // Whitespace and comments up to a comma: a comment may sit between a value and its comma.
  const COMMA = /^((?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*),/;
  const comma = COMMA.exec(text.slice(end));
  if (comma) {
    const to = end + comma[0].length;
    return { text: cut(text, node.offset, to + (/^[ \t]+(?=\S)/.exec(text.slice(to))?.[0].length ?? 0)), index };
  }
  if (index === 0) return { text: cut(text, node.offset, end), index };
  const prevEnd = kids[index - 1].offset + kids[index - 1].length;
  const gap = text.slice(prevEnd, node.offset);
  if (/^\s*,\s*$/.test(gap)) return { text: text.slice(0, prevEnd) + text.slice(end), index };
  // A comment between the previous element and this one stays: drop only the comma before it, then the value.
  const at = prevEnd + COMMA.exec(gap)[1].length;
  const s = text.slice(0, at) + text.slice(at + 1);
  return { text: cut(s, node.offset - 1, end - 1), index };
}

// Returns { text, applied: [edit], kept: [{path, value}] }.
// `owned`: arrayAdd edits an earlier run recorded in state.json for this file, so a past pin counts as ours.
export function applyJsonEdits(original, edits, owned = []) {
  let text = original && original.trim() ? original : '{}\n';
  const applied = [];
  const kept = [];
  for (const e of edits) {
    const current = getAt(text, e.path);
    if (e.mode === 'arrayAdd') {
      const list = Array.isArray(current) ? current : [];
      if (list.some((v) => JSON.stringify(v) === JSON.stringify(e.value))) continue;
      if (e.legacy) {
        // Pinned plugin spec: an exact legacy value, or a pin we recorded earlier, becomes the pinned one in place; any
        // other entry for the same package is the user's own choice, so it stays and nothing is added.
        const wrote = (v) => owned.some((o) => o.mode === 'arrayAdd' && JSON.stringify(o.path) === JSON.stringify(e.path) && o.value === v && pkgName(v) === pkgName(e.value));
        const old = list.findIndex((v) => e.legacy.includes(v) || wrote(v));
        if (old >= 0) {
          // `replaced`: the user's own legacy entry, so --uninstall can put it back; over an earlier pin of ours (a pin bump) it carries that pin's.
          const earlier = owned.find((o) => o.mode === 'arrayAdd' && JSON.stringify(o.path) === JSON.stringify(e.path) && o.value === list[old]);
          const replaced = !e.restore ? undefined : wrote(list[old]) ? earlier?.replaced : e.legacy.includes(list[old]) ? list[old] : undefined;
          text = applyEdits(text, modify(text, [...e.path, old], e.value, FORMAT));
          applied.push(replaced === undefined ? e : { ...e, replaced });
          continue;
        }
        const own = list.find((v) => pkgName(v) === pkgName(e.value));
        if (own !== undefined) { kept.push({ path: e.path, value: own }); continue; }
      }
      const target = Array.isArray(current) ? [...e.path, -1] : e.path;
      const value = Array.isArray(current) ? e.value : [e.value];
      text = applyEdits(text, modify(text, target, value, { ...FORMAT, isArrayInsertion: true }));
      applied.push(e);
      continue;
    }
    if (e.mode === 'arrayRemove') {
      // Drops one array value; `index` lets undo put it back where it was.
      const removed = removeArrayValue(text, e.path, e.value);
      if (!removed) continue;
      text = removed.text;
      applied.push({ ...e, index: removed.index });
      continue;
    }
    if (e.mode === 'remove') {
      // Drops the key; `previous` (recorded by plan) lets undo write it back.
      if (current === undefined) continue;
      text = dropKey(text, e.path, FORMAT);
      applied.push(e);
      continue;
    }
    if (current !== undefined) {
      if (JSON.stringify(current) === JSON.stringify(e.value)) continue;
      // A value an earlier lean run wrote at this path is ours: an older pin is upgraded, a value the user changed is kept.
      const ours = owned.some((o) => JSON.stringify(o.path) === JSON.stringify(e.path) && isDeepStrictEqual(o.value, current));
      // #846: `keepIfChanged` reads `keepUser`, set by plan from lean's own record, to tell the user's value from a baseline that
      // happens to equal it. The first run that writes the entry has no baseline: the disk value may be the user's.
      // A `setIfAbsent` declared under `keepIfChanged` (a team roster role) only fills the key in: a value there is the user's.
      const userValue = e.keepIfChanged && (e.keepUser === true || (e.keepUser !== false && (e.previous === undefined || e.mode === 'setIfAbsent')));
      // #846: a `setIfAbsent` the adapter declared as such (a declared MCP server) is a title, not an owner: the user's entry stays
      // and our record keeps the value we would have written, so no run rewrites it. `title` from plan marks the whole entry as theirs.
      const keep = e.keepIfChanged ? userValue : e.title === true || (e.mode !== 'set' && !ours && !(e.mode === 'upgradeIf' && isLegacy(current, e.legacy)));
      if (keep) {
        kept.push({ path: e.path, value: current });
        continue;
      }
    }
    text = applyEdits(text, modify(text, e.path, e.value, FORMAT));
    applied.push(e);
  }
  return { text, applied, kept };
}

// Undo edits recorded at install time, leaving every other key alone.
export function revertJsonEdits(text, applied) {
  // #846: an edit the user replaced after lean wrote it stays where it is. Its own slot's later writes (a rerun on a list)
  // still come out, and an arrayAdd a changed edit already carried forward is not put back from `replaced`.
  // #846: an entry the user replaced after lean wrote it stays, whatever lean filled; only a key lean rewrote over an old one
  // (the tool's own section) is lean's to take out.
  const changed = (e) => editChanged(text, e) && !e.skeleton;
  for (const e of [...applied].reverse()) {
    if (e.mode === 'arrayAdd') {
      const list = getAt(text, e.path);
      if (!Array.isArray(list)) continue;
      const i = list.findIndex((v) => JSON.stringify(v) === JSON.stringify(e.value));
      if (i < 0) continue;
      const later = applied.filter((x) => applied.indexOf(x) > applied.indexOf(e) && x.mode === 'arrayAdd' && editSlotKey(x) === editSlotKey(e));
      if (changed(e) || later.some((x) => changed(x))) text = applyEdits(text, modify(text, [...e.path, i], undefined, FORMAT));
      else text = applyEdits(text, modify(text, [...e.path, i], e.replaced, FORMAT));
    } else if (changed(e)) {
      // The user replaced this edit after lean wrote it (#840's rule): it stays where it is.
    } else if (e.mode === 'arrayRemove') {
      const list = getAt(text, e.path);
      if (!Array.isArray(list)) continue;
      // Already back (the user or another edit re-added it): do not insert a second copy.
      if (list.some((v) => JSON.stringify(v) === JSON.stringify(e.value))) continue;
      const at = Math.min(e.index ?? list.length, list.length);
      text = applyEdits(text, modify(text, [...e.path, at], e.value, { ...FORMAT, isArrayInsertion: true }));
    } else if (e.keepIfChanged && getAt(text, e.path) !== undefined && JSON.stringify(getAt(text, e.path)) !== JSON.stringify(e.value)) {
      // The user changed our value after install: it is theirs now.
      continue;
    } else if (e.fresh && e.previous === undefined) {
      text = dropKey(text, e.path, FORMAT);
    } else {
      text = applyEdits(text, modify(text, e.path, e.previous, FORMAT));
    }
  }
  // Drop containers lean-agents created that are now empty.
  const parents = applied.flatMap((e) => e.createdParents ?? []).sort((a, b) => b.length - a.length);
  for (const p of parents) {
    // A keepEmpty container (the Copilot harness rejects a file without mcpServers) is not dropped as our leftover.
    if (applied.some((e) => e.keepEmpty?.some((key) => samePath(key, p)))) continue;
    const v = getAt(text, p);
    const empty = Array.isArray(v) ? v.length === 0 : v && typeof v === 'object' && Object.keys(v).length === 0;
    if (empty) text = dropKey(text, p, FORMAT);
  }
  return text;
}

// Hash of a JSON file without the key paths lean-agents' own commands write (plugin installs, rtk hooks), so the doctor
// tells the user's edits from ours even when the stored whole-file hash predates those commands (#492).
// Each ignore entry is `{ path, value }` or `{ path, repo, ref }`: the key is dropped only while its value still matches.
// A marketplace source matches when its repo matches and it names no ref or the pinned one (#634).
const sameSource = (src, entry) => {
  if (!src || typeof src !== 'object' || (src.repo !== entry.repo && src.url !== entry.repo)) return false;
  return entry.ref === undefined || src.ref === undefined || src.ref === entry.ref;
};

export function userHash(text, ignore = []) {
  const data = parse(text, [], { allowTrailingComma: true });
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  for (const entry of ignore) {
    const keyPath = entry.path;
    let o = data;
    for (const k of keyPath.slice(0, -1)) o = o && typeof o === 'object' ? o[k] : undefined;
    if (!o || typeof o !== 'object' || !keyPath.length) continue;
    const value = o[keyPath.at(-1)];
    const src = value && typeof value === 'object' ? value.source : undefined;
    const match = entry.repo !== undefined ? sameSource(src, entry) : value === entry.value;
    // A marketplace entry has fields besides the source our plugin command writes; only the source is ours.
    if (match) {
      if (entry.repo === undefined) delete o[keyPath.at(-1)];
      else {
        delete value.source;
        // An entry holding only the source leaves the hash exactly as the old whole-entry drop did.
        if (!Object.keys(value).length) delete o[keyPath.at(-1)];
      }
    }
  }
  return sha(JSON.stringify(data));
}

const samePath = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);
const underPath = (path, parent) => path.length > parent.length && parent.every((k, i) => k === path[i]);

function pruneToManaged(node, prefix, ignore, managed) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    const keyPath = [...prefix, k];
    const entries = ignore.filter((e) => samePath(e.path, keyPath));
    const repoEntries = entries.filter((e) => e.repo !== undefined);
    if (repoEntries.length) {
      // A marketplace entry is only partly ours: keep its other fields in the hash (see userHash).
      const src = v && typeof v === 'object' ? v.source : undefined;
      if (repoEntries.some((e) => sameSource(src, e))) {
        const { source, ...rest } = v;
        if (Object.keys(rest).length) out[k] = rest;
        continue;
      }
      // Same repo, another ref: the user repinned our entry, so it stays in the hash.
      if (src && typeof src === 'object' && repoEntries.some((e) => src.repo === e.repo || src.url === e.repo)) {
        out[k] = v;
        continue;
      }
      // Another repo is not ours: drop it, as an unignored marketplace key would be.
    }
    if (entries.length) continue;
    if (managed.some((p) => samePath(p, keyPath))) out[k] = v;
    else if (managed.some((p) => underPath(p, keyPath))) out[k] = pruneToManaged(v, keyPath, ignore, managed);
    else if (ignore.some((e) => underPath(e.path, keyPath))) out[k] = pruneToManaged(v, keyPath, ignore, managed);
  }
  return out;
}

// Hash of what lean-agents itself manages in a planned JSON file: every managed key, with all ignored command-written
// keys removed (whatever their value). A user key outside `managed`, or an ignored key with another value, changes this
// hash, so --update never blesses it (#492).
export function managedUserHash(text, ignore = [], managed = []) {
  const data = parse(text, [], { allowTrailingComma: true });
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  return sha(JSON.stringify(pruneToManaged(data, [], ignore, managed)));
}

const idMarks = (id) => [`# lean-agents:${id}:start`, `# lean-agents:${id}:end`];

export function setBlock(original, body, toml = false, id = undefined) {
  const [open, close] = id ? idMarks(id) : toml ? [TOML_START, TOML_END] : [BLOCK_START, BLOCK_END];
  const block = `${open}\n${body.trim()}\n${close}`;
  const text = original ?? '';
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start >= 0 && end > start) {
    return text.slice(0, start) + block + text.slice(end + close.length);
  }
  if (toml) return text ? `${block}\n\n${text}` : `${block}\n`;
  const sep = text && !text.endsWith('\n\n') ? (text.endsWith('\n') ? '\n' : '\n\n') : '';
  return `${text}${sep}${block}\n`;
}

export function removeBlock(text, id = undefined) {
  for (const [open, close] of id ? [idMarks(id)] : [[BLOCK_START, BLOCK_END], [TOML_START, TOML_END]]) {
    const start = text.indexOf(open);
    const end = text.indexOf(close);
    if (start < 0 || end < start) continue;
    const head = text.slice(0, start);
    const tail = text.slice(end + close.length).replace(/^\n+/, '');
    // A block between two others leaves one blank line, not the separators of both.
    const rest = tail ? head.replace(/\n*$/, head ? '\n\n' : '') + tail : head;
    return rest.replace(/\n{3,}$/, '\n\n').replace(/^\n+$/, '');
  }
  return text;
}

// Compute what each action would do. Pure apart from reading files.
// `prior`: the `files` entries of the last state.json, to tell our earlier edits from the user's.
export function plan(actions, roots = [], prior = []) {
  const jsonPaths = new Set();
  // #846: what earlier runs of this file wrote, so a mode that keeps a user value still knows lean's own value for an entry a
  // later run declared again. A superseded edit of the same slot no longer counts: the latest say is the one the mode reads.
  const ours = (p) => {
    const chain = prior.filter((e) => e.path === p);
    const latest = new Map();
    for (const e of chain) for (const a of e.applied ?? []) latest.set(editSlotKey(a), a);
    return [...latest.values()];
  };
  for (const a of actions) {
    if (a.kind !== 'json') continue;
    if (jsonPaths.has(a.path)) throw new Error(`two json actions for ${a.path}: merge them in the adapter (#595)`);
    jsonPaths.add(a.path);
  }
  return actions.map((a) => {
    const blocked = unsafe(a.path, roots);
    if (blocked) return { ...a, before: null, after: null, status: 'skip', note: blocked };
    const before = read(a.path);
    const jsonErrors = [];
    let after;
    let hashText;
    let note = a.note ?? '';
    let applied;
    let keptKeys;
    if (a.kind === 'file') {
      if (before !== null && before !== a.content && !hasMark(before) && !a.force) {
        return { ...a, before, after: before, status: 'skip', note: 'exists and is not managed by lean-agents' };
      }
      after = a.content;
    } else if (a.kind === 'json') {
      // parse() and parseTree() both recover from broken input ({} or a partial tree), so only the syntax errors tell.
      // Windows editors write a UTF-8 BOM; it is not an error and stays in the text jsonc-parser edits.
      if (before !== null) parse(before.replace(/^\uFEFF/, ''), jsonErrors, { allowTrailingComma: true });
      if (before !== null && jsonErrors.length) {
        return { ...a, before, after: before, status: 'skip', note: 'could not parse; edit by hand' };
      }
      const absent = (keyPath) => before === null || getAt(before, keyPath) === undefined;
      const kept = ours(a.path);
      const edits = a.edits.map((e) => {
        const depth = e.mode === 'arrayAdd' ? e.path.length : e.path.length - 1;
        const createdParents = [];
        for (let k = 1; k <= depth; k++) if (absent(e.path.slice(0, k))) createdParents.push(e.path.slice(0, k));
        // A rerun over lean's own entry still owns the containers the first run made: they exist only for our key (#846).
        const ownRecord = prior.flatMap((f) => f.applied ?? []).find((o) => samePath(o.path, e.path) && o.createdParents?.length);
        for (const c of ownRecord?.createdParents ?? []) if (!createdParents.some((x) => samePath(x, c))) createdParents.push(c);
        // A key lean wrote over one that was already there (a `remove`, an `upgradeIf` of a legacy entry) is the tool's whatever
        // is in it then; a key it only filled in when absent follows #840 and stays when the user changed it.
        const skeleton = !e.marketplace && (e.mode === 'remove' || e.mode === 'upgradeIf');
        if (skeleton) e = { ...e, skeleton: true };
        const previous = before === null ? undefined : getAt(before, e.path);
        // A legacy entry is ours to move; with `restorePrevious` (MCP entries) --uninstall writes the old args back.
        const upgraded = e.mode === 'upgradeIf' && isLegacy(previous, e.legacy);
        // `keepIfChanged`: an entry lean declared before whose value the user replaced is theirs; keep lean's value as the record.
        const own = kept.find((x) => samePath(x.path, e.path));
        // The value a mode keeps is the user's only while it differs from lean's own baseline; else lean's new value is written,
        // and the edit goes through as one a rerun refreshes.
        const userValue = own && e.keepIfChanged ? (valueChanged(previous, own.value) ? { value: own.value, keepUser: true } : { keepUser: false }) : undefined;
        // #846: a `set` declared as `setIfAbsent` is a title when lean never wrote that key, or when the user replaced lean's value;
        // while the file still holds lean's own value it is refreshed like any lean entry.
        const title = e.mode === 'setIfAbsent' && !(own && isDeepStrictEqual(previous, own.value)) ? { title: true } : undefined;
        // One lean already recorded, and the file still holds it unchanged: ours to refresh, so it goes through as a plain `set`.
        const mine = e.mode === 'setIfAbsent' && !title ? { mode: 'set' } : undefined;
        // `fresh`: no earlier lean run wrote this key and it was not there before, so --uninstall drops it rather than restoring.
        const earlier = prior.some((f) => f.path === a.path && (f.applied ?? []).some((x) => samePath(x.path, e.path)));
        // An entry lean recorded before is its own even when the mode is now `set` (or says `keepIfChanged`): --uninstall drops
        // the key, leaving the user's own entry or the container alone, and never writes back a version lean superseded (#846).
        const rewrite = earlier;
        const restore = upgraded && !e.restorePrevious ? undefined : previous;
        return { ...e, ...mine, previous: rewrite ? undefined : restore, upgraded, createdParents, ...(title ?? userValue), fresh: rewrite || (!earlier && absent(e.path)) };
      });
      // Only a key lean owns, or a list entry it added, counts as lean's earlier write; an entry the user may replace is never
      // rewritten because of one.
      const owned = prior.filter((f) => f.path === a.path).flatMap((f) => f.applied ?? []).filter((o) => o.skeleton || o.mode === 'arrayAdd');
      const r = applyJsonEdits(before, edits, owned);
      after = r.text;
      applied = r.applied;
      keptKeys = r.kept.map((k) => k.path.join('.'));
      // A keepIfChanged value the user replaced is not our baseline: hash our own value, so --doctor still shows the edit.
      hashText = after;
      for (const k of r.kept) {
        const e = edits.find((x) => x.keepIfChanged && samePath(x.path, k.path));
        if (e) hashText = applyEdits(hashText, modify(hashText, e.path, e.value, FORMAT));
      }
      const moved = r.applied.filter((e) => e.mode === 'arrayAdd' && /@\d+\.\d+\.\d+$/.test(e.replaced ?? '')).map((e) => `${path.basename(a.path)} ${e.label ?? 'pin'} ${e.replaced.replace(/^.*@/, '')} -> ${e.value.replace(/^.*@/, '')}${e.why ? ` ${e.why}` : ''}`);
      const removed = r.applied.filter((e) => e.mode === 'arrayRemove').map((e) => `${path.basename(a.path)} removes ${e.label ?? 'entry'}${e.why ? ` (${e.why})` : ''}`);
      const refMoves = r.applied.filter((e) => e.mode === 'set' && e.marketplace).map((e) => `${e.marketplace} marketplace ref ${e.previous ?? '(none)'} -> ${e.value} (settings.json entry moved, plugin data kept)`);
      if (removed.length || moved.length || refMoves.length) note = [a.note, ...removed, ...moved, ...refMoves].filter(Boolean).join('; ');
      if (r.kept.length) note = [a.note, `kept your values for: ${r.kept.map((k) => k.path.join('.')).join(', ')}`].filter(Boolean).join('; ');
    } else if (a.kind === 'block') {
      after = setBlock(before, a.body, a.toml, a.id);
    }
    const status = before === null ? 'create' : before === after ? 'unchanged' : 'modify';
    // A file lean-agents created and nobody edited since holds nothing of the user's: a rerun needs no backup of it.
    const mine = prior.filter((f) => f.path === a.path);
    const noBackup = before !== null && mine.some((f) => f.created) && sha(before) === mine.at(-1).hash;
    // The new entry keeps what the nearest earlier entry says (created or backup), so --uninstall still knows the file (#12).
    const inherit = noBackup ? mine.findLast((f) => f.created || f.backup) : undefined;
    return { ...a, before, after, applied, status, note, keptKeys, noBackup, inherit, ...(a.ignore?.length && { userHash: userHash(hashText ?? after, a.ignore), baseline: hashText ?? after }) };
  });
}

// Home as `~` inside free text: only a whole folder (home + a separator), never an empty home or `/`.
// One path under home as ~: case-insensitive on Windows (a path built with `c:` while home is `C:\...`, #493), and only at a
// path boundary, so /home/u2 is not shortened against /home/u.
export function homeRel(p, home, platform = process.platform) {
  if (!p || !home) return p;
  if (home.length > 1) home = home.replace(/[\\/]+$/, '');
  const win = platform === 'win32';
  const head = p.slice(0, home.length);
  const rest = p.slice(home.length);
  return (win ? head.toLowerCase() === home.toLowerCase() : head === home) && (!rest || /^[\\/]/.test(rest)) ? `~${rest}` : p;
}

export function tilde(text, home, platform = process.platform) {
  if (!home || home === '/' || home === path.sep) return text;
  let out = text;
  const esc = (h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Windows: any letter case (#493). Only at the start of a path: /opt/x/home/me is not /home/me (#506);
  // a home after `//` (file:///opt/me/x) still counts, so a file URL cannot leak it.
  // The home may end the text or be followed by a space, quote or sentence period, not by a name character (#717).
  // Also after a Windows long-path prefix `\\?\` or `//?/` (#541), which the boundary rule would otherwise block.
  const pos = String.raw`(?:(?<=//)|(?<=//\?/)|(?<=\\\\\?\\)|(?<![\\/\w.-]))`;
  for (const h of new Set([home, home.replace(/\\/g, '/')])) out = out.replace(new RegExp(`${pos}${esc(h)}${String.raw`(?=[\\/\s'"\x60),;:!?\]}>]|$|\.(?:\s|$))`}`, platform === 'win32' ? 'giu' : 'gu'), '~');
  return out;
}

// `brief`: unchanged files are counted on one line instead of listed (#491).
export function describe(planned, home, brief = false, platform = process.platform) {
  const rel = (p) => homeRel(p, home, platform);
  const same = brief ? planned.filter((p) => p.status === 'unchanged').length : 0;
  return [...planned
    .filter((p) => !(brief && p.status === 'unchanged'))
    .map((p) => `  ${p.status.padEnd(9)} ${rel(p.path)}${p.note ? `  (${p.note})` : ''}`)
    , ...(same ? [`  ${same} unchanged`] : [])]
    .join('\n');
}

function saveBackup(file, text, backupDir, home) {
  const rel = home && (file === home || file.startsWith(home + path.sep)) ? path.relative(home, file) : file.replace(/^[A-Za-z]:/, '').replace(/^[\\/]+/, '');
  const backup = path.join(backupDir, rel);
  privateDir(path.dirname(backup), path.dirname(backupDir));
  writePrivate(backup, text);
  return backup;
}

// Write planned changes. Returns state entries for uninstall; a caller that passes `entries` keeps what was written if a later write throws.
export function apply(planned, backupDir, home, roots = [home], entries = []) {
  for (const p of planned) {
    if (p.status === 'skip' || p.status === 'unchanged') continue;
    const blocked = unsafe(p.path, roots);
    if (blocked) throw new Error(`refusing to write ${p.path}: ${blocked}`);
    const backup = p.before !== null && !p.noBackup ? saveBackup(p.path, p.before, backupDir, home) : null;
    // The folders this write creates, deepest first: undo removes them again once they are empty (#223).
    const dirs = [];
    for (let d = path.dirname(p.path); !fs.existsSync(d); d = path.dirname(d)) dirs.push(d);
    fs.mkdirSync(path.dirname(p.path), { recursive: true });
    // A rerun that inherits (plan) keeps the earlier entry's created flag, backup and folders (#12).
    const kept = p.inherit;
    const made = kept ? { created: !!kept.created, backup: kept.backup ?? null, dirs: kept.dirs ?? dirs } : { created: p.before === null, backup, dirs };
    entries.push({ path: p.path, kind: p.kind, ...made, hash: sha(p.after), applied: p.applied, noRestore: kept?.noRestore || p.applied?.some((e) => e.upgraded), keepEmpty: p.keepEmpty, ...(p.userHash && { userHash: p.userHash, ignore: p.ignore }), ...(p.id && { id: p.id }), ...(p.tool && { tool: p.tool }), ...(p.customMcp && { customMcp: p.customMcp }), ...(made.dirs.length && { dirs: made.dirs }) });
    // applied comes from plan() before keepEmpty is known: carry it onto every edit so revertJsonEdits keeps the container.
    for (const e of entries.at(-1).applied ?? []) if (p.keepEmpty && e.keepEmpty !== p.keepEmpty) e.keepEmpty = p.keepEmpty;
    fs.writeFileSync(p.path, p.after, p.kind === 'file' ? { mode: 0o600 } : undefined);
  }
  return entries;
}

// Only empty folders: a file the user added since keeps its folder.
function removeEmptyDirs(dirs = []) {
  for (const d of dirs) try { fs.rmdirSync(d); } catch { return; }
}

// Why a retired file must stay on disk, or null. Only a regular file with our mark and the text we wrote goes (#622).
export function retireKeep(file, entries) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { return null; }
  if (stat.isSymbolicLink()) return unsafe(file);
  if (!stat.isFile()) return 'not a regular file';
  let now;
  try { now = fs.readFileSync(file, 'utf8'); } catch (e) { return `cannot be read: ${e.code}`; }
  if (!hasMark(now)) return 'not managed by lean-agents';
  return entries.some((e) => e.path === file && e.hash === sha(now)) ? null : 'you edited it';
}

// Files an earlier release wrote and this one no longer plans (#593). Removes each recorded owned file (by basename) unless
// retireKeep says it stays, drops its record either way, and takes back our `statusLine` edit of a sibling settings.json while the
// value is still ours. `keyPaths` (settings keys of a retired tool) are taken back the same way, only while the value is still
// the one we wrote; a value the user changed is theirs and its record goes. A symlinked JSON file is never written: its record
// stays. Returns the records to keep, the paths removed, the JSON files changed and the paths left alone with the reason.
export function retireOwned(entries, names, keyPaths = []) {
  const gone = entries.filter((e) => e.kind === 'file' && names.includes(path.basename(e.path)));
  if (!gone.length && !keyPaths.length) return { files: entries, removed: [], touched: [], kept: [] };
  const removed = [];
  const kept = new Map(); // path -> why
  for (const file of new Set(gone.map((e) => e.path))) {
    const why = retireKeep(file, gone);
    if (why) kept.set(file, why);
    else if (fs.existsSync(file)) { fs.rmSync(file); removed.push(file); removeEmptyDirs(gone.find((e) => e.path === file && e.dirs)?.dirs); }
  }
  const dirs = new Set(gone.map((e) => path.dirname(e.path)));
  const touched = [];
  const before = new Map(); // path -> text before this call wrote it: sibling entries still match that text
  const keyed = (a) => keyPaths.some((k) => samePath(k, a.path));
  const files = entries.filter((e) => !gone.includes(e)).map((e) => {
    const claimed = (a) => (dirs.has(path.dirname(e.path)) && a.path.join('.') === 'statusLine') || keyed(a);
    if (e.kind !== 'json' || !e.applied?.some(claimed)) return e;
    const blocked = unsafe(e.path);
    if (blocked) { kept.set(e.path, blocked); return e; }
    const now = read(e.path);
    const mine = e.applied.filter((a) => claimed(a) && (now === null || isDeepStrictEqual(getAt(now, a.path), a.value)));
    const rest = e.applied.filter((a) => !claimed(a));
    if (now === null) return { ...e, applied: rest };
    if (!before.has(e.path)) before.set(e.path, now);
    const text = revertJsonEdits(now, mine);
    if (text !== now) { fs.writeFileSync(e.path, text); touched.push(e.path); }
    return { ...e, applied: rest };
  });
  // Every entry for a rewritten file that matched its text before this call now matches the new text, not only the one above.
  const moved = files.map((e) => (touched.includes(e.path) && e.hash === sha(before.get(e.path)) ? { ...e, hash: sha(read(e.path)) } : e));
  return { files: moved, removed, touched, kept: [...kept].map(([path, why]) => ({ path, why })) };
}

// Target slot of a JSON edit within one file, so a superseded chain (install at v1, --update at v2) is judged as one unit.
export function editSlotKey(e) {
  const p = JSON.stringify(e.path ?? []);
  if (e.mode === 'arrayAdd') {
    if (e.legacy && typeof e.value === 'string') return `arrayAddPkg:${p}:${pkgName(e.value)}`;
    return `arrayAdd:${p}:${JSON.stringify(e.value)}`;
  }
  if (e.mode === 'arrayRemove') return `arrayRemove:${p}:${JSON.stringify(e.value)}`;
  return `key:${p}`;
}

// A record that only repeats what an earlier record of the same file already says (an unchanged file rewritten by --update, or a
// header copied from it) has no say on its own: the user reads the file as one value, so the records with edits judge it (#846).
// The newest copy stays: an oscillating chain (v2, v3, v2) is judged by its last record, not its first.
const sameRecord = (a, b) => a.created === b.created && (a.backup ?? null) === (b.backup ?? null) && JSON.stringify(a.applied ?? []) === JSON.stringify(b.applied ?? []);
export function dedupeRecords(chain) {
  return chain.filter((e, i) => !chain.some((o, j) => j > i && sameRecord(o, e)));
}

// Classify every edit in a file's state chain for `--remove-tools`: only the latest entry in a superseded slot decides
// whether the user changed the slot. Shared by the plan (lean.mjs) and revertToolEdits so both make the exact same call.
export function classifyToolEdits(rawChain, now, tools, { toolOf = (a) => a.tool, changed = null } = {}) {
  const chain = dedupeRecords(rawChain);
  const ownerOf = (a) => {
    const t = toolOf(a);
    return t != null && tools.includes(t) ? t : null;
  };
  const slots = new Map();
  for (const entry of chain) {
    for (const edit of entry.applied ?? []) {
      const key = editSlotKey(edit);
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push({ edit, owner: ownerOf(edit) });
    }
  }
  const revert = new Set();
  const kept = new Set();
  const dropOnly = new Set();
  const keptTools = new Set();
  const revertTools = new Set();
  for (const list of slots.values()) {
    const ours = list.filter((x) => x.owner !== null);
    if (!ours.length) continue;
    const last = list.at(-1);
    if (last.owner === null) {
      // A later edit outside these tools superseded our earlier writes: never revert the key on disk.
      for (const x of ours) dropOnly.add(x.edit);
      continue;
    }
    const isChanged = now !== null && (changed ? changed(last.edit) : editChanged(now, last.edit));
    if (isChanged) {
      for (const x of ours) kept.add(x.edit);
      keptTools.add(last.owner);
    } else {
      for (const x of ours) revert.add(x.edit);
      revertTools.add(last.owner);
    }
  }
  return { revert, kept, dropOnly, keptTools, revertTools };
}

// --remove-tools: take these tools' edits out of a JSON file several state entries share (opencode.jsonc plugins). Each later
// entry's backup is the file as the entry before it left it, so the edits come out of those backups too and every hash moves with
// its stage: doctor stays quiet and --uninstall still restores the user's original byte for byte. `toolOf` is the --remove-tools
// resolver (lib/remove-edits.mjs), and `changed` (defaulting to editChanged on the latest write of each slot) says when the user
// replaced an edit's value (that slot's chain stays). Returns updated entries, kept summary, and whether the file changed on disk.
export function revertToolEdits(entries, file, tools, { toolOf = (a) => a.tool, changed = null, roots = [], backupDir = null, home = null } = {}) {
  const isOurs = (a) => { const t = toolOf(a); return t != null && tools.includes(t); };
  const chain = entries.filter((e) => e.path === file);
  const now = read(file);
  if (now === null || !chain.length) {
    return { entries: entries.map((e) => (e.path === file ? { ...e, applied: (e.applied ?? []).filter((a) => !isOurs(a)) } : e)), kept: [], edited: false };
  }
  const { revert, kept: keptSet, dropOnly } = classifyToolEdits(chain, now, tools, { toolOf, changed });
  const isKept = (a) => keptSet.has(a);
  const blocked = unsafe(file, roots);
  if (blocked) throw new Error(`refusing to write ${file}: ${blocked}`);
  if (!revert.size && !dropOnly.size) {
    return {
      entries,
      kept: chain.filter((e) => (e.applied ?? []).some(isKept)).map((e) => ({ path: file, tools: [...new Set((e.applied ?? []).filter(isKept).map((a) => toolOf(a)))] })),
      edited: false,
    };
  }
  // The file as chain[i] left it: the next readable backup, minus the edits written after i. A backup-less entry (a file we created) is
  // rebuilt from the file itself the same way.
  const stageAfter = (i) => {
    let k = i + 1;
    while (k < chain.length && !(chain[k].backup && fs.existsSync(chain[k].backup))) k++;
    let text = k < chain.length ? read(chain[k].backup) : now;
    for (let j = k - 1; j > i; j--) text = revertJsonEdits(text, (chain[j].applied ?? []).filter((a) => !isKept(a)));
    return text;
  };
  // A key the user already deleted must not have an older `previous` value resurrected on revert.
  const prepare = (text, edits) => edits.map((a) => (!['arrayAdd', 'arrayRemove', 'remove'].includes(a.mode) && getAt(text, a.path) === undefined ? { ...a, previous: undefined } : a));
  // Entry i's stage holds only the edits of entries 0..i: reverting later ones on it would touch keys the user may have since changed.
  const stages = chain.map((_, i) => stageAfter(i));
  const kept = new Map();
  for (const e of chain) kept.set(e, (e.applied ?? []).filter(isKept));
  const texts = chain.map((_, i) => revertJsonEdits(stages[i], prepare(stages[i], chain.slice(0, i + 1).flatMap((x) => (x.applied ?? []).filter((a) => revert.has(a))))));
  const updated = new Map();
  chain.forEach((e, i) => {
    const next = { ...e, applied: (e.applied ?? []).filter((a) => (!revert.has(a) && !dropOnly.has(a)) || keptSet.has(a)) };
    if (sha(stages[i]) === e.hash) next.hash = sha(texts[i]);
    const u = e.userHash && Array.isArray(e.ignore) && e.ignore.every((x) => Array.isArray(x?.path)) && userHash(stages[i], e.ignore) === e.userHash && userHash(texts[i], e.ignore);
    if (u) next.userHash = u;
    updated.set(e, next);
    const later = chain[i + 1];
    if (later?.backup && fs.existsSync(later.backup) && texts[i] !== stages[i]) writePrivate(later.backup, texts[i]);
  });
  const final = texts.at(-1);
  const edited = final !== now;
  if (edited) {
    if (backupDir) saveBackup(file, now, backupDir, home);
    fs.writeFileSync(file, final);
  }
  return {
    entries: entries.map((e) => updated.get(e) ?? e),
    kept: chain.filter((e) => kept.get(e)?.length).map((e) => ({ path: file, tools: [...new Set(kept.get(e).map((a) => toolOf(a)))] })),
    edited,
  };
}

// Undo state entries. If the user edited a file after install, remove only our parts.
// The nearest earlier entry for the same path that says what lean did (created or backup), or -1.
const sourceIndex = (entries, i) => {
  for (let j = i - 1; j >= 0; j--) if (entries[j].path === entries[i].path && (entries[j].created || entries[j].backup)) return j;
  return -1;
};

// Restoring an intermediate JSON backup only unwinds cleanly when every earlier record in the file's chain will also match
// and restore or remove; otherwise a newer record's backup would resurrect a superseded value an earlier record now skips.
const canRestoreJson = (chain, pos) => {
  for (let k = pos; k >= 0; k--) {
    const r = chain[k];
    if (r.created) return true;
    if (!r.backup || r.noRestore || !fs.existsSync(r.backup)) return false;
    if (k === 0) return true;
    const bk = read(r.backup);
    if (bk === null || sha(bk) !== chain[k - 1].hash) return false;
  }
  return false;
};

export function undo(entries, roots = []) {
  const report = [];
  const newest = new Map(entries.map((e, i) => [e.path, i]));
  const consumed = new Set();
  const keptEntries = []; // JSON entries whose user-changed edits stay recorded (#846)
  // #846: a slot (one key of one file) is judged once, by the newest record that wrote it. Exact repeat records are skipped
  // (matching dedupeRecords/keptEdits) and an older record of the same slot never reverts, deletes or keeps it.
  const slotKey = (p, a) => `${p}\0${editSlotKey(a)}`;
  const newestSlot = new Map();
  const jsonChain = new Map();
  entries.forEach((x, j) => {
    if (x.kind !== 'json') return;
    const chain = jsonChain.get(x.path) ?? [];
    chain.push(x);
    jsonChain.set(x.path, chain);
  });
  // Principle (#846): per slot only the newest record decides, and only the OLDEST record's backup describes the pre-lean state;
  // intermediate records never restore anything. An older exact repeat of a later record is skipped, so the newest copy judges.
  const oldest = new Map();
  for (const [file, chain] of jsonChain) {
    const kept = dedupeRecords(chain);
    jsonChain.set(file, kept);
    oldest.set(file, chain[0]);
    for (const x of chain) if (!kept.includes(x)) consumed.add(entries.indexOf(x));
  }
  entries.forEach((x, j) => {
    if (consumed.has(j) || x.kind !== 'json') return;
    (x.applied ?? []).forEach((a, k) => newestSlot.set(slotKey(x.path, a), `${j}:${k}`));
  });
  const jsonKept = new Map(); // path -> keptEdits evaluated once against disk before any record mutates the file
  // One report line per JSON file: kept wins over reverted, removed wins over reverted, never duplicated across records.
  const reportJson = (what, file) => {
    const at = report.findIndex(([, p]) => p === file);
    if (at < 0) { report.push([what, file]); return; }
    if (what === 'removed' || what === 'left (changed after lean wrote it)') report[at] = [what, file];
  };
  for (let i = entries.length - 1; i >= 0; i--) {
    if (consumed.has(i)) continue;
    let e = entries[i];
    // #728: an Orca skill row is a folder or a link Orca wrote, kept only while its digest matches (lean.mjs drops the others).
    if (e.kind === 'orca-skill') {
      // --force moved the copy that was there before into Orca's backup folder: say where, once.
      const backups = e.action === 'replace' && e.home ? path.join(e.home, '.agents', '.orca-skill-backups') : null;
      const original = () => { if (backups && fs.existsSync(backups) && !report.some(([, p]) => p === backups)) report.push(['your original is in', backups]); };
      const blocked = unsafeSkill(e.path, roots);
      const now = digestPath(e.path);
      if (blocked) report.push([blocked === 'a root folder' ? 'left (root folder)' : 'left (outside home)', e.path]);
      else if (now === null) { removeEmptyDirs(e.dirs); original(); continue; } // gone already: nothing to take back
      else if (now !== e.hash) report.push(['left (you edited it)', e.path]);
      else { fs.rmSync(e.path, { recursive: true, force: true }); report.push(['removed', e.path]); removeEmptyDirs(e.dirs); }
      original();
      continue;
    }
    const blocked = unsafe(e.path, roots);
    if (blocked) { report.push(['left (symlink)', e.path]); continue; }
    const now = read(e.path);
    if (now === null) { removeEmptyDirs(e.dirs); continue; }
    // #12: a rerun wrote an unedited lean file as a bare entry (no created, no backup), as 2.1.0 did. Judge the file by the
    // nearest earlier entry that says what lean did, and consume the entries in between, so it is one action and one line.
    const src = newest.get(e.path) === i && e.kind === 'file' && !e.created && !e.backup && sha(now) === e.hash && hasMark(now) ? sourceIndex(entries, i) : -1;
    if (src >= 0) {
      for (let j = src; j < i; j++) if (entries[j].path === e.path) consumed.add(j);
      e = { ...e, created: entries[src].created, backup: entries[src].backup, ...(entries[src].dirs && { dirs: entries[src].dirs }) };
    }
    const untouched = sha(now) === e.hash;
    // #846: an edit the user replaced after lean wrote it is theirs and stays as it is (#840's rule), so the file is not restored
    // whole. A file lean created is never deleted out from under one, and every slot is judged once against its newest record.
    let fileKept = [];
    let allowRestore = true;
    if (e.kind === 'json') {
      const chain = jsonChain.get(e.path) ?? [e];
      if (!jsonKept.has(e.path)) jsonKept.set(e.path, removeEdits.keptEdits(chain, now));
      fileKept = jsonKept.get(e.path);
      if (e.applied?.length) e = { ...e, applied: e.applied.filter((a, k) => newestSlot.get(slotKey(e.path, a)) === `${i}:${k}`) };
      if (fileKept.length && !e.applied?.length) continue;
      allowRestore = canRestoreJson(chain, chain.indexOf(entries[i]));
    }
    const pushReport = (what) => (e.kind === 'json' ? reportJson(what, e.path) : report.push([what, e.path]));
    if (untouched && e.created && !fileKept.length) {
      fs.rmSync(e.path);
      pushReport('removed');
      removeEmptyDirs(e.dirs);
    } else if (untouched && e.backup && !e.noRestore && !fileKept.length && allowRestore && fs.existsSync(e.backup)) {
      fs.writeFileSync(e.path, fs.readFileSync(e.backup, 'utf8'));
      pushReport('restored');
    } else if (e.kind === 'json') {
      // Every edit owned by this record comes out; the changed ones stay where they are, and their newest record stays
      // in state.json so a later --uninstall takes them once lean's value is back.
      let text = revertJsonEdits(now, e.applied ?? []);
      const changedHere = fileKept.filter((a) => (e.applied ?? []).some((x) => editSlotKey(x) === editSlotKey(a)));
      if (changedHere.length) {
        const first = oldest.get(e.path);
        keptEntries.push({ ...e, applied: changedHere, created: first.created, backup: first.backup, ...(first.noRestore && { noRestore: true }) });
      }
      // A tool that rejects a file without its container key (Copilot: "mcpServers: Required") keeps it empty.
      for (const key of e.keepEmpty ?? []) if (getAt(text, key) === undefined) text = applyEdits(text, modify(text, key, {}, FORMAT));
      const left = parse(text, [], { allowTrailingComma: true });
      if (e.created && !e.keepEmpty?.length && !fileKept.length && left && typeof left === 'object' && !Object.keys(left).length) {
        fs.rmSync(e.path);
        reportJson('removed', e.path);
        removeEmptyDirs(e.dirs);
        continue;
      }
      fs.writeFileSync(e.path, text);
      reportJson(changedHere.length ? 'left (changed after lean wrote it)' : 'reverted our keys', e.path);
    } else if (e.kind === 'block') {
      fs.writeFileSync(e.path, removeBlock(now, e.id));
      report.push(['removed our block', e.path]);
    } else if (untouched && e.backup && !e.noRestore) {
      report.push(['left (backup missing)', e.path]);
    } else {
      report.push(['left (you edited it)', e.path]);
    }
  }
  // Records were judged newest first; the state keeps them in install order, so a later run's `.at(-1)` is still the newest.
  if (keptEntries.length) Object.assign(report, { keptEntries: keptEntries.reverse() });
  return report;
}

// #14: an undo saved by an install from a package folder that is gone (npx cache) names that folder. Each path or file: URL to a
// missing `scripts/X.mjs` (or `scripts/lib/X.mjs`) becomes this package's file of that name, if it exists here; a missing node
// binary becomes the running one. Everything else is left as it is.
const SCRIPTS_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const isAbs = (p) => /^([A-Za-z]:[\\/]|[\\/])/.test(p);
const SCRIPT_RE = /[\\/]scripts[\\/](?:(lib)[\\/])?([^\\/]+\.mjs)$/;
const FILE_URL_RE = /file:\/\/[^\s"'`,)]+/g;
export function remapUndo(argv, { scriptsDir = SCRIPTS_DIR, execPath = process.execPath, exists = fs.existsSync } = {}) {
  const here = (p) => {
    const m = SCRIPT_RE.exec(p);
    if (!m || exists(p)) return null;
    const target = path.join(scriptsDir, m[1] ? 'lib' : '', m[2]);
    return exists(target) ? target : null;
  };
  return argv.map((a, i) => {
    if (i === 0 && isAbs(a) && !exists(a) && /^node(\.exe)?$/i.test(a.split(/[\\/]/).pop())) return execPath;
    if (isAbs(a)) return here(a) ?? a;
    return a.includes('file://') ? a.replace(FILE_URL_RE, (url) => {
      let file;
      try { file = fileURLToPath(url); } catch { return url; }
      const target = here(file);
      return target ? pathToFileURL(target).href : url;
    }) : a;
  });
}

// A command the install skipped (already there) keeps its old record; take the undo this package planned for it (#14).
export function refreshUndo(previous, planned) {
  const now = new Map(planned.filter((c) => c.undo?.length).map((c) => [c.desc, c.undo]));
  return previous.map((c) => (now.has(c.desc) ? { ...c, undo: now.get(c.desc) } : c));
}
