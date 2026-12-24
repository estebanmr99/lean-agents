// #526: a repo ignore hides only the marketplace source, and --update keeps a user-edited keepIfChanged value visible.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { managedUserHash, sha, userHash } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = path.join(ROOT, 'scripts', 'lean.mjs');
const SETUP = ['--no-exec', '--yes', '--agents', 'claude', '--tools', 'context-mode', '--privacy', 'standard', '--lang', 'en', '--profile', 'none'];

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const settings = path.join(home, '.claude', 'settings.json');
  const env = hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });
  const run = (...args) => spawnSync(process.execPath, [MAIN, '--home', home, ...args], { encoding: 'utf8', env });
  const inst = run(...SETUP);
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  const state = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const read = () => JSON.parse(fs.readFileSync(settings, 'utf8'));
  const write = (j) => fs.writeFileSync(settings, `${JSON.stringify(j, null, 2)}\n`);
  const row = () => run('--doctor', '--no-exec').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
  return { home, settings, run, state, read, write, row };
}

test('a repo ignore hides only the marketplace source, so an edit in the entry still shows (#526)', () => {
  const t = setup();
  const cfg = t.read();
  cfg.extraKnownMarketplaces['context-mode'].autoUpdate = false;
  t.write(cfg);
  assert.match(t.row(), /edited since install/, 'autoUpdate inside the ignored marketplace entry is a user edit');
});

test('--update does not bless a user key when the file is modified in the same run (#526)', () => {
  const t = setup();
  const cfg = t.read();
  cfg.myOwnKey = 1;
  delete cfg.model; // forces the planned JSON to `modify`
  t.write(cfg);
  const upd = t.run('--update', '--no-exec', '--yes');
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.match(t.row(), /edited since install/, 'the user key stays an edit after --update');
});

test('a source-only marketplace entry hashes exactly like the old whole-entry drop (#526)', () => {
  const t = setup();
  const st = t.state();
  const entry = st.files.find((f) => f.path === t.settings);
  const text = fs.readFileSync(t.settings, 'utf8');
  const noEntry = JSON.parse(text);
  delete noEntry.extraKnownMarketplaces['context-mode'];
  assert.equal(userHash(text, entry.ignore), userHash(JSON.stringify(noEntry), entry.ignore));
  assert.equal(managedUserHash(text, entry.ignore, [['model']]), managedUserHash(JSON.stringify(noEntry), entry.ignore, [['model']]));
  const old = JSON.parse(text);
  for (const ig of entry.ignore) {
    let o = old;
    for (const k of ig.path.slice(0, -1)) o = o && typeof o === 'object' ? o[k] : undefined;
    if (o && typeof o === 'object') delete o[ig.path.at(-1)];
  }
  entry.userHash = sha(JSON.stringify(old));
  fs.writeFileSync(path.join(t.home, '.config', 'lean-agents', 'state.json'), JSON.stringify(st));
  assert.doesNotMatch(t.row(), /edited since install/, 'a source-only entry from an older state still shows ok');
});

test('--update keeps a user-edited keepIfChanged value as an edit (#526)', () => {
  const t = setup();
  const ours = { type: 'command', command: 'node ours' };
  const st = t.state();
  st.files.find((f) => f.path === t.settings).applied.push({ path: ['statusLine'], value: ours, mode: 'setIfAbsent', keepIfChanged: true });
  fs.writeFileSync(path.join(t.home, '.config', 'lean-agents', 'state.json'), JSON.stringify(st));
  const cfg = t.read();
  cfg.statusLine = { type: 'command', command: 'node mine' };
  delete cfg.model; // forces the planned JSON to `modify`
  t.write(cfg);
  const upd = t.run('--update', '--no-exec', '--yes');
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.match(t.row(), /edited since install/, 'the kept statusLine stays an edit after --update');
});
