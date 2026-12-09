// Fails on a download piped straight into a shell in a workflow or composite action (#75):
// `curl ... | bash`, `wget ... | sh`, `irm ... | iex`. Download to a file, check its SHA256, then run it (scripts/ci-download.sh).
// Fails on ANY download to a file that the same run block then runs, however it was fetched (`-o`, `>`, `-OutFile`) or
// run (`bash`, `.`, `./x`): the fix is always scripts/ci-download.sh with a pinned hash (#748 item 3a). Also fails on
// actions/setup-node without `package-manager-cache: false`, which v5+ caches by default (zizmor cache-poisoning, #748 item 1).
// A matrix value in a job `name:` is unreadable on a skipped job, which GitHub never expands (#805).
// Exports findPipes (line rules), findSameBlockRuns (a file downloaded and run in one step), findMissingPackageManagerCache
// and findMatrixJobNames.
//   node scripts/lint-workflows.mjs [files...]    (default: .github/workflows and .github/actions)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PIPE = /\b(curl|wget|irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\b[^\n]*\|\s*(sudo\s+)?(bash|sh|zsh|iex|Invoke-Expression)\b/i;
// `curl -o x` / `wget -O x` (the usual `-qO`): the file is the next token, and the `-o` flag needs a space
// before it (`chmod +x x.sh` is not a write). `irm/iwr ... -OutFile x` is the PowerShell form.
const CURL_WRITE = /\b(?:curl|wget)\b(?:\s+[^|\s]+)*?\s(?:-o|--output|-\w*O)\s+/i;
// `curl URL > x.sh`: no flag, the shell redirect names the file.
const CURL_REDIRECT = /\b(?:curl|wget)\b[^>|]*?[^0-9&]>\s*/i;
const PS_WRITE = /\b(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\b(?:\s+[^|\s]+)*?\s-OutFile\s+/i;
const TARGET = /(["']?)([^\s"'|&;]+)\1/;
// A shell line: the `basename` of every file it can run, in order. A file is the first argument of an
// interpreter or `source` after its flags (`bash -e x`, `sh -eu x`, `pwsh -NoProfile -File x`,
// `powershell -ExecutionPolicy Bypass -File x`, `source x`, `. x`), or the command itself (`& ./x.ps1`, `./x.ps1`).
// A URL is a download target; `curl -o x` and `-OutFile x` are where a download goes, never a file the line runs.
// `bash` after a `|` is still a runner: `yes | bash x.sh` runs x.sh (a pipeline does not skip it).
const RUNNERS = /(?:^|[\s;&|(])(?:bash|sh|zsh|pwsh|powershell|iex|Invoke-Expression|source|\.)(?=\s)/gi;
// Flags that take the next token as their value, so it is not mistaken for the file.
const FILE_FLAGS = new Set(['-file', '--file']);
const FLAG_VALUE = new Set(['-executionpolicy', '-ep', '-command', '-c', '-f', '-outputformat', '-of', '-configuration', '-conf', '-encodedcommand', '-ec']);
const stripQuotes = (t) => t.replace(/^["']+|["']+$/g, '');
const urlish = (t) => /^["']?\w{2,}:\/\//.test(t);
const fileLike = (t) => /[\\/]|\.(?:ps1|sh)$/.test(t);
// Split on `&&`, `||`, `;`, `|`, `&` outside quotes: an unquoted `&` backgrounds the command (POSIX), even in a URL.
const OPERATORS = new Set(['&&', '||', ';', '|', '&']);
function shellSegments(line) {
  const segs = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; cur += c; continue; }
    // A quote opens a word only at a word start (the apostrophe in `it's` is not one); `cur` is reset on operators.
    if ((c === '"' || c === "'") && (cur === '' || /\s$/.test(cur))) { quote = c; cur += c; continue; }
    if (c === '&' || c === '|' || c === ';') {
      let op = c;
      while (i + 1 < line.length && line[i + 1] === c) op += line[++i];
      if (OPERATORS.has(op)) { segs.push(cur); cur = ''; continue; }
      cur += op; continue;
    }
    cur += c;
  }
  segs.push(cur);
  return segs;
}
export function runsPath(line) {
  const out = [];
  for (const seg of shellSegments(line)) {
    // Each runner word, then its tokens: skip flags (and a flag's value) and the first non-flag token is the file.
    for (const m of seg.matchAll(RUNNERS)) {
      const tokens = seg.slice(m.index + m[0].length).match(/[^\s;&|)]+/g) ?? [];
      // `-File x` names the file outright; otherwise the first token that is not a flag (or a flag's value) is it.
      const marked = tokens.findIndex((t) => FILE_FLAGS.has(t.toLowerCase()));
      const file = marked >= 0 ? tokens[marked + 1] : tokens.find((t, i) => !(t.startsWith('-') && t !== '-') && !FLAG_VALUE.has(tokens[i - 1]?.toLowerCase()));
      const picked = file && stripQuotes(file);
      if (picked && fileLike(picked) && !urlish(picked)) out.push(path.posix.basename(picked.replace(/\\/g, '/')));
    }
    const bare = stripQuotes(seg.trim().replace(/^&\s*/, '').split(/\s+/)[0]);
    if (fileLike(bare) && !urlish(bare)) out.push(path.posix.basename(bare.replace(/\\/g, '/')));
  }
  // A `| right | left` reader (`bash` alone) names no file: only a token that is a path counts.
  return [...new Set(out)];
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
      const flag = CURL_WRITE.exec(line) ?? PS_WRITE.exec(line) ?? CURL_REDIRECT.exec(line);
      const target = flag && TARGET.exec(line.slice(flag.index + flag[0].length));
      if (target) written.add(path.posix.basename(target[2].replace(/\\/g, '/')));
    }
    if (!written.size) continue;
    // A `|` line can download and run (`curl -o x && ./x`); a `run:` line can just run what an earlier
    // line downloaded (`chmod +x x && ./x`). Both are the same run block; `;`, `&&` and `||` all run the next.
    for (let k = 0; k < body.length; k++) {
      // Every command on the line runs, so every runnable file is checked (`bash a.sh & ./dl.sh` runs both).
      const ran = runsPath(body[k]).find((r) => written.has(r));
      if (!ran) continue;
      // Single-line `run:` keeps the `run:` prefix; a `|`/`>` block does not.
      // Point at the fix, so a reader does not look for an exemption.
      out.push(`${first + k}: ${opened[3] ? '' : 'run:'}${body[k].trim()} runs ${ran}, downloaded in the same run block; use scripts/ci-download.sh with a pinned hash`);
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
    if (!/^\s*-?\s*uses:\s*["']?actions\/setup-node@/.test(lines[i])) continue;
    // The step starts at its `-`; a key lined up with `uses:` (under the dash) is a sibling key, not inside `with:`.
    const keyCol = lines[i].match(/^\s*/)[0].length;
    // Model the step: sibling keys (`id:`, `if:`) continue it; the next `- ` item or a smaller indent ends it.
    let ok = false;
    let inWith = false;
    let withCol = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() === '' || line.trim().startsWith('#')) continue;
      const col = line.match(/^\s*/)[0].length;
      if (col < keyCol || (col === keyCol && /^\s*- /.test(line))) break;
      // `with:` holds only deeper keys: any key at or above `with:`'s column ends it (`env:` after `with:`).
      if (inWith && col <= withCol) break;
      if (/^\s*with:\s*(#.*)?$/.test(line)) { inWith = true; withCol = col; }
      if (!inWith) continue;
      if (/^\s*package-manager-cache:\s*["']?false["']?\s*(#.*)?$/.test(line)) { ok = true; break; }
    }
    if (!ok) out.push(`${i + 1}: ${lines[i].trim()}`);
  }
  return out;
}

// A job name that keeps a matrix expression reads as the raw expression when the job is skipped: GitHub does not expand a
// matrix for a job whose `if:` is false (#805). `test (${{ matrix.os }})` is exempt: no required check may be renamed.
// Every other job name is static and shows its group in the step logs. Step names are not check names.
export function findMatrixJobNames(text) {
  const out = [];
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const at = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (at < 0) return out;
  // Any `matrix.` anywhere in the expression counts: `${{matrix.group}}` and `format('{0}', matrix.group)` too.
  const MATRIX = /\$\{\{(?:(?!\}\})[\s\S])*matrix\./;
  const JOB_KEY = /^ {2}[A-Za-z0-9_-]+:\s*(#.*)?$/;
  // A job name is a four-space `name:`; a step name is deeper. The exemption is the exact required check `test (...)`.
  for (let i = at + 1; i < lines.length && !/^\S/.test(lines[i]); i++) {
    if (!JOB_KEY.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length && !JOB_KEY.test(lines[j]) && !/^\S/.test(lines[j]); j++) {
      const named = lines[j].match(/^ {4}name:\s*(.*)$/);
      if (!named) continue;
      const value = named[1].trim();
      if (!MATRIX.test(value)) continue;
      if (/^test \(\$\{\{ ?matrix\.os ?\}\}\)$/.test(value)) continue;
      out.push(`${j + 1}: ${lines[j].trim()}`);
    }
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
  let names = 0;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const hit of findPipes(text)) { console.log(`::error file=${f}::download piped into a shell, line ${hit}`); pipes++; }
    for (const hit of findSameBlockRuns(text)) { console.log(`::error file=${f}::download run in the same run block, line ${hit}`); runs++; }
    for (const hit of findMissingPackageManagerCache(text)) { console.log(`::error file=${f}::setup-node without package-manager-cache: false, line ${hit}`); caches++; }
    for (const hit of findMatrixJobNames(text)) { console.log(`::error file=${f}::job name with a matrix expression, unreadable when the job is skipped, line ${hit}`); names++; }
  }
  const total = pipes + runs + caches + names;
  console.log(total ? `${pipes} piped download(s), ${runs} download run in the same block, ${caches} setup-node without package-manager-cache: false, ${names} job name(s) with a matrix expression` : 'no piped downloads');
  process.exit(total ? 1 : 0);
}
