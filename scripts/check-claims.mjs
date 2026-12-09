// Every ✅ in the "Supported agents" table of README.md and README.es.md needs an evidence row in docs/compatibility.md (#815).
// Evidence is a test file (`tests/<name>.test.mjs`) or a CI job id (`ci:<job id>`: the top-level key in ci.yml), because the
// test runner alone cannot install a real agent on macOS or Windows. Also fails when the two READMEs disagree on a cell.
//   node scripts/check-claims.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The EN "Agent" and ES "Agente" tables, with localised headers mapped to the shared columns.
export const COLUMNS = ['macOS', 'Windows', 'Rules', 'Subagents', 'MCP tools'];
const HEADERS = { Agente: 'Agent', Reglas: 'Rules', Subagentes: 'Subagents', 'Herramientas MCP': 'MCP tools' };
const HEADING = /^## README claim evidence\s*$/;
const MARK = /^(✅|⚠️|➖)/u;

// The support table: rows keyed by agent name (the bold part), cells by column. `null` when the table is missing.
export function parseClaims(md) {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => /^\| (?:Agent|Agente) \|/.test(l));
  if (start < 0) return null;
  const header = lines[start].split('|').slice(1, -1).map((c) => HEADERS[c.trim()] ?? c.trim());
  const cols = header.filter((h) => COLUMNS.includes(h));
  if (!cols.length) return null;
  const rows = {};
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    const agent = cells[0].match(/\*\*(.+?)\*\*/)?.[1];
    if (!agent) continue;
    rows[agent] = Object.fromEntries(cols.map((c) => [c, cells[header.indexOf(c)] ?? '']));
  }
  return { rows };
}

// The evidence table under `## README claim evidence`: `| Agent | Column | Evidence |` rows, evidence split on commas.
// The table ends at the first line that is not a row (or at any heading): the other tables in the doc are not evidence.
export function parseEvidence(doc) {
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start < 0) return [];
  const out = [];
  let seenHeader = false;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}(\s|$)/.test(line)) break;
    if (seenHeader && !line.startsWith('|')) break;
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (!seenHeader) {
      seenHeader = true;
      if (cells[0] !== 'Agent') throw new Error('docs/compatibility.md: the README claim evidence table needs `| Agent | Column | Evidence |`');
      continue;
    }
    if (cells.every((c) => /^-+$/.test(c))) continue;
    out.push({ agent: cells[0].replace(/\*\*/g, ''), column: cells[1], evidence: cells[2].split(',').map((e) => e.trim()).filter(Boolean) });
  }
  return out;
}

// Top-level job keys under `jobs:` in a workflow: a key at exactly two spaces of indent.
export function parseJobIds(yaml) {
  const lines = yaml.split('\n');
  const jobs = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (jobs < 0) return [];
  const out = [];
  for (const line of lines.slice(jobs + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) break;
    const m = line.match(/^ {2}([A-Za-z0-9_-]+):/);
    if (m) out.push(m[1]);
  }
  return out;
}

// A test ref is `tests/<file>.test.mjs`, `.sh` or `.ps1`: no directories (`tests`), no `..`, no absolute paths.
export const TEST_REF = /^tests\/[^/\\]+\.(test\.mjs|sh|ps1)$/;

// Evidence must name a regular test file inside tests/. The `exists` default follows symlinks and rejects a directory,
// so `tests` or `tests/../README.md` (which the old startsWith check let through) fails.
export function evidenceProblem(ref, exists) {
  if (!TEST_REF.test(ref)) return 'is not a test file inside tests/';
  return exists(ref) ? null : 'does not exist';
}

// Problems, one string each. `root` resolves the paths; `exists` lets a test fake the filesystem.
export function judge({ en, es, evidence, jobIds, root, exists = (p) => fs.statSync(path.join(root, p), { throwIfNoEntry: false })?.isFile() ?? false }) {
  const problems = [];
  const enTable = parseClaims(en);
  const esTable = parseClaims(es);
  if (!enTable) problems.push('README.md: the Supported agents table is missing');
  if (!esTable) problems.push('README.es.md: the Supported agents table is missing');
  if (!enTable || !esTable) return problems;

  // The product name is language-free; the parenthetical after it ("CLI & IDE" / "CLI e IDE") is not.
  const base = (a) => a.replace(/\s*\(.*\)$/, '');
  const other = (table, agent) => table.rows[agent] ?? table.rows[Object.keys(table.rows).find((k) => base(k) === base(agent))];
  // Both directions: an agent row only in README.es.md must fail as well, not only one only in README.md.
  for (const [agent, cells] of Object.entries(enTable.rows)) {
    const es = other(esTable, agent);
    if (!es) { problems.push(`${agent}: missing from README.es.md`); continue; }
    for (const col of COLUMNS) if (cells[col] !== es[col]) problems.push(`${agent} / ${col}: README says "${cells[col]}", README.es.md says "${es[col]}"`);
  }
  for (const agent of Object.keys(esTable.rows)) if (!other(enTable, agent)) problems.push(`${agent}: only in README.es.md, missing from README.md`);

  const byCell = new Map();
  for (const row of evidence) {
    const key = `${row.agent} / ${row.column}`;
    byCell.set(key, [...(byCell.get(key) ?? []), ...row.evidence]);
  }

  for (const [agent, cells] of Object.entries(enTable.rows)) {
    for (const col of COLUMNS) {
      const cell = cells[col] ?? '';
      if (!cell.startsWith('✅')) continue;
      const refs = byCell.get(`${agent} / ${col}`);
      if (!refs?.length) {
        problems.push(`${agent} / ${col}: ✅ has no evidence row in docs/compatibility.md`);
        continue;
      }
      for (const ref of refs) {
        if (ref.startsWith('ci:')) {
          if (!jobIds.includes(ref.slice(3))) problems.push(`${agent} / ${col}: ${ref} is not a job in .github/workflows/ci.yml`);
        } else {
          const why = evidenceProblem(ref, exists);
          if (why) problems.push(`${agent} / ${col}: evidence ${ref} ${why}`);
        }
      }
    }
  }
  return problems;
}

function main(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const problems = judge({
    en: read('README.md'),
    es: read('README.es.md'),
    evidence: parseEvidence(read('docs/compatibility.md')),
    jobIds: parseJobIds(read('.github/workflows/ci.yml')),
    root,
  });
  for (const p of problems) console.log(p);
  if (problems.length) {
    console.log(`${problems.length} README claim problem(s)`);
    return 1;
  }
  console.log('README claims: every ✅ has evidence, and EN and ES agree');
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}
