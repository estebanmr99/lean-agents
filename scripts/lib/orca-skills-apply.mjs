// #728: reads `orca skills install --json` and records the copies Orca wrote or linked, so --uninstall takes them back.
// Orca ships no uninstall, and it counts a copy as its own only by content: record our own digest and remove only what still matches.
//   node orca-skills-apply.mjs -- <plan JSON>   the install and the undo: the plan itself, `--` and its JSON as the last two argv
//   node orca-skills-apply.mjs <step log>       the install only: the plan is the largest JSON line of that log (the marker is missing)
//   node orca-skills-apply.mjs --undo           removes each recorded entry that still matches (lstat: a symlink, junction or folder)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

// `write` and `link` are the install's own; `replace` is its opt-in --force. `keep` is already Orca's and `leave` is someone
// else's: neither is Orca's to take back on an uninstall.
const ORCA_WRITES = new Set(['write', 'link', 'replace']);

// The plan in `{ plan: { skills: [...] } }` (Orca CLI 1.4.280, 2026-12-08), or null when `v` is not one.
const asPlan = (v) => (v?.plan && Array.isArray(v.plan.skills) ? v.plan : (Array.isArray(v?.skills) ? v : null));

// The plan in `text` as one JSON object, or the longest JSON line of it (the engine pipes the child's output to the log).
export function orcaPlanFrom(text, { largest = false } = {}) {
  try { const one = asPlan(JSON.parse(String(text))); if (one) return one; } catch { /* not one object: scan its lines */ }
  let best = null;
  for (const line of String(text).split(/\r?\n/)) {
    let p = null;
    try { p = asPlan(JSON.parse(line)); } catch { /* not a JSON line */ }
    // The plan is one line; anything shorter that also parses as one is a fragment of it.
    if (p && (!best || (largest ? line.length > best.line : line.length < best.line))) best = { plan: p, line };
  }
  return best?.plan ?? null;
}

// A folder is hashed by its content: mtime/size cannot tell Orca's copy from one the user edited.
const digest = (p) => {
  const stat = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!stat) return null;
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
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  // `--undo` may come with the plan after it (`--undo -- <JSON>`): everything from the marker on is the plan.
  const [from] = argv;
  // The engine runs the undo without its env: fall back to where it keeps state.json.
  const st = process.env.LEAN_AGENTS_STATE ?? path.join(process.env.HOME ?? process.env.USERPROFILE ?? '', '.config', 'lean-agents', 'state.json');
  // The engine may save state.json again after this runs, and Orca upgrades run it twice: always read it fresh.
  const fresh = () => (fs.existsSync(st) ? JSON.parse(fs.readFileSync(st, 'utf8')) : {});
  if (from === '--undo') {
    // Only the engine's own state has an Orca record to take back: elsewhere, nothing to do.
    if (!fs.existsSync(st)) process.exit(0);
    const state = fresh();
    const mine = (state.files ?? []).filter((f) => f.tool === 'orca' && f.kind === 'orca-skill');
    fs.writeFileSync(st, `${JSON.stringify({ ...state, files: (state.files ?? []).filter((f) => !mine.includes(f)) }, null, 2)}\n`);
    let bad = 0;
    const gone = [];
    for (const f of [...mine].reverse()) {
      let now;
      try { now = digest(f.path); } catch (e) { bad++; console.error(`  ! cannot read ${f.path}: ${e.code ?? e.message}`); continue; }
      if (now === null) continue;
      // A copy changed since (by the user or another tool) is no longer what Orca wrote: leave it.
      if (now !== f.hash) { console.log(`  left ${f.path} (changed since install)`); continue; }
      try { fs.rmSync(f.path, { recursive: true, force: true }); gone.push(f.path); } catch (e) { bad++; console.error(`  ! cannot remove ${f.path}: ${e.code ?? e.message}`); }
    }
    for (const p of gone) console.log(`  removed ${p}`);
    process.exit(bad ? 1 : 0);
  }
  // The whole command line too: a shell that quotes each word (`'--' '{...}'`) puts the marker inside one argv.
  const at = argv.indexOf('--') >= 0 ? argv.indexOf('--') : String(argv.join(' ')).indexOf('--');
  const plan = at >= 0 ? orcaPlanFrom(String(argv.join(' ')).slice(at + 2)) : from === '-' ? orcaPlanFrom(fs.readFileSync(0, 'utf8')) : orcaPlanFrom(fs.readFileSync(from, 'utf8'), { largest: true });
  if (!plan) {
    // The plan is mandatory: without it, --uninstall could not tell Orca's copies from the user's.
    console.error(`no \`orca skills install --json\` plan in ${at >= 0 ? 'the command line' : from ?? ''}: nothing recorded`);
    process.exit(1);
  }
  const home = process.env.HOME ?? process.env.USERPROFILE ?? '';
  const added = [];
  for (const s of plan.skills) {
    for (const op of s.ops ?? []) {
      if (!ORCA_WRITES.has(op.kind) || typeof op.path !== 'string' || !op.path) continue;
      const hash = digest(op.path);
      if (hash !== null) added.push({ path: op.path, home, kind: 'orca-skill', tool: 'orca', skill: s.name, action: op.kind, hash });
    }
  }
  const latest = fresh();
  latest.files = [...(latest.files ?? []), ...added];
  fs.mkdirSync(path.dirname(st), { recursive: true, mode: 0o700 });
  fs.writeFileSync(st, `${JSON.stringify(latest, null, 2)}\n`);
}
