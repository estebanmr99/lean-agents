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
// `curl -o x` / `wget -O x` (the usual `-qO`): the file is the next token, and the `-o` flag needs a space
// before it (`chmod +x x.sh` is not a write). `irm/iwr ... -OutFile x` is the PowerShell form.
const CURL_WRITE = /\b(?:curl|wget)\b(?:\s+[^|\s]+)*?\s(?:-o|--output|-\w*O)\s+/i;
const PS_WRITE = /\b(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\b(?:\s+[^|\s]+)*?\s-OutFile\s+/i;
const TARGET = /(["']?)([^\s"'|&;]+)\1/;
// A `&&`/`;` segment of a line: `basename` of the file it runs, or null. The argument of an
// interpreter (`bash x`, `sh x`, `pwsh -File x`, `iex x`) or the command itself (`& ./x.ps1`, `./x.ps1`).
// A URL is a download target; `curl -o x` and `-OutFile x` are where a download goes, never a file the line runs.
const EXEC_ARG = /(?:^|[\s;&|(])(?:bash|sh|zsh|pwsh|powershell|iex|Invoke-Expression)\s+(?:-File\s+|--file\s+)?["']?([^\s"';&|)]+)["']?/gi;
const urlish = (t) => /^["']?\w{2,}:\/\//.test(t);
const fileLike = (t) => /[\\/]|\.(?:ps1|sh)$/.test(t);
export function runsPath(line) {
  for (const m of line.matchAll(EXEC_ARG)) if (fileLike(m[1]) && !urlish(m[1])) return path.posix.basename(m[1].replace(/\\/g, '/'));
  for (const seg of line.split(/&&|\|\||;/)) {
    const bare = seg.trim().replace(/^&\s*/, '').split(/\s+/)[0].replace(/^["']|["']$/g, '');
    if (fileLike(bare) && !urlish(bare)) return path.posix.basename(bare.replace(/\\/g, '/'));
  }
  return null;
}

export function findPipes(text) {
  return text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !l.trim().startsWith('#') && PIPE.test(l)).map(([n, l]) => `${n}: ${l.trim()}`);
}

// A `run:` block that downloads to a file, then runs that file in the same block (#748 item 3a).
// A `|` block is every line up to the dedent; a single-line `run:` is one. Each is split on `&&` and `;`,
// so `curl -o x && ./x` and `chmod +x x && ./x` count. Reports the line of the run, not of the download.
export function findSameBlockRuns(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const opened = lines[i].match(/^(\s*)(- )?run:\s*(?:([|>])[-+]?\s*)?(.*)$/);
    if (!opened) continue;
    // The body is indented at least `run:`'s column + 2; a body line at exactly that column is still the block.
    const ind = opened[1].length + 2;
    const first = i + 1;
    const body = [];
    if (opened[3]) {
      for (let j = first; j < lines.length && (lines[j].trim() === '' || lines[j].match(/^\s*/)[0].length >= ind); j++) body.push(lines[j]);
    } else if (opened[4].trim()) body.push(opened[4].trimStart());
    // One file per download verdict; `curl ... && curl ...` is not the shape CI uses.
    const written = new Set();
    for (const line of body) {
      const flag = CURL_WRITE.exec(line) ?? PS_WRITE.exec(line);
      const target = flag && TARGET.exec(line.slice(flag.index + flag[0].length));
      if (target) written.add(path.posix.basename(target[2].replace(/\\/g, '/')));
    }
    if (!written.size) continue;
    // A `|` line can download and run (`curl -o x && ./x`); a `run:` line can just run what an earlier
    // line downloaded (`chmod +x x && ./x`). Both are the same run block; `;`, `&&` and `||` all run the next.
    for (let k = 0; k < body.length; k++) {
      const ran = body[k].split(/&&|\|\||;/).map((s) => runsPath(s)).find(Boolean);
      if (!ran || !written.has(ran)) continue;
      // Single-line `run:` keeps the `run:` prefix; a `|`/`>` block does not.
      out.push(`${first + k}: ${opened[3] ? '' : 'run:'}${body[k].trim()} runs ${ran}, downloaded in the same run block`);
      break;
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
    // Model the step: sibling keys (`id:`, `if:`) continue it; the next `- ` item or a smaller indent ends it.
    let ok = false;
    let inWith = false;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() === '' || line.trim().startsWith('#')) continue;
      const col = line.match(/^\s*/)[0].length;
      if (col < ind || (col === ind && /^\s*- /.test(line))) break;
      if (/^\s*with:\s*(#.*)?$/.test(line)) inWith = true;
      if (!inWith) continue;
      if (col <= ind && !/^\s*with:/.test(line)) break;
      if (/^\s*package-manager-cache:\s*["']?false["']?\s*(#.*)?$/.test(line)) { ok = true; break; }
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
