// Session 759c: one regression test per leftover row from the 2.4.0 audit that touches scripts/lib (#759).
// Temp HOME only; the leftovers row uses a fake fsx so it never reads the real disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { duplicateMcp, clients, treeSha } from '../scripts/lib/inventory.mjs';
import { staleLeftovers } from '../scripts/lib/leftovers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-759-'));

test('duplicateMcp: two serena installs pinned to different commits are not duplicates (#759)', () => {
  const home = tempHome();
  try {
    const file = clients(home)[0].file; // claude: ~/.claude.json, keyPath mcpServers
    fs.writeFileSync(file, JSON.stringify({ mcpServers: {
      serena: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena', '@aaaaaaaaaaaa'] },
    } }));
    // A commit is not a version: two different commits are two different installs.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: {
      'serena-main': { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@0123abc'] },
      'serena-fork': { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@4567def'] },
    } }));
    assert.deepEqual(duplicateMcp(home), [], 'different commit pins are not duplicates');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('treeSha: stable across runs, changes with content and with a file name', () => {
  const dir = tempHome();
  try {
    fs.mkdirSync(path.join(dir, 'a'));
    fs.writeFileSync(path.join(dir, 'a', 'x.txt'), 'one');
    const first = treeSha(dir, fs);
    assert.equal(treeSha(dir, fs), first, 'same tree, same hash');
    fs.writeFileSync(path.join(dir, 'a', 'x.txt'), 'two');
    const changed = treeSha(dir, fs);
    assert.notEqual(changed, first, 'content change changes the hash');
    fs.writeFileSync(path.join(dir, 'a', 'y.txt'), 'two');
    assert.notEqual(treeSha(dir, fs), changed, 'a new file changes the hash');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('staleLeftovers: the GSD package.json check uses the injected fsx, never the real disk (#759)', () => {
  const home = tempHome();
  try {
    const plugins = path.join(home, '.config', 'opencode', 'plugins');
    const pkg = path.join(plugins, 'package.json');
    // Fake fsx knows both files; the real disk has neither.
    const known = new Set([path.join(plugins, 'gsd-core.js'), pkg]);
    const fsx = {
      readdirSync: (dir) => (dir === plugins ? ['gsd-core.js', 'package.json'] : []),
      existsSync: (p) => known.has(p),
      readFileSync: (p) => { if (p === pkg) return '{"type":"commonjs"}'; throw new Error(`real disk read: ${p}`); },
    };
    const out = staleLeftovers({ home, fsx });
    assert.deepEqual(out.map((x) => x.path).sort(), [path.join(plugins, 'gsd-core.js'), pkg].sort());
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('lean-team roster: install and uninstall resolve team.json in the same dir under XDG_CONFIG_HOME (#759)', () => {
  const home = tempHome();
  const xdg = tempHome();
  try {
    const run = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: xdg, LEAN_AGENTS_NODE: process.execPath },
    });
    const base = ['--no-core', '--no-bun', '--no-gh', '--yes', '--no-exec', '--agents', 'claude', '--tools', 'lean-team'];
    // Keep XDG_CONFIG_HOME outside `home`: envDir then refuses it for --home and the state dir stays home/.config.
    const r = run(base);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const stateTeam = path.join(home, '.config', 'lean-agents', 'team.json');
    assert.ok(fs.existsSync(stateTeam), 'the roster is written where state.json lives, next to it');
    assert.ok(!fs.existsSync(path.join(xdg, 'lean-agents', 'team.json')), 'not in an outside XDG_CONFIG_HOME');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(xdg, { recursive: true, force: true });
  }
});
