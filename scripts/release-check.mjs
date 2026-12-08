#!/usr/bin/env node
// Offline gate for a release (#758): no network, no gh. Exits 0 only when the local clone is ready to tag.
//   node scripts/release-check.mjs <version>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// The files where the release train pins the tag: the skill pins and the manual install. The team rollout guide
// keeps `@<version>` placeholders on purpose (tests/docs-752.test.mjs), so it is checked separately.
export const PINNED = ['docs/manual-install.md', 'core/pins.json'];
export const PLACEHOLDERS = ['docs/team-rollout.md', 'docs/team-rollout.es.md'];

// The lean-update row `tests/docs-752.test.mjs` already keeps at v<version>.
const LEAN_UPDATE_TAG = /lean-agents#v\d+\.\d+\.\d+/g;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

// The tag check applies to the pinned files only; the rollout guide keeps its placeholder.
const tagged = (files) => files.filter((f) => PINNED.includes(f.rel));

// One result per check: { name, ok, note } or { name, ok: false, reason }. Each check takes everything it reads as input.
export const CHECKS = [
  {
    name: 'CHANGELOG.md',
    run({ version, changelog }) {
      const lines = changelog.split(/\r?\n/);
      if (!lines.some((l) => l.startsWith(`## [${version}]`))) return { ok: false, reason: `no ## [${version}] section` };
      const at = lines.findIndex((l) => l.startsWith('## [Unreleased]'));
      if (at < 0) return { ok: false, reason: 'no ## [Unreleased] heading' };
      let i = at + 1;
      while (i < lines.length && lines[i] === '') i += 1;
      if (i < lines.length && !lines[i].startsWith('## [')) return { ok: false, reason: `line ${i + 1} sits under ## [Unreleased]` };
      return { ok: true };
    },
  },
  {
    name: 'changes/',
    run({ fragments }) {
      const extra = fragments.filter((f) => f !== 'README.md');
      return extra.length ? { ok: false, reason: `leftover fragment ${extra.join(', ')}` } : { ok: true };
    },
  },
  {
    name: 'package.json',
    run({ pkg, version }) {
      return pkg.version === version ? { ok: true } : { ok: false, reason: `version is ${pkg.version}, expected ${version}` };
    },
  },
  {
    name: 'package-lock.json',
    run({ lock, version }) {
      const bad = [['version', lock.version], ['packages[""].version', lock.packages?.['']?.version]]
        .filter(([, got]) => got !== version)
        .map(([where, got]) => `${where} is ${got}`);
      return bad.length ? { ok: false, reason: bad.join(', ') } : { ok: true };
    },
  },
  {
    name: 'tag pins',
    run({ version, files }) {
      const want = `v${version}`;
      const bad = tagged(files).filter((f) => !new RegExp(`(?<![\\w.])${escapeRe(want)}(?![\\w.])`).test(f.text)).map((f) => f.rel);
      return bad.length ? { ok: false, reason: `no ${want} in ${bad.join(', ')}` } : { ok: true };
    },
  },
  {
    name: 'team-rollout placeholders',
    run({ files }) {
      const bad = PLACEHOLDERS.filter((rel) => !files.find((f) => f.rel === rel)?.text.includes('npx lean-agents@<version>'));
      return bad.length ? { ok: false, reason: `no npx lean-agents@<version> in ${bad.join(', ')}` } : { ok: true };
    },
  },
  {
    name: 'tag',
    run({ version, gitIn }) {
      let at;
      try { at = gitIn(['rev-parse', '--verify', `refs/tags/v${version}^{commit}`]); } catch { return { ok: true, note: `tag v${version} does not exist yet, skipped` }; }
      // --is-ancestor exists only through its exit code: 0 yes, 1 no, anything else (no origin/main) fails too.
      try { gitIn(['merge-base', '--is-ancestor', at, 'origin/main']); } catch { return { ok: false, reason: `v${version} is not an ancestor of origin/main` }; }
      return { ok: true };
    },
  },
  {
    name: 'lean-update tag',
    run({ pkg, files }) {
      const doc = files.find((f) => f.rel === 'docs/manual-install.md');
      const tags = Array.from((doc?.text ?? '').matchAll(LEAN_UPDATE_TAG), (m) => m[0].slice('lean-agents#'.length));
      if (!tags.length) return { ok: false, reason: 'no estebanmr99/lean-agents#v<x.y.z> row in docs/manual-install.md' };
      return tags.every((t) => t === `v${pkg.version}`) ? { ok: true } : { ok: false, reason: `docs/manual-install.md says ${[...new Set(tags)].join(', ')}, package.json is ${pkg.version}` };
    },
  },
];

export function checkAll({ version, pkg, lock, changelog, fragments, files, gitIn }) {
  const input = { version, pkg, lock, changelog, fragments, files, gitIn };
  return CHECKS.map((c) => ({ name: c.name, ...c.run(input) }));
}

function main(argv) {
  const version = argv[0]?.replace(/^v/, '');
  if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('usage: node scripts/release-check.mjs <version>');
  const read = (rel) => path.join(ROOT, rel);
  const results = checkAll({
    version,
    pkg: JSON.parse(fs.readFileSync(read('package.json'), 'utf8')),
    lock: JSON.parse(fs.readFileSync(read('package-lock.json'), 'utf8')),
    changelog: fs.readFileSync(read('CHANGELOG.md'), 'utf8'),
    fragments: fs.readdirSync(read('changes')),
    files: [...PINNED, ...PLACEHOLDERS].map((rel) => ({ rel, text: fs.readFileSync(read(rel), 'utf8') })),
    gitIn: (args) => git(ROOT, args),
  });
  for (const r of results) process.stdout.write(`${r.ok ? `ok   ${r.name}${r.note ? ` (${r.note})` : ''}` : `FAIL ${r.name}: ${r.reason}`}\n`);
  return results.every((r) => r.ok) ? 0 : 1;
}

// realpath: /var and /private/var are the same folder, and argv[1] may keep either spelling.
if (import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1] ?? '')).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`release-check: ${error.message}`);
    process.exit(1);
  }
}
