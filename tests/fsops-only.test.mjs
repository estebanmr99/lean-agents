// User files change only through the fsops action kinds (file, json, block), so --uninstall can undo them (#305 S1).
// Adapters return { actions, commands } and never write. Every other direct write or delete is counted per file:
// a new one fails here until it goes through fsops, or is added below with the reason it cannot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = /\b(?:fs|fsx)\.(?:writeFileSync|appendFileSync|renameSync|rmSync|unlinkSync|copyFileSync|cpSync|symlinkSync)\(|require\('fs'\)/g;
// openSync with a write mode (w, a, +) writes too, and the list above never counts it (#760).
const OPEN_WRITE = /\b(?:fs|fsx)\.openSync\(\s*(?:[^,()]|\([^()]*\))*?,\s*['"][^'"]*?[wa+][^'"]*?['"]/g;

const ALLOWED = {
  'scripts/lib/fsops.mjs': 13, // the action kinds themselves, plus retireOwned (#593: removes a marked file an older release wrote), plus writePrivateAtomic writing and cleaning up its temp file (#748)
  'scripts/lean.mjs': 4, // --uninstall archives state.json and removes the step logs dir and summary.html (its own state dir); --remove-tools reverts one tool's edits in a shared JSON file (revertJsonEdits)
  'scripts/lib/adapters/opencode-v2.mjs': 1, // inside the i-have-adhd vendor undo script, guarded by unsafe()
  'scripts/lib/parallel.mjs': 7, // its own worker state, logs and a failed-spawn status under the lean-agents state dir
  'scripts/lib/system.mjs': 1, // inside the Bun undo script
  'scripts/lib/verify-sha256.mjs': 1, // deletes a download that fails its sha256
  'scripts/lib/verify-commit.mjs': 1, // its own temp clone
  'scripts/lib/opencode1-legacy.mjs': 2, // removes the v1.2 copied binary, its marked shims (and empty folders) inside <data>/lean-agents/opencode1 only; not an fsops record (#720)
};

// openSync calls whose mode writes and does not go through fsops, with the same reasons as ALLOWED.
const ALLOWED_OPEN = {
  'scripts/lib/fsops.mjs': 1, // writePrivateAtomic's temp file (same call as above)
  'scripts/lean.mjs': 1, // the --uninstall archive
  'scripts/lib/parallel.mjs': 1, // a worker's own log
  'scripts/lib/system.mjs': 1, // the Bun undo script appending its own shim
};

// An openSync mode is the second argument, on the same line; a string there with w, a or + writes.
const openWrites = (text) => (text.match(OPEN_WRITE) ?? []).length;


function files(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? files(rel) : rel.endsWith('.mjs') ? [rel] : [];
  });
}

test('install and undo code writes user files only through the fsops action kinds (#305)', () => {
  const found = {};
  const opened = {};
  for (const f of ['scripts/lean.mjs', 'scripts/adhd-skill.mjs', ...files('scripts/lib')]) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const n = (text.match(WRITE) ?? []).length;
    if (n) found[f] = n;
    const o = openWrites(text);
    if (o) opened[f] = o;
  }
  const hint = 'use a file, json or block action from scripts/lib/fsops.mjs; if it cannot be one, update ALLOWED with the reason';
  for (const [f, n] of Object.entries(found)) assert.ok(n <= (ALLOWED[f] ?? 0), `${f}: ${n} direct write or delete calls, ${ALLOWED[f] ?? 0} allowed: ${hint}`);
  for (const [f, n] of Object.entries(ALLOWED)) assert.equal(found[f] ?? 0, n, `${f}: now ${found[f] ?? 0}, lower ALLOWED to match`);
  for (const [f, n] of Object.entries(opened)) assert.ok(n <= (ALLOWED_OPEN[f] ?? 0), `${f}: ${n} openSync calls with a write mode, ${ALLOWED_OPEN[f] ?? 0} allowed: ${hint}`);
  for (const [f, n] of Object.entries(ALLOWED_OPEN)) assert.equal(opened[f] ?? 0, n, `${f}: now ${opened[f] ?? 0} openSync writes, lower ALLOWED_OPEN to match`);
});
