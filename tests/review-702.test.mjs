// Review fixes for PR #702 (2.1.1 update flow): uninstall keeps noRestore, retired JSON hashes stay in step, and
// context-mode / bun PATH ownership is judged on the right Node and state.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, plan, undo, retireOwned, refreshUndo, sha, OWNED_MARK } from '../scripts/lib/fsops.mjs';
import { isSameStep, PINS } from '../scripts/lib/pins.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { bunInstall } from '../scripts/lib/system.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-702-')));

// 1. (P0) An untouched rerun that inherits an entry with noRestore must keep noRestore, so --uninstall never
// restores the pre-upgrade backup over the upgraded file.
function upgradeThenRerun(rerun) {
  const home = tmp();
  const file = path.join(home, 'f.md');
  const backups = path.join(home, 'backups');
  const v1 = `${OWNED_MARK}\nv1\n`;
  const v2 = `${OWNED_MARK}\nv2\n`;
  const v3 = `${OWNED_MARK}\nv3\n`;
  const userText = `${OWNED_MARK}\nv1\nmy edit\n`;
  const entries = [];
  entries.push(...apply(plan([{ kind: 'file', path: file, content: v1 }], [home]), backups, home, [home], []));
  fs.writeFileSync(file, userText);
  // An upgrade of an edited file: apply() sets noRestore for a JSON upgrade; a file action is marked here by hand.
  const upgraded = apply(plan([{ kind: 'file', path: file, content: v2 }], [home], entries), backups, home, [home], []);
  upgraded[0].noRestore = true;
  entries.push(...upgraded);
  if (rerun) {
    // The file is lean's and untouched, but the new content differs, so the rerun writes and inherits the upgrade entry.
    const again = apply(plan([{ kind: 'file', path: file, content: v3 }], [home], entries), backups, home, [home], []);
    entries.push(...again);
  }
  return { home, file, userText, entries };
}

test('#702-1: an untouched rerun inherits noRestore, so uninstall does not restore the pre-upgrade backup', () => {
  const s = upgradeThenRerun(true);
  assert.equal(s.entries.at(-1).noRestore, true);
  const report = undo(s.entries, [s.home]);
  assert.equal(report.some(([k]) => k === 'restored'), false);
  assert.notEqual(fs.readFileSync(s.file, 'utf8'), s.userText);
});

test('#702-1: uninstall after create, edit, update and an untouched rerun matches the run without the rerun', () => {
  const base = upgradeThenRerun(false);
  const rerun = upgradeThenRerun(true);
  // The rerun adds an entry, so compare the outcomes, not the line count.
  const outcomes = (r) => [...new Set(r.map(([k]) => k))];
  assert.deepEqual(outcomes(undo(rerun.entries, [rerun.home])), outcomes(undo(base.entries, [base.home])));
});

// 2. (P1) retireOwned: every state entry for the rewritten settings file that matched the old text takes the new hash.
test('#702-2: retireOwned moves every sibling entry hash that matched the old text', () => {
  const home = tmp();
  const file = path.join(home, 'settings.json');
  const before = `{\n  "keep": 1,\n  "x": {\n    "code-mode": { "command": "lean" }\n  }\n}\n`;
  fs.writeFileSync(file, before);
  const edit = { path: ['x', 'code-mode'], value: { command: 'lean' }, previous: undefined, mode: 'set' };
  const entries = [
    { path: file, kind: 'json', created: false, backup: null, hash: sha(before), applied: [edit] },
    { path: file, kind: 'json', created: false, backup: null, hash: sha(before), applied: [edit] },
  ];
  const r = retireOwned(entries, ['code-mode.md'], [['x', 'code-mode']]);
  const now = fs.readFileSync(file, 'utf8');
  assert.notEqual(now, before);
  assert.deepEqual(r.touched, [file]);
  for (const e of r.files) assert.equal(e.hash, sha(now));
});

// 3a. (P1) A copy of context-mode already on this Node is replaced only for a record of this Node; another Node's record
// does not make the user's own copy lean's.
test('#702-3a: a step recorded under another Node does not claim a copy already installed on this Node', () => {
  assert.equal(isSameStep('install context-mode on Node 22.20.0', 'install context-mode on Node 24.15.0', true), false);
  assert.equal(isSameStep('install context-mode on Node 24.15.0', 'install context-mode on Node 24.15.0', true), true);
  // Not installed here yet: the other-Node record still counts as lean's (the existing #7 rule).
  assert.equal(isSameStep('install context-mode on Node 22.20.0', 'install context-mode on Node 24.15.0'), true);
});

// 3b. Characterization: the update path never runs the undo of a copy on another Node, so that record stays in state.
test('#702-3b: an older-Node command record survives refreshUndo while its copy stays installed', () => {
  const old = { desc: 'install context-mode on Node 22.20.0', ok: true, undo: [['node22', 'uninstall']], tool: 'context-mode' };
  assert.deepEqual(refreshUndo([old], [{ desc: 'install context-mode on Node 24.15.0', undo: [['node24', 'uninstall']] }]), [old]);
});

// 4. (P1) The doctor says "run --update" only for a copy lean-agents installed on this Node; a copy the user installed
// is theirs to update, since --update never touches it.
test('#702-4: doctor names who must update a context-mode behind its pin', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-702-doc-'));
  try {
    const nvm = path.join(home, '.nvm');
    fs.mkdirSync(nvm, { recursive: true });
    fs.writeFileSync(path.join(nvm, 'nvm.sh'), '');
    const pkg = path.join(nvm, 'versions', 'node', 'v22.20.0', 'lib', 'node_modules', 'context-mode');
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.0.1' }));
    const pin = PINS['context-mode'].version;
    const rowsFor = (commands) => {
      const state = { version: '0', commands, files: [], toolNode: { version: '22.20.0' }, pins: { 'context-mode': pin },
        options: { agents: ['claude'], tools: ['context-mode'], privacy: 'standard', network: preset('on') } };
      let out = '';
      const write = process.stdout.write;
      process.stdout.write = (s) => { out += s; return true; };
      try { doctor({ home, state, exec: false, json: true, env: { NVM_DIR: nvm }, platform: 'linux' }); } finally { process.stdout.write = write; }
      return JSON.parse(out).rows.find((r) => r.detail?.includes('context-mode 0.0.1'))?.detail;
    };
    // #839: the copy lean-agents installed is its own; --update (and --uninstall) move it.
    const lean = rowsFor([{ tool: 'context-mode', owner: 'lean', desc: 'install context-mode on Node 22.20.0', ok: true,
      undo: [[path.join(nvm, 'versions', 'node', 'v22.20.0', 'bin', 'npm'), 'uninstall', '-g', 'context-mode']] }]);
    assert.match(lean, /context-mode 0\.0\.1 is below the .* pin; --update reinstalls the copy lean-agents installed/);
    // A record 2.6.0 wrote does not own the copy: it is the user's to update.
    const own = rowsFor([{ desc: 'install context-mode on Node 22.20.0', ok: true, undo: [] }]);
    assert.match(own, /\(lean-agents does not own it: update it yourself\)$/);
    assert.doesNotMatch(own, /run --update/);
    const none = rowsFor([]);
    assert.match(none, /\(lean-agents does not own it: update it yourself\)$/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// 5. (P1) A rerun after bun.exe was deleted, with lean-agents' PATH entry still there, keeps the PATH removal the earlier
// run recorded: lean-agents added that entry, so its undo must still take it out.
test('#702-5: bun undo keeps the PATH removal lean-agents recorded when the entry is still on the user PATH', () => {
  const dir = tmp();
  const removePath = bunInstall(dir, dir, 'win32', null, 'x64', { userPath: () => false }).undo[1];
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ commands: [{ tool: 'bun', desc: 'install bun', ok: true, undo: [['rm'], removePath] }] }));
  const undo = bunInstall(dir, dir, 'win32', null, 'x64', { userPath: () => true }).undo;
  assert.equal(undo.length, 2);
  assert.deepEqual(undo[1], removePath);
});
