// #699 / #12: a rerun that rewrites an unedited lean file must not leave it behind on --uninstall.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-699-'));
const engine = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, ...args], { encoding: 'utf8', env: hermeticEnv(tempRoot()) });
const install = (home) => {
  const r = engine(home, ['--no-exec', '--yes', '--agents', 'claude']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
};
const uninstall = (home) => engine(home, ['--uninstall', '--yes', '--no-exec']);
const PLANNER = (home) => path.join(home, '.claude', 'agents', 'planner.md');
const AGENTS = (home) => path.join(home, '.config', 'lean-agents', 'AGENTS.md');
const STATE = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(STATE(home), 'utf8'));
const writeState = (home, state) => fs.writeFileSync(STATE(home), JSON.stringify(state, null, 2));
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const plannerEntry = (state) => state.files.find((f) => f.path.endsWith(path.join('.claude', 'agents', 'planner.md')));

test('#12: a rerun that rewrites an unedited lean file leaves nothing behind', () => {
  const home = tmpHome();
  install(home);
  // Simulate the trial: an earlier lean-agents wrote planner.md with other text, so the next run rewrites it unedited.
  const older = `${fs.readFileSync(PLANNER(home), 'utf8')}\nolder lean-agents text\n`;
  fs.writeFileSync(PLANNER(home), older);
  const state = readState(home);
  plannerEntry(state).hash = sha(older);
  writeState(home, state);
  install(home);
  const r = uninstall(home);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(PLANNER(home)), false);
  assert.equal(fs.existsSync(AGENTS(home)), false);
  assert.doesNotMatch(r.stdout, /you edited it/);
});

test('#12: a 2.1.0-style state (newest entry bare, same hash) removes the lean file once, in one line', () => {
  const home = tmpHome();
  install(home);
  const state = readState(home);
  state.files.push({ ...plannerEntry(state), created: false, backup: null });
  writeState(home, state);
  const r = uninstall(home);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(PLANNER(home)), false);
  assert.doesNotMatch(r.stdout, /you edited it/);
  assert.equal(r.stdout.split('\n').filter((l) => l.includes('planner.md')).length, 1, r.stdout);
});

test('#12: a file the user edited after install is still left', () => {
  const home = tmpHome();
  install(home);
  fs.appendFileSync(PLANNER(home), '\nmy own note\n');
  const r = uninstall(home);
  assert.equal(fs.existsSync(PLANNER(home)), true);
  assert.match(r.stdout, /left \(you edited it\)/);
});
