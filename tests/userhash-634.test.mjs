// #634: a marketplace source repinned to another ref is a user edit, so --doctor must not hide it.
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
import { managedUserHash, userHash } from '../scripts/lib/fsops.mjs';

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
  const read = () => JSON.parse(fs.readFileSync(settings, 'utf8'));
  const write = (j) => fs.writeFileSync(settings, `${JSON.stringify(j, null, 2)}\n`);
  const row = () => run('--doctor', '--no-exec').stdout.split('\n').find((l) => /^(ok|changed|error)\s+\S*\.claude[\\/]settings\.json/.test(l));
  return { read, write, row };
}

test('a marketplace source repinned to another ref is edited since install (#634)', () => {
  const t = setup();
  const cfg = t.read();
  cfg.extraKnownMarketplaces['context-mode'].source.ref = 'v0.0.1';
  t.write(cfg);
  assert.match(t.row(), /edited since install/, 'another ref is a user edit');
});

test('the pinned ref and an absent ref stay ignored (#634)', () => {
  const t = setup();
  assert.doesNotMatch(t.row(), /edited since install/, 'the installed pin is ours');
  const cfg = t.read();
  delete cfg.extraKnownMarketplaces['context-mode'].source.ref;
  t.write(cfg);
  assert.doesNotMatch(t.row(), /edited since install/, 'an absent ref is the old unpinned shape');
});

const sourceEntry = (ref) => {
  const source = { source: 'github', repo: 'o/r' };
  if (ref !== undefined) source.ref = ref;
  return { extraKnownMarketplaces: { m: { source } } };
};
const text = (ref) => JSON.stringify(sourceEntry(ref));
const single = [{ path: ['extraKnownMarketplaces', 'm'], repo: 'o/r', ref: 'v1' }];
const legacy = [{ path: ['extraKnownMarketplaces', 'm'], repo: 'o/r' }];
const two = [
  { path: ['extraKnownMarketplaces', 'm'], repo: 'o/r', ref: 'v1' },
  { path: ['extraKnownMarketplaces', 'm'], repo: 'o/r', ref: 'v2' },
];
const absent = userHash('{"extraKnownMarketplaces":{}}', single);

test('userHash drops the marketplace source only at the pinned or an absent ref (#634)', () => {
  assert.equal(userHash(text('v1'), single), absent);
  assert.equal(userHash(text(), single), absent);
  assert.notEqual(userHash(text('v2'), single), absent);

  const nullRef = [{ path: ['extraKnownMarketplaces', 'm'], repo: 'o/r', ref: null }];
  assert.equal(userHash(text(), nullRef), userHash('{"extraKnownMarketplaces":{}}', nullRef));
  assert.notEqual(userHash(text('v1'), nullRef), userHash(text(), nullRef));

  assert.equal(userHash(text('v2'), legacy), userHash(text('v1'), legacy), 'a legacy ignore without a ref keeps the old behaviour');
});

test('userHash matches any of several ignore entries on one path (#634)', () => {
  const base = userHash(text(), two);
  assert.equal(userHash(text('v1'), two), base);
  assert.equal(userHash(text('v2'), two), base);
  assert.notEqual(userHash(text('v3'), two), base);
});

test('managedUserHash sees a repinned marketplace source too (#634)', () => {
  const managed = [['model']];
  const data = (ref) => JSON.stringify({ ...sourceEntry(ref), model: 'opus' });
  assert.notEqual(managedUserHash(data('v2'), single, managed), managedUserHash(data('v1'), single, managed));
  assert.equal(managedUserHash(data('v1'), two, managed), managedUserHash(data(), two, managed));
  assert.equal(managedUserHash(data('v2'), two, managed), managedUserHash(data(), two, managed));
  assert.notEqual(managedUserHash(data('v3'), two, managed), managedUserHash(data(), two, managed));
});