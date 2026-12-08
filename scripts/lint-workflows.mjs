// Fails on a download piped straight into a shell in a workflow or composite action (#75):
// `curl ... | bash`, `wget ... | sh`, `irm ... | iex`. Download to a file, check its SHA256, then run it (scripts/ci-download.sh).
// Also fails on a download written to a file and then run in the same step (#748 item 3a), and on actions/setup-node
// without `package-manager-cache: false`, which v5+ caches by default (zizmor cache-poisoning, #748 item 1).
// Exports findPipes (line rules), findSameBlockRuns (a file downloaded and run in one step) and findMissingPackageManagerCache.
//   node scripts/lint-workflows.mjs [files...]    (default: .github/workflows and .github/actions)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PIPE = /\b(curl|wget|irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\b[^\n]*\|\s*(sudo\s+)?(bash|sh|zsh|iex|Invoke-Expression)\b/i;
// `curl -o x`, `wget -o x` / `wget -O x` (the usual `-qO`), `irm ... -OutFile x`, `Invoke-WebRequest ... -OutFile x`; the file is the next token.
const WRITES = /(?:\b(?:curl|wget)\b[^\n]*?\s(?:-o|--output|-\w*O)\s*|(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\b[^\n]*?\s-OutFile\s+)(["']?)([^\s"'|&;]+)\1/gi;
// `<basename>` of a file the line runs, or null (#748 item 3a). Two shapes count:
// the argument of an interpreter (`bash x`, `sh x`, `pwsh -File x`, `iex x`) and a bare first command (`& ./x.ps1`, `./x.ps1`).
// A URL is a download target, and `curl -o x` / `-OutFile x` is where a download goes, never a file the line runs.
const EXEC_ARG = /(?:^|[\s;&|(])(?:bash|sh|zsh|pwsh|powershell|iex|Invoke-Expression)\s+(?:-File\s+|--file\s+)?["']?([^\s"';&|)]+)["']?/gi;
const EXEC_BARE = /(?:^|[\s;&|(&])["']?([^\s"';&|)]+)["']?(?=\s|$)/;
const urlish = (t) => /^["']?\w{2,}:\/\//.test(t);
const fileLike = (t) => /[\\/]|\.(?:ps1|sh)$/.test(t);
export function runsPath(line) {
  for (const m of line.matchAll(EXEC_ARG)) if (fileLike(m[1]) && !urlish(m[1])) return path.posix.basename(m[1].replace(/\\/g, '/'));
  const bare = line.match(EXEC_BARE);
  if (bare && fileLike(bare[1]) && !urlish(bare[1])) return path.posix.basename(bare[1].replace(/\\/g, '/'));
  return null;
}

export function findPipes(text) {
  return text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !l.trim().startsWith('#') && PIPE.test(l)).map(([n, l]) => `${n}: ${l.trim()}`);
}

// A `run:` block that downloads to a file, then runs that file in the same block (#748 item 3a).
// Reports the line of the run, not of the download.
export function findSameBlockRuns(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const opened = lines[i].match(/^(\s*)-?\s*run:\s*(\|)?(.*)$/);
    if (!opened) continue;
    const ind = opened[1].length + 2;
    const body = [];
    let j = i + 1;
    if (opened[2]) {
      for (; j < lines.length && (lines[j].trim() === '' || lines[j].match(/^\s*/)[0].length > ind); j++) body.push(lines[j]);
    } else if (opened[3].trim()) body.push(opened[3].trimStart());
    // WRITES runs over the whole body, so a single-line `run: a; b` is checked too.
    const written = new Set();
    for (const m of body.join('\n').matchAll(WRITES)) written.add(path.posix.basename(m[2].replace(/\\/g, '/')));
    if (!written.size) continue;
    // Single-line `run:` keeps the `run:` prefix; a `|` block does not.
    const prefix = opened[2] ? '' : 'run:';
    for (let k = 0; k < body.length; k++) {
      const ran = runsPath(body[k]);
      if (ran && written.has(ran)) { out.push(`${opened[2] ? i + 2 + k : i + 1}: ${prefix}${body[k].trim()} runs ${ran}, downloaded in the same run block`); break; }
    }
  }
  return out;
}

// actions/setup-node v5+ caches the package manager by default unless `package-manager-cache: false` (#748 item 1).
export function findMissingPackageManagerCache(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*-?\s*uses: actions\/setup-node@/.test(lines[i])) continue;
    const ind = lines[i].match(/^\s*/)[0].length;
    let ok = false;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() === '' || line.trim().startsWith('#')) continue;
      if (line.match(/^\s*/)[0].length <= ind && !/^\s*with:\s*$/.test(line)) break;
      if (/^\s*package-manager-cache:\s*false\s*(#.*)?$/.test(line)) { ok = true; break; }
    }
    if (!ok) out.push(`${i + 1}: ${lines[i].trim()}`);
  }
  return out;
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && /\.ya?ml$/.test(e.name)).map((e) => path.join(e.parentPath, e.name));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const files = process.argv.length > 2 ? process.argv.slice(2) : [...listFiles('.github/workflows'), ...listFiles('.github/actions')];
  let pipes = 0;
  let runs = 0;
  let caches = 0;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const hit of findPipes(text)) { console.log(`::error file=${f}::download piped into a shell, line ${hit}`); pipes++; }
    for (const hit of findSameBlockRuns(text)) { console.log(`::error file=${f}::download run in the same run block, line ${hit}`); runs++; }
    for (const hit of findMissingPackageManagerCache(text)) { console.log(`::error file=${f}::setup-node without package-manager-cache: false, line ${hit}`); caches++; }
  }
  console.log(pipes || runs || caches ? `${pipes} piped download(s), ${runs} download run in the same block, ${caches} setup-node without package-manager-cache: false` : 'no piped downloads');
  process.exit(pipes || runs || caches ? 1 : 0);
}
