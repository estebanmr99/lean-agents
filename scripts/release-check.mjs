#!/usr/bin/env node
// Offline gate for a release (#758): no network, no gh. Exits 0 only when the local clone is ready to tag.
//   node scripts/release-check.mjs <version>
// tests/engine.test.mjs carries no tag pin today, so it is not checked here.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// The pins scripts/release.mjs refuses to release unless they are v<version>: the two skills that ship in this repo.
export const SKILL_PINS = ['lean-update', 'lean-team'];
// The doc row that installs lean-update at a tag: `add estebanmr99/lean-agents#<tag>`.
export const MANUAL_INSTALL = 'docs/manual-install.md';
// A tag in prose may end a sentence: `(lean-agents#v2.5.0).` keeps the closing punctuation out of the tag.
const LEAN_AGENTS_TAG = /lean-agents#([^\s`'"|]+)/g;

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// Wraps git for the checks: { status, out }, where status 0 is yes and 1 is no. Any other failure comes back as a
// `reason`, so the tag check reports it and the other checks still print.
const gitStatus = (root) => (args) => {
  try {
    return { status: 0, out: String(git(root, args) ?? '') };
  } catch (e) {
    if (e.status === 1) return { status: 1, out: String(e.stdout ?? '') };
    return { status: -1, error: `git ${args.join(' ')}: ${String(e.stderr ?? '').trim() || e.message}` };
  }
};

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
    name: 'pins',
    run({ version, pins }) {
      const bad = SKILL_PINS
        .filter((key) => pins?.[key]?.version !== `v${version}`)
        .map((key) => `${key} is ${pins?.[key]?.version ?? 'missing'}`);
      return bad.length ? { ok: false, reason: `core/pins.json: ${bad.join(', ')}, expected v${version}` } : { ok: true };
    },
  },
  {
    name: 'manual install tag',
    run({ version, files }) {
      const text = files.find((f) => f.rel === MANUAL_INSTALL)?.text ?? '';
      const tags = Array.from(text.matchAll(LEAN_AGENTS_TAG), (m) => m[1].replace(/[.,;)]+$/, ''));
      if (!tags.length) return { ok: false, reason: `no lean-agents#v<x.y.z> in ${MANUAL_INSTALL}` };
      const stale = [...new Set(tags.filter((t) => t !== `v${version}`))];
      return stale.length ? { ok: false, reason: `${MANUAL_INSTALL} has ${stale.join(', ')}, expected only v${version}` } : { ok: true };
    },
  },
  {
    name: 'tag',
    run({ version, gitIn }) {
      const tag = gitIn(['show-ref', '--verify', '--quiet', `refs/tags/v${version}`]);
      if (tag.status < 0) return { ok: false, reason: tag.error };
      if (tag.status === 1) return { ok: true, note: `tag v${version} does not exist yet, skipped` };
      const tagSha = gitIn(['rev-parse', `refs/tags/v${version}^{commit}`]);
      if (tagSha.status < 0) return { ok: false, reason: tagSha.error };
      const origin = gitIn(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main']);
      if (origin.status < 0) return { ok: false, reason: origin.error };
      if (origin.status === 1) return { ok: false, reason: 'origin/main not found' };
      const at = gitIn(['merge-base', '--is-ancestor', tagSha.out.trim(), origin.out.trim()]);
      if (at.status < 0) return { ok: false, reason: at.error };
      return at.status === 0 ? { ok: true } : { ok: false, reason: `v${version} is not an ancestor of origin/main` };
    },
  },
];

export function checkAll({ version, pkg, lock, changelog, fragments, pins, files, gitIn }) {
  const input = { version, pkg, lock, changelog, fragments, pins, files, gitIn };
  return CHECKS.map((c) => ({ name: c.name, ...c.run(input) }));
}

function main(argv) {
  const version = argv[0]?.replace(/^v/, '');
  if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('usage: node scripts/release-check.mjs <version>');
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const results = checkAll({
    version,
    pkg: JSON.parse(read('package.json')),
    lock: JSON.parse(read('package-lock.json')),
    changelog: read('CHANGELOG.md'),
    fragments: fs.readdirSync(path.join(ROOT, 'changes')),
    pins: JSON.parse(read('core/pins.json')).pins,
    files: [{ rel: MANUAL_INSTALL, text: read(MANUAL_INSTALL) }],
    gitIn: gitStatus(ROOT),
  });
  for (const r of results) process.stdout.write(`${r.ok ? `ok   ${r.name}${r.note ? ` (${r.note})` : ''}` : `FAIL ${r.name}: ${r.reason}`}\n`);
  return results.every((r) => r.ok) ? 0 : 1;
}

// realpath: /var and /private/var are the same folder, and argv[1] may keep either spelling.
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`release-check: ${error.message}`);
    process.exit(1);
  }
}
