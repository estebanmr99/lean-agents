// Antigravity: agy found outside PATH (#211) and user skills kept on undo (#148). Temp HOME, no real agy.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyCandidates, findAgy, version } from '../scripts/lib/system.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-agy-'));
const quietly = async (fn) => { const log = console.log; const out = []; console.log = (...a) => out.push(a.join(' ')); try { await fn(); } finally { console.log = log; } return out.join('\n'); };

test('agy candidates: install.sh folder on POSIX, install.ps1 and #211 folders on Windows', () => {
  assert.deepEqual(agyCandidates('/h', 'linux', {}), ['/h/.local/bin/agy']);
  assert.deepEqual(agyCandidates('C:\\u', 'win32', { LOCALAPPDATA: 'C:\\u\\AppData\\Local' }), ['C:\\u\\AppData\\Local\\agy\\bin\\agy.exe', 'C:\\u\\.gemini\\bin\\agy.exe']);
  assert.deepEqual(agyCandidates('C:\\u', 'win32', {}), ['C:\\u\\.gemini\\bin\\agy.exe']);
});

// A shell script cannot be the fake on Windows; the pure test above covers the paths there.
test('a fake agy outside PATH is found and its version read; absent is missing', { skip: process.platform === 'win32' && 'POSIX shell script fake' }, () => {
  const home = tmp();
  // An empty temp folder as PATH, set in process.env because which() reads it: a host agy must not decide this test.
  const oldPath = process.env.PATH;
  process.env.PATH = tmp();
  try {
    assert.equal(findAgy(home, 'linux', {}), null);
    const agy = agyCandidates(home, 'linux', {})[0];
    fs.mkdirSync(path.dirname(agy), { recursive: true });
    fs.writeFileSync(agy, '#!/bin/sh\necho "agy 1.5.9"\n', { mode: 0o755 });
    assert.equal(findAgy(home, 'linux', {}), agy);
    assert.equal(version(agy), '1.5.9');
  } finally { process.env.PATH = oldPath; }
});

const adapt = (home, prior = []) => antigravityAdapter({ home, core: { agents: [] }, profile: null, opts: { tools: ['caveman'], prior }, rules: '' });
const skillDir = (home, n) => { const d = path.join(home, '.gemini', 'config', 'skills', n); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), 'mine'); };

test('an unmarked user skill with a managed name is neither installed over nor removed on undo', async () => {
  const home = tmp();
  skillDir(home, 'caveman');
  let commands;
  const out = await quietly(() => { commands = adapt(home).commands; });
  assert.match(out, /Kept your existing Antigravity skill "caveman"/);
  const caveman = commands.find((c) => c.desc.startsWith('Caveman'));
  assert.ok(!caveman.undo[0].includes('caveman'), 'user skill not undone');
  assert.ok(caveman.undo[0].includes('caveman-stats'), 'managed skills still undone');
});

test('a skill recorded in state.json from an earlier run stays managed', async () => {
  const home = tmp();
  skillDir(home, 'caveman');
  const prior = [{ desc: 'Caveman skills for Antigravity', undo: [['npx', 'remove', 'caveman', 'caveman-compress']] }];
  const caveman = adapt(home, prior).commands.find((c) => c.desc.startsWith('Caveman'));
  assert.ok(caveman.undo[0].includes('caveman'));
});

// #229: opts.prior unset (first run) and set (re-run) decide who owns an existing ~/.gemini/config/skills/caveman.
test('opts.prior unset keeps an unmarked caveman folder out of run and undo; prior set installs and removes it', async () => {
  const home = tmp();
  skillDir(home, 'caveman');
  const plan = (prior) => antigravityAdapter({ home, core: { agents: [] }, profile: null, opts: { tools: ['caveman'], ...(prior && { prior }) }, rules: '' }).commands.find((c) => c.desc.startsWith('Caveman'));
  let kept;
  const out = await quietly(() => { kept = plan(undefined); });
  assert.match(out, /Kept your existing Antigravity skill "caveman"/);
  for (const argv of [...kept.run, ...kept.undo]) {
    assert.ok(!argv.includes('caveman'), `${argv.join(' ')} names the kept skill`);
    assert.ok(argv.includes('caveman-compress') && argv.includes('caveman-stats'));
  }
  const prior = [{ desc: 'Caveman skills for Antigravity', undo: [['npx', 'remove', 'caveman', 'caveman-compress', 'caveman-stats']] }];
  const ours = plan(prior);
  for (const argv of [...ours.run, ...ours.undo]) assert.ok(argv.includes('caveman'));
});
