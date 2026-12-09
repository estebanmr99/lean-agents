// #815: the "Supported agents" table claims in README.md and README.es.md are backed by evidence in
// docs/compatibility.md, and scripts/check-claims.mjs fails when one is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLUMNS, judge, parseClaims, parseEvidence, parseJobIds } from '../scripts/check-claims.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const TABLE = (rows) => [
  '## Supported agents (macOS and Windows)',
  '',
  '| Agent | Tier | macOS | Windows | Rules | Subagents | MCP tools | Notes |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows,
].join('\n');

const EN = TABLE(['| **Claude Code** | Tier 1 | ✅ | ⚠️ | ✅ | ✅ | ✅ | notes |']);
const ES = TABLE(['| **Claude Code** | Tier 1 | ✅ | ⚠️ | ✅ | ✅ | ✅ | notas |']);
const EVIDENCE = ['## README claim evidence', '', '| Agent | Column | Evidence |', '| --- | --- | --- |'];
const CI = 'jobs:\n  lint:\n    runs-on: ubuntu-latest\n  test:\n    runs-on: windows-latest\n';
const NO_FILES = () => false;

function run({ en = EN, es = ES, evidence = EVIDENCE, ci = CI, exists = NO_FILES } = {}) {
  return judge({ en, es, evidence: parseEvidence(evidence.join('\n')), jobIds: parseJobIds(ci), root: '/', exists });
}

const full = [
  '| Claude Code | macOS | ci:test |',
  '| Claude Code | Windows | tests/a.test.mjs |',
  '| Claude Code | Rules | tests/a.test.mjs |',
  '| Claude Code | Subagents | tests/a.test.mjs |',
  '| Claude Code | MCP tools | tests/a.test.mjs |',
];

test('check-claims: every ✅ with evidence passes', () => {
  assert.deepEqual(run({ evidence: [...EVIDENCE, ...full], exists: (p) => p === 'tests/a.test.mjs' }), []);
});

test('check-claims: a ✅ without an evidence row fails and names the cell', () => {
  const problems = run({ evidence: [...EVIDENCE, ...full.filter((r) => !r.startsWith('| Claude Code | Subagents |'))], exists: (p) => p === 'tests/a.test.mjs' });
  assert.deepEqual(problems, ['Claude Code / Subagents: ✅ has no evidence row in docs/compatibility.md']);
});

test('check-claims: an evidence test file that does not exist fails', () => {
  const problems = run({ evidence: [...EVIDENCE, ...full], exists: () => false });
  assert.deepEqual(problems, [
    'Claude Code / Rules: evidence tests/a.test.mjs does not exist',
    'Claude Code / Subagents: evidence tests/a.test.mjs does not exist',
    'Claude Code / MCP tools: evidence tests/a.test.mjs does not exist',
  ]);
});

test('check-claims: an unknown ci job id fails', () => {
  const evidence = [...EVIDENCE, '| Claude Code | macOS | ci:real-macos-part |', ...full.slice(1)];
  assert.deepEqual(run({ evidence, exists: (p) => p === 'tests/a.test.mjs' }), ['Claude Code / macOS: ci:real-macos-part is not a job in .github/workflows/ci.yml']);
});

test('check-claims: README and README.es.md disagreeing on a cell fails', () => {
  const es = ES.replace('| ✅ | ⚠️ | ✅ |', '| ✅ | ✅ | ✅ |');
  assert.deepEqual(run({ es, evidence: [...EVIDENCE, ...full], exists: (p) => p === 'tests/a.test.mjs' }), ['Claude Code / Windows: README says "⚠️", README.es.md says "✅"']);
});

test('check-claims: the localised ES headers map to the same columns', () => {
  const es = parseClaims([
    '| Agente | Nivel | macOS | Windows | Reglas | Subagentes | Herramientas MCP | Notas |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| **Cursor** | Tier 2 | ✅ | ➖ | ✅ | ➖ | ➖ | n |',
  ].join('\n'));
  assert.deepEqual(es.rows.Cursor, { macOS: '✅', Windows: '➖', Rules: '✅', Subagents: '➖', 'MCP tools': '➖' });
});

test('check-claims: parseJobIds reads top-level job keys only', () => {
  assert.deepEqual(parseJobIds('on:\n  push:\njobs:\n  lint:\n    steps:\n      - name: x\n  real-macos-part:\n    needs: [platform]\n'), ['lint', 'real-macos-part']);
});

test('check-claims: an evidence ref that is a directory, escapes tests/ or is absolute fails', () => {
  for (const bad of ['tests', 'tests/../README.md', 'scripts/check-claims.mjs', '/tests/a.test.mjs']) {
    const problems = run({ evidence: [...EVIDENCE, `| Claude Code | macOS | ${bad} |`, ...full.slice(1)], exists: () => true });
    assert.deepEqual(problems, [`Claude Code / macOS: evidence ${bad} is not a test file inside tests/`], bad);
  }
});

test('check-claims: .sh and .ps1 runners inside tests/ count as evidence', () => {
  const evidence = [...EVIDENCE, '| Claude Code | macOS | tests/real-native.ps1 |', '| Claude Code | Windows | tests/real-opencode.sh |', ...full.slice(2)];
  assert.deepEqual(run({ evidence, exists: (p) => p === 'tests/a.test.mjs' || p.startsWith('tests/real-') }), []);
});

// The other tables in the doc (under a `###` heading) are not evidence: rows stop at the first non-table line.
test('check-claims: parseEvidence stops at the first line after the rows and at any heading', () => {
  const OTHER = ['| Agent | Column | Evidence |', '| --- | --- | --- |', '| B | macOS | tests/b.test.mjs |'];
  const doc = ['## README claim evidence', '', ...EVIDENCE.slice(2), '| Claude Code | macOS | tests/a.test.mjs |', '### Methodology', '', ...OTHER].join('\n');
  assert.deepEqual(parseEvidence(doc), [{ agent: 'Claude Code', column: 'macOS', evidence: ['tests/a.test.mjs'] }]);
  for (const heading of ['# Top', '###### Deep']) {
    const lines = ['## README claim evidence', ...EVIDENCE.slice(1), '| Claude Code | macOS | tests/a.test.mjs |', heading, '', ...OTHER];
    assert.equal(parseEvidence(lines.join('\n')).length, 1, heading);
  }
});

test('check-claims: the real evidence table has exactly one row per ✅ cell (round 2)', () => {
  const evidence = parseEvidence(fs.readFileSync(join(ROOT, 'docs/compatibility.md'), 'utf8'));
  const { rows } = parseClaims(fs.readFileSync(join(ROOT, 'README.md'), 'utf8'));
  const cells = Object.entries(rows).flatMap(([agent, r]) => COLUMNS.filter((col) => (r[col] ?? '').startsWith('✅')).map((col) => `${agent} / ${col}`));
  // A Set: a ✅ cell cited by two rows still counts once, so the count is the ✅ cells, not the rows.
  assert.equal(cells.length, 23, 'update the count when a README ✅ is added or removed');
  assert.deepEqual([...new Set(evidence.map((r) => `${r.agent} / ${r.column}`))].sort(), cells.sort());
});
test('check-claims: an agent row only in README.es.md fails', () => {
  const es = TABLE(['| **Claude Code** | Tier 1 | ✅ | ⚠️ | ✅ | ✅ | ✅ | notas |', '| **Cursor** | Tier 2 | ✅ | ➖ | ✅ | ✅ | ✅ | n |']);
  assert.deepEqual(run({ es, evidence: [...EVIDENCE, ...full], exists: (p) => p === 'tests/a.test.mjs' }), ['Cursor: only in README.es.md, missing from README.md']);
});

test('check-claims: the real docs cite only evidence that exercises that agent (round 1 review)', () => {
  const doc = fs.readFileSync(join(ROOT, 'docs/compatibility.md'), 'utf8');
  const evidence = parseEvidence(doc);
  // No job installs these three, so ci:real-macos-part cannot back their macOS cell.
  for (const agent of ['Antigravity (CLI & IDE)', 'VS Code Copilot', 'Cursor']) {
    for (const row of evidence.filter((r) => r.agent === agent && r.column === 'macOS')) {
      assert.ok(!row.evidence.some((e) => e.startsWith('ci:')), `${agent} / macOS cites ${row.evidence.join(', ')}`);
    }
  }
  // Windows runs .ps1 scripts; the macOS bash runner proves nothing there.
  for (const row of evidence.filter((r) => r.column === 'Windows')) assert.ok(!row.evidence.includes('tests/real-native.sh'), `${row.agent} / Windows cites tests/real-native.sh`);
  // Claude Code / MCP tools rests on the temp-HOME `claude mcp add`/remove test, not on an MCP-less native install.
  const claudeMcp = evidence.find((r) => r.agent === 'Claude Code' && r.column === 'MCP tools').evidence;
  assert.ok(claudeMcp.includes('tests/engine.test.mjs'));
  assert.ok(!claudeMcp.includes('tests/real-native.sh'));
  // The `.sh` reference sits on a ✅ cell (this is the cell the manual `sh`-removal check made `check-claims` report).
  assert.ok(evidence.find((r) => r.agent === 'VS Code Copilot' && r.column === 'MCP tools').evidence.includes('tests/real-native.sh'));
  // Every tests/ ref in the table is a regular file: the real filesystem, not a fake.
  const problems = run({ evidence, exists: (p) => fs.statSync(join(ROOT, p), { throwIfNoEntry: false })?.isFile() ?? false });
  assert.ok(!problems.some((p) => p.includes('does not exist') || p.includes('inside tests/')));
});

// Real inputs only: the repository's own READMEs, evidence, ci.yml and filesystem. A parsed table passed in by hand proved
// nothing, so the `tests/does-not-exist.test.mjs` copy shows this path reports a missing file and is not vacuous.
test('check-claims: the real repository passes, and a mutated copy fails', () => {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'lean815-'));
  try {
    for (const f of ['README.md', 'README.es.md', 'docs/compatibility.md', '.github/workflows/ci.yml']) {
      fs.mkdirSync(dirname(join(root, f)), { recursive: true });
      fs.copyFileSync(join(ROOT, f), join(root, f));
    }
    fs.symlinkSync(join(ROOT, 'tests'), join(root, 'tests'), 'dir');
    const check = (dir) => judge({
      en: fs.readFileSync(join(dir, 'README.md'), 'utf8'),
      es: fs.readFileSync(join(dir, 'README.es.md'), 'utf8'),
      evidence: parseEvidence(fs.readFileSync(join(dir, 'docs/compatibility.md'), 'utf8')),
      jobIds: parseJobIds(fs.readFileSync(join(dir, '.github/workflows/ci.yml'), 'utf8')),
      root: dir,
    });
    assert.deepEqual(check(root), []);
    const mutated = fs.readFileSync(join(root, 'docs/compatibility.md'), 'utf8').replace('tests/engine.test.mjs', 'tests/does-not-exist.test.mjs');
    fs.writeFileSync(join(root, 'docs/compatibility.md'), mutated);
    const problems = check(root);
    assert.ok(problems.length > 0, 'the mutated copy passed');
    assert.ok(problems.every((p) => p.endsWith('evidence tests/does-not-exist.test.mjs does not exist')), problems.join('\n'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('check-claims: the default existence check rejects a directory and accepts a real file', () => {
  // No fake here: `tests` is a directory in this repository, `tests/context-mode-agent.test.mjs` a file.
  const problems = judge({
    en: TABLE(['| **Claude Code** | Tier 1 | ✅ | ⚠️ | ✅ | ✅ | ✅ | n |']),
    es: TABLE(['| **Claude Code** | Tier 1 | ✅ | ⚠️ | ✅ | ✅ | ✅ | n |']),
    evidence: parseEvidence([...EVIDENCE, '| Claude Code | macOS | tests |', '| Claude Code | Rules | tests/context-mode-agent.test.mjs |', '| Claude Code | Subagents | tests/context-mode-agent.test.mjs |', '| Claude Code | MCP tools | tests/context-mode-agent.test.mjs |'].join('\n')),
    jobIds: [],
    root: ROOT,
  });
  assert.deepEqual(problems, ['Claude Code / macOS: evidence tests is not a test file inside tests/']);
});

test('check-claims: the real repository passes', () => {
  const out = execFileSync(process.execPath, [join(ROOT, 'scripts', 'check-claims.mjs')], { encoding: 'utf8' });
  assert.equal(out.trim(), 'README claims: every ✅ has evidence, and EN and ES agree');
});
