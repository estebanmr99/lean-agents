// Fails on text that still talks about removed features (see docs/SPEC.md, issue #796).
//   node scripts/check-stale.mjs
// A hit is allowed in CHANGELOG.md, under tests/, on a line that says the thing was removed (or legacy, unsupported,
// out of scope, cleanup, migration), for a whole file listed in ALLOW with a reason, or for this file: it has to name
// the markers it looks for.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Spelled in parts (and GSD written out): this file must not hit on its own marker list.
const P = (...parts) => parts.join('');
export const MARKERS = [P('Planned', ' (session'), P('OpenCode', ' 1.x'), P('OpenCode', ' (1.x'), P('Copilot', ' CLI'), P('opencode', '-v1'), P('models', '-refresh'), 'AutoSkills', P('G', 'SD')];
// Matched as whole words, so a path, an author name or a hyphenated word never hits.
const escape = (m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const finds = (marker, text) => new RegExp(`(^|[^\\w-])${escape(marker)}([^\\w-]|$)`, 'i').test(text);

export const EXTS = ['.md', '.mjs', '.js', '.sh', '.ps1', '.yml', '.json'];

export const ALLOW_WORDS = ['removed', 'legacy', 'not supported', 'unsupported', 'out of scope', 'cleanup', 'migrat(e|ed|ing|ion)'];
// Files whose lines are true today about something else (a git log, a historical record) but cannot say so in one line.
// Keep this short: a per-file reason, not a per-marker one.
export const ALLOW = {
  'docs/ROADMAP.md': 'release history: rows record older releases, not current support',
  'docs/compatibility.md': 'temporary: compatibility.md leftovers, 2.7.0',
  'README.md': 'the "Out of Scope" section, true today',
  'README.es.md': 'the "Out of Scope" section, true today',
  'scripts/lib/leftovers.mjs': 'leftover: 2.7.0, the pruned GSD Core files on disk',
  'scripts/lib/doctor.mjs': 'leftover: 2.7.0, prints the leftover GSD Core rows',
  // Kept at the base branch until the stale cleanup lands; each line is a real 2.7.0 leftover.
  'install.ps1': 'leftover: 2.7.0, the Node 24 line still names GSD',
  'profiles/anthropic-api.json': 'leftover: 2.7.0, still lists the opencode-v1 agent',
  'profiles/openai-api.json': 'leftover: 2.7.0, still lists the opencode-v1 agent',
  'profiles/opencode-go.json': 'leftover: 2.7.0, still lists the opencode-v1 agent',
  'profiles/vertex-gemini.json': 'leftover: 2.7.0, still lists the opencode-v1 agent',
  'profiles/github-copilot.json': 'leftover: 2.7.0, still lists the opencode-v1 agent and the Copilot CLI',
};

// This script's own markers are the list, not stale text.
const SELF = 'scripts/check-stale.mjs';
const skipFile = (file) => file === 'CHANGELOG.md' || file.startsWith('tests/');

// Pure: lines is an array of {text} or plain strings, file is the repo-relative path.
export function judge(file, lines) {
  if (skipFile(file) || ALLOW[file] || file === SELF) return [];
  const hits = [];
  lines.forEach((line, i) => {
    const text = typeof line === 'string' ? line : line.text;
    const marker = MARKERS.find((m) => finds(m, text));
    if (!marker) return;
    const lower = text.toLowerCase();
    if (ALLOW_WORDS.some((w) => new RegExp(w).test(lower))) return;
    hits.push({ file, line: i + 1, marker });
  });
  return hits;
}

export function scan(files, read = (file) => fs.readFileSync(file, 'utf8')) {
  return files.flatMap((file) => judge(file, read(file).split(/\r?\n/)));
}

export function trackedFiles(root = process.cwd()) {
  const r = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error(`git ls-files failed: ${r.error?.message || r.stderr}`);
  // A tracked file deleted but not staged (changelog.mjs removes changes/*.md) is in ls-files, not on disk.
  return r.stdout.split('\n').filter((f) => EXTS.includes(path.extname(f)) && fs.existsSync(path.join(root, f)));
}

export function check(root = process.cwd(), gitRoot = root, read = (p) => fs.readFileSync(path.join(root, p), 'utf8'), list = (dir) => trackedFiles(dir)) {
  return scan(list(gitRoot), read);
}

// Process exit code: 0 clean, 1 stale lines, 2 git or a tracked file could not be read (a pass would be untrue).
export function main(root = process.cwd()) {
  let hits;
  try {
    hits = check(root);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  for (const h of hits) console.log(`${h.file}:${h.line}: ${h.marker}`);
  if (hits.length) {
    console.error(`\n${hits.length} stale line(s): rewrite them, or add a file to ALLOW in scripts/check-stale.mjs with a reason`);
    return 1;
  }
  console.log('no stale markers');
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}
