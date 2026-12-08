// User files change only through the fsops action kinds (file, json, block), so --uninstall can undo them (#305 S1).
// Adapters return { actions, commands } and never write. Every other direct write or delete is counted per file:
// a new one fails here until it goes through fsops, or is added below with the reason it cannot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = /\b(?:fs|fsx)\.(?:writeFileSync|appendFileSync|renameSync|rmSync|unlinkSync|copyFileSync|cpSync|symlinkSync)\(|\b(?:fs|fsx)\.openSync\([^)]*,\s*[\x27"][wa][^\x27"]*[\x27"]|require\('fs'\)/g;

const ALLOWED = {
  'scripts/lib/fsops.mjs': 15, // the action kinds themselves, plus retireOwned (#593), writePrivateAtomic's temp file (#748, openSync 'wx' since #759), and undo removing an Orca skill copy whose digest matches (#728); the merge of #759/#728 resolved this to 14 while the file had 15 // the action kinds themselves, plus retireOwned (#593: removes a marked file an older release wrote), plus writePrivateAtomic writing and cleaning up its temp file (#748, openSync 'wx' counted since #759), plus undo removing an Orca skill copy whose digest still matches (#728)
  'scripts/lean.mjs': 5, // --uninstall archives state.json and removes the step logs dir and summary.html (its own state dir); --remove-tools reverts one tool's edits in a shared JSON file (revertJsonEdits); its own log fd open 'a' (#759)
  'scripts/lib/adapters/opencode-v2.mjs': 1, // inside the i-have-adhd vendor undo script, guarded by unsafe()
  'scripts/lib/parallel.mjs': 8, // its own worker state, logs (open 'a' counted since #759) and a failed-spawn status under the lean-agents state dir
  'scripts/lib/system.mjs': 2, // inside the Bun undo script, plus its own log fd open 'a+' (#759)
  'scripts/lib/verify-sha256.mjs': 1, // deletes a download that fails its sha256
  'scripts/lib/verify-commit.mjs': 1, // its own temp clone
  'scripts/lib/opencode1-legacy.mjs': 2, // removes the v1.2 copied binary, its marked shims (and empty folders) inside <data>/lean-agents/opencode1 only; not an fsops record (#720)
};

function files(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? files(rel) : rel.endsWith('.mjs') ? [rel] : [];
  });
}

test('install and undo code writes user files only through the fsops action kinds (#305)', () => {
  const found = {};
  for (const f of ['scripts/lean.mjs', 'scripts/adhd-skill.mjs', ...files('scripts/lib')]) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const n = (text.match(WRITE) ?? []).length;
    if (n) found[f] = n;
  }
  const hint = 'use a file, json or block action from scripts/lib/fsops.mjs; if it cannot be one, update ALLOWED with the reason';
  for (const [f, n] of Object.entries(found)) assert.ok(n <= (ALLOWED[f] ?? 0), `${f}: ${n} direct write or delete calls, ${ALLOWED[f] ?? 0} allowed: ${hint}`);
  for (const [f, n] of Object.entries(ALLOWED)) assert.equal(found[f] ?? 0, n, `${f}: now ${found[f] ?? 0}, lower ALLOWED to match`);
});
