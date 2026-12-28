// #759: three code paths must never read or act on the real HOME when the engine runs with --home <temp>.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectNode } from '../scripts/lib/doctor.mjs';
import { bunInstall } from '../scripts/lib/system.mjs';
import { localPluginFiles } from '../scripts/lib/adapters/opencode-v2.mjs';

const tmp = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-759-')));
  t?.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// P1: a cwd under home reached through a symlink to home must stop at home, not walk past it.
// path.dirname(realpath(home)) holds a package.json: old code read it and reported a project outside home.
test('projectNode: stops at home when the cwd reaches it through a symlink', (t) => {
  const base = tmp(t);
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify({ engines: { node: '>=22' } }));
  const link = path.join(base, 'home-link');
  fs.symlinkSync(home, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(projectNode({ cwd: path.join(link, 'proj', 'sub'), home, nodeVersion: '24.1.0' }), null);
});

// cwd === home: a package.json in home itself is not a project (LOW, #759).
test('projectNode: a package.json in home itself is not used', (t) => {
  const home = tmp(t);
  fs.writeFileSync(path.join(home, 'package.json'), JSON.stringify({ engines: { node: '>=22' } }));
  assert.equal(projectNode({ cwd: home, home, nodeVersion: '24.1.0' }), null);
  const sub = path.join(home, 'proj');
  fs.mkdirSync(sub);
  assert.equal(projectNode({ cwd: sub, home, nodeVersion: '24.1.0' }), null);
});

// P2: the Windows Bun undo script must name the `home` argument, never os.homedir().
test('bun undo script targets the home argument, not os.homedir()', (t) => {
  const target = tmp(t);
  const home = path.join(target, 'target-home');
  for (const onPath of [true, false]) {
    const undo = bunInstall(home, target, 'win32', null, 'x64', { userPath: () => onPath }).undo;
    const run = undo.find((argv) => argv[0] === process.execPath);
    const script = run[run.indexOf('-e') + 1];
    // p.join(<baked>, ".bun") names the home argument; the real home may not appear anywhere in it.
    assert.ok(script.includes(`p.join(${JSON.stringify(path.resolve(home))}, ".bun")`), 'the script names the home argument');
    assert.ok(!script.includes(JSON.stringify(path.join(os.homedir(), '.bun'))), 'never the real home');
    assert.ok(!/os"?\)?\.homedir\(\)|require\(["']os["']\)/.test(script), 'no os.homedir() in the undo script');
    assert.equal(run.at(-1), path.join(home, '.bun'), 'the guard still receives the target dir');
  }
});

// P2: `~` plugin entries resolve through the engine's home, not process.env.HOME.
test('localPluginFiles: a ~ plugin entry resolves under the engine home, not process.env.HOME', (t) => {
  const home = tmp(t);
  const envHome = tmp(t);
  const dir = path.join(home, 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const plugin = path.join(home, 'tui.js');
  fs.writeFileSync(plugin, 'export const api = {};');
  fs.writeFileSync(path.join(envHome, 'tui.js'), '// the wrong file');
  // A bare `~` entry is the home long form this adapter writes; the defaulted reader resolved it against process.env.HOME.
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ plugins: ['~'] }));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = envHome;
  process.env.USERPROFILE = envHome;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  assert.deepEqual(localPluginFiles(dir, { home }).map((f) => f.file), [plugin]);
});

test('localPluginFiles: no home argument never reads process.env.HOME for ~ entries', (t) => {
  const envHome = tmp(t);
  fs.writeFileSync(path.join(envHome, 'tui.js'), 'export const api = {};');
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ plugins: ['~'] }));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = envHome;
  process.env.USERPROFILE = envHome;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  // Old code read envHome/tui.js through the default; a home-less call must skip the entry instead.
  assert.deepEqual(localPluginFiles(dir), [], 'a ~ entry without a home is skipped, not resolved against process.env.HOME');
});
