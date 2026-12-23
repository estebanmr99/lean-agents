// Session 759c: one regression test per leftover row from the 2.4.0 audit that touches scripts/lib (#759).
// Temp HOME only; the leftovers row uses a fake fsx so it never reads the real disk.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { duplicateMcp, clients, treeSha } from '../scripts/lib/inventory.mjs';
import { staleLeftovers } from '../scripts/lib/leftovers.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-759-'));

test('duplicateMcp: a version or dist-tag suffix is ignored, a git ref is kept (#759)', () => {
  const home = tempHome();
  try {
    const file = clients(home)[0].file; // claude: ~/.claude.json, keyPath mcpServers
    const write = (servers) => fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }));
    // A version or tag is not part of the server identity: two versions of one package are one server.
    write({ one: { command: 'npx', args: ['-y', 'foo@1.2.3-rc.1'] }, two: { command: 'npx', args: ['-y', 'foo@1.2.4'] } });
    assert.deepEqual(duplicateMcp(home).map((d) => d.names), [['one', 'two']], 'prerelease and release are one package');
    write({ one: { command: 'npx', args: ['-y', 'foo@stable'] }, two: { command: 'npx', args: ['-y', 'foo@1.0.0'] } });
    assert.deepEqual(duplicateMcp(home).map((d) => d.names), [['one', 'two']], 'a dist-tag is a version');
    // A git ref (or bare URL) is part of the identity: the same URL twice is one server, different refs are not.
    write({ a: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@0123abc'] }, b: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@0123abc'] } });
    assert.deepEqual(duplicateMcp(home).map((d) => d.names), [['a', 'b']], 'the same git URL is one server');
    write({ main: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@0123abc'] }, fork: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@4567def'] } });
    assert.deepEqual(duplicateMcp(home), [], 'different commit pins are not duplicates');
    // A bare leading-@ name is the whole name, not a version: `@foo` and `@foo@1.0.0` are one package.
    write({ foo: { command: 'npx', args: ['-y', '@foo'] }, pinned: { command: 'npx', args: ['-y', '@foo@1.0.0'] } });
    assert.deepEqual(duplicateMcp(home).map((d) => d.names), [['foo', 'pinned']], 'a bare @name keeps its name');
    // An all-digit ref is still a git ref: different refs are different installs.
    write({ a: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@1234567'] }, b: { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena@7654321'] } });
    assert.deepEqual(duplicateMcp(home), [], 'different all-digit git refs are not duplicates');
    // A scoped package keeps its name: two versions of it are one server.
    write({ one: { command: 'npx', args: ['-y', '@scope/pkg@1.0.0'] }, two: { command: 'npx', args: ['-y', '@scope/pkg@2.0.0'] } });
    assert.deepEqual(duplicateMcp(home).map((d) => d.names), [['one', 'two']], 'two versions of a scoped package are one package');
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
      env: hermeticEnv(home, { XDG_CONFIG_HOME: xdg, LEAN_AGENTS_NODE: process.execPath }),
    });
    const base = ['--no-core', '--no-bun', '--no-gh', '--yes', '--no-exec', '--agents', 'claude', '--tools', 'lean-team'];
    // envDir accepts an outside XDG_CONFIG_HOME here (HOME=home makes it the real home), so configHome would put the
    // roster outside `home`; the roster must use home/.config/lean-agents, the same base as stateDir.
    const r = run(base);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const stateTeam = path.join(home, '.config', 'lean-agents', 'team.json');
    assert.ok(fs.existsSync(stateTeam), 'the roster is written where state.json lives, next to it');
    assert.ok(!fs.existsSync(path.join(xdg, 'lean-agents', 'team.json')), 'not in an outside XDG_CONFIG_HOME');
    const u = run(['--uninstall', '--yes', '--no-exec']);
    assert.equal(u.status, 0, u.stderr || u.stdout);
    assert.ok(!fs.existsSync(stateTeam), '--uninstall removes the roster it wrote');
    assert.ok(!fs.existsSync(path.join(xdg, 'lean-agents', 'team.json')), 'and leaves nothing in the outside XDG dir');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(xdg, { recursive: true, force: true });
  }
});
