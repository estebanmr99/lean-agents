// Docs audit (#748, 2.4.0): links, pins and tables in the docs stay true to the code.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const pkg = JSON.parse(read('package.json'));

// GitHub's heading slug: lowercase, drop anything but word chars, spaces and hyphens, then spaces to hyphens.
export function slug(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
}

// Flags a README names in inline code: `--dry-run`, and each flag listed in `--all-tools` / `--no-tools`.
function readmeFlags(md) {
  const flags = new Set();
  for (const m of md.matchAll(/`([^`\n]+)`/g)) {
    for (const flag of m[1].matchAll(/(?<![\w-])(--[a-z0-9-]+)/g)) flags.add(flag[1]);
  }
  return flags;
}

const headings = (md) => new Set([...md.matchAll(/^#{1,6} (.*)$/gm)].map((m) => slug(m[1])));

test('slug matches GitHub for the README headings the docs link to', () => {
  assert.equal(slug('On a work PC: proxy and privacy'), 'on-a-work-pc-proxy-and-privacy');
  assert.equal(slug('En una PC de trabajo: proxy y privacidad'), 'en-una-pc-de-trabajo-proxy-y-privacidad');
});

for (const [doc, readme] of [['docs/team-rollout.md', 'README.md'], ['docs/team-rollout.es.md', 'README.es.md']]) {
  test(`${doc} anchors point at a current heading of ${readme}`, () => {
    const current = headings(read(readme));
    const local = [...read(doc).matchAll(/\]\(\.\.\/README(?:\.es)?\.md#([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(local.length > 0, 'expected at least one README anchor');
    assert.deepEqual(local.filter((a) => !current.has(a)), []);
  });
}

test('every README flag appears in --help', () => {
  const help = execFileSync(process.execPath, [join(ROOT, 'scripts', 'lean.mjs'), '--home', mkdtempSync(join(tmpdir(), 'lean-help-')), '--help'], { encoding: 'utf8', env: hermeticEnv(tempRoot()) });
  const inHelp = (flag) => new RegExp(`(?<![\\w-])${flag}(?![\\w-])`).test(help);
  // Not engine flags: the diagnostic ones (`--help`, `--home`, `--preset`), out-of-scope features the READMEs
  // list as unsupported (`--adopt`, `--migrate`, `--everything`), the bench fixture `--quick` and the id the
  // Context Mode MCP client passes on Windows (`--agent opencode`).
  const HISTORICAL = new Set(['--help', '--home', '--preset', '--adopt', '--migrate', '--everything', '--quick', '--agent']);
  const unknown = [];
  for (const readme of ['README.md', 'README.es.md']) {
    for (const flag of readmeFlags(read(readme))) if (!HISTORICAL.has(flag) && !inHelp(flag)) unknown.push(`${readme}: ${flag}`);
  }
  assert.deepEqual(unknown, []);
  // The same check catches a broken copy: a flag the engine does not know.
  assert.deepEqual([...readmeFlags(read('README.md') + '\n| `--not-a-flag` | typo |\n')].filter((f) => !HISTORICAL.has(f) && !inHelp(f)), ['--not-a-flag']);
});

// Rows of the first table whose header starts with `| Agent ` or `| Agente `: cells trimmed, outer pipes dropped.
function supportTable(rel) {
  const lines = read(rel).split('\n');
  const start = lines.findIndex((l) => l.startsWith('| Agent ') || l.startsWith('| Agente '));
  assert.ok(start >= 0, `${rel}: support table not found`);
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(line.split('|').slice(1, -1).map((c) => c.trim()));
  }
  return rows;
}

test('README EN and ES support tables match row for row', () => {
  const en = supportTable('README.md');
  const es = supportTable('README.es.md');
  assert.equal(en.length, es.length, 'row count differs');
  assert.equal(en[0].length, es[0].length, 'column count differs');
  // Same agent per row (the product part is language-free; "CLI & IDE" vs "CLI e IDE" is not), and every
  // feature cell (✅ / ⚠️ / ➖) in the same place.
  const name = (rows) => rows.map((r) => [...r[0].matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1].replace(/\s*\(.*\)$/, '')).join(''));
  assert.deepEqual(name(es), name(en));
  const marks = (rows) => rows.map((r) => r.slice(1).filter((c) => /^[✅⚠️➖]/.test(c)).join(' '));
  assert.deepEqual(marks(es), marks(en));
  // Tool and flag names in the notes: the same backticked tokens in EN and ES.
  const tokens = (rows) => rows.flatMap((r) => [...r[r.length - 1].matchAll(/`([^`]+)`/g)].map((m) => m[1])).sort();
  assert.deepEqual(tokens(es), tokens(en));
});

test('manual-install lean-update tag matches package.json', () => {
  const tags = [...read('docs/manual-install.md').matchAll(/lean-agents#(v\d+\.\d+\.\d+)/g)].map((m) => m[1]);
  assert.ok(tags.length > 0);
  assert.deepEqual([...new Set(tags)], [`v${pkg.version}`]);
});

// The rollout guide pins one version: `@<version>` everywhere, never `@latest` or a fixed release, and the commit
// message names the placeholder too.
test('team-rollout pins a version, never @latest or a release', () => {
  const stale = [];
  for (const f of ['docs/team-rollout.md', 'docs/team-rollout.es.md']) {
    for (const m of read(f).matchAll(/lean-agents@(?:latest|\d+\.\d+\.\d+)/g)) stale.push(`${f}: ${m[0]}`);
    for (const m of read(f).matchAll(/lean-agents to \d+\.\d+\.\d+/g)) stale.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(stale, []);
});

test('docs do not point at files removed in 2.0.0', () => {
  const gone = [/docs\/launch\.md/, /models-refresh\.yml/, /profile\.json/, /scripts\/models-refresh\.mjs/];
  const hits = [];
  for (const f of ['docs/ROADMAP.md', 'profiles/README.md', 'docs/privacy.md', 'docs/faq.md']) {
    read(f).split('\n').forEach((line, i) => { for (const r of gone) if (r.test(line)) hits.push(`${f}:${i + 1}: ${r}`); });
  }
  assert.deepEqual(hits, []);
});

// #923: the Playwright MCP pin is gone, so the doc names no @playwright/mcp version to install; it names the CLI attach.
test('browser-extension docs name the Playwright CLI attach, not a Playwright MCP pin', () => {
  const doc = read('docs/browser-extension.md');
  assert.equal(JSON.parse(read('core/pins.json')).pins['playwright-mcp'], undefined);
  assert.deepEqual([...doc.matchAll(/@playwright\/mcp@(\d[\w.-]*)/g)].map((m) => m[1]), []);
  assert.match(doc, /playwright-cli attach --extension=chrome/);
});

test('privacy docs no longer list the removed agents', () => {
  const doc = read('docs/privacy.md');
  assert.ok(!/\| OpenCode 1 \|/.test(doc), 'OpenCode 1 column');
  assert.ok(!/\| Copilot CLI \|/.test(doc), 'Copilot CLI column');
});

test('pins notes say a job CI runs is green, and name the job', () => {
  const pins = JSON.parse(read('core/pins.json')).pins;
  const notes = Object.entries(pins).map(([k, p]) => [k, p.note ?? '']);
  // The wording that went stale when these scripts started running in real-macos.
  const stale = notes.filter(([, note]) => /real-(restored|dcp-v2)/.test(note) && /still unproven|not yet green|not unproven/.test(note)).map(([k]) => k);
  assert.deepEqual(stale, []);
  // A note that cites one of those scripts says where CI runs it.
  const unnamed = notes.filter(([, note]) => /tests\/real-(restored|dcp-v2)\.sh/.test(note) && !/real-macos/.test(note)).map(([k]) => k);
  assert.deepEqual(unnamed, []);
});
