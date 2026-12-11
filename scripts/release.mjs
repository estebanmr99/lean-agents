#!/usr/bin/env node
// Builds dist/notes.md, the source archives, the npm tarball and SHA256SUMS for a release. Used by release.yml and CI.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function diffPins(prev, next) {
  const before = prev?.pins ?? {};
  const after = next?.pins ?? {};
  const rows = [];
  for (const [k, v] of Object.entries(after)) {
    const old = before[k]?.version ?? null;
    if (old !== v.version) rows.push({ key: k, from: old, to: v.version });
  }
  return rows;
}

function toolVersionsTable(rows) {
  if (!rows.length) return '';
  return ['| Tool | Before | After |', '| --- | --- | --- |', ...rows.map((r) => `| \`${r.key}\` | ${r.from ?? '—'} | ${r.to} |`)].join('\n');
}

export function releaseNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## ['));
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim();
}

const nums = (v) => v.replace(/^v/, '').split('-')[0].split('.').map(Number);

// Highest `v<x.y.z>` tag below `version`, or null (first release, or a shallow clone without tags).
export function previousTag(tags, version) {
  const cmp = (a, b) => { const x = nums(a), y = nums(b); return (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]); };
  return tags.filter((t) => /^v\d+\.\d+\.\d+$/.test(t) && cmp(t, version) < 0).sort(cmp).pop() ?? null;
}

// "Tool versions" section from the parsed pins at the previous tag: '' when there is no earlier pins file or nothing changed.
// The shallow sentinel is read here, before diffPins, or every pin would look new.
export function toolVersionsSection(prevPins, nextPins) {
  if (prevPins === SHALLOW_MARK) return `## Tool versions\n\n${SHALLOW_NOTE}`;
  if (prevPins == null) return ''; // no earlier pins file: nothing to compare against
  const table = toolVersionsTable(diffPins(prevPins, nextPins));
  return table ? `## Tool versions\n\n${table}` : '';
}

// A shallow checkout has no tags, so the table cannot be built: notes.md says so instead of dropping it silently.
export const SHALLOW_NOTE = 'Tool versions are not listed: this checkout has no release tags (a shallow clone), so there is no earlier core/pins.json to compare.';

// The complete notes.md text: the changelog section, then the tool-version table, the shallow-clone note, or nothing when no
// earlier pins exist. `prev` is the pins at the previous tag, null when there is none, or SHALLOW_MARK.
export const SHALLOW_MARK = Symbol('shallow');
export function notesMarkdown(changelog, version, prev, nextPins) {
  const section = toolVersionsSection(prev, nextPins);
  return `${[releaseNotes(changelog, version), section].filter(Boolean).join('\n\n')}\n`;
}

// A shallow checkout of the tag itself still lists that tag, so `git show <sha>:core/pins.json` can fail there while
// `--is-shallow-repository` says true: both mean the same thing as no tags at all.
export function pinsAtPreviousTag(version, git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) {
  let tags;
  try { tags = git(['tag', '--list', 'v*']).split('\n'); } catch (e) { console.log(`note: no tool-version table: git has no tags here (${e.code ?? e.message})`); return null; }
  const shallow = () => { try { return git(['rev-parse', '--is-shallow-repository']).trim() === 'true'; } catch { return false; } };
  const tag = previousTag(tags, version);
  // No semver tags at all: a shallow clone explains it, a full clone simply has none (first release).
  if (!tag && !tags.some((t) => /^v\d+\.\d+\.\d+$/.test(t))) {
    if (!shallow()) { console.log('note: no tool-version table: this checkout has no release tags'); return null; }
    console.log('note: no tool-version table: this checkout has no release tags (a shallow clone); the notes.md says so');
    return SHALLOW_MARK;
  }
  try {
    return tag ? JSON.parse(git(['show', `${tag}:core/pins.json`])) : shallow() ? SHALLOW_MARK : null;
  } catch { return shallow() ? SHALLOW_MARK : null; } // shallow: the tag has no earlier pins here; otherwise a tag from before core/pins.json existed
}

// Needs `npm ci --omit=dev` first: the tarball bundles node_modules.
export function packDist(dist, version) {
  const name = `lean-agents-${version}`;
  execFileSync('npm', ['pack', '--pack-destination', dist, '--silent'], { cwd: ROOT });
  for (const f of ['install.sh', 'install.ps1']) fs.copyFileSync(path.join(ROOT, f), path.join(dist, f));
  const files = [`${name}.tgz`, `${name}.tar.gz`, `${name}.zip`, 'install.sh', 'install.ps1'];
  const sums = files.map((f) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, f))).digest('hex')}  ${f}\n`);
  fs.writeFileSync(path.join(dist, 'SHA256SUMS'), sums.join(''));
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  if (version !== current) throw new Error(`version ${version} does not match package.json ${current}`);
  const releasePins = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'pins.json'), 'utf8')).pins;
  for (const skill of ['lean-update', 'setup-doctor', 'clean-slate', 'lean-team']) {
    const pinned = releasePins[skill]?.version;
    if (pinned !== `v${version}`) throw new Error(`core/pins.json ${skill} is ${pinned}, expected v${version}`);
  }
  const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  if (!releaseNotes(changelog, version)) throw new Error(`CHANGELOG.md has no notes for ${version}`);
  const dist = path.join(ROOT, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const nextPins = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'pins.json'), 'utf8'));
  fs.writeFileSync(path.join(dist, 'notes.md'), notesMarkdown(changelog, version, pinsAtPreviousTag(version), nextPins));
  const name = `lean-agents-${version}`;
  for (const ext of ['tar.gz', 'zip']) {
    execFileSync('git', ['archive', '--format', ext, '--prefix', `${name}/`, '-o', path.join(dist, `${name}.${ext}`), 'HEAD'], { cwd: ROOT });
  }
  const packed = packDist(dist, version);
  console.log(`dist: notes.md, SHA256SUMS, ${packed.join(', ')}`);
}
