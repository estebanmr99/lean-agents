// #759: three code paths must never read or act on the real HOME when the engine runs with --home <temp>.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectNode } from '../scripts/lib/doctor.mjs';
import { bunInstall } from '../scripts/lib/system.mjs';
import { localPluginFiles } from '../scripts/lib/adapters/opencode-v2.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-759-'));

// P1: cwd under a realpath of home (macOS /var -> /private/var) must stop at home, not walk past it.
// A package.json at realpath(home)/package.json is inside home, so the walk must never report it.
test('projectNode: stops at a home reached through the temp-dir realpath', () => {
  const home = tmp();
  const real = fs.realpathSync(home);
  if (real === home) return; // no symlinked temp dir on this host
  const pkg = path.join(real, 'package.json');
  fs.writeFileSync(pkg, JSON.stringify({ engines: { node: '>=22' } }));
  const fsx = { existsSync: (p) => path.resolve(p) === path.resolve(pkg), readFileSync: () => fs.readFileSync(pkg, 'utf8') };
  assert.equal(projectNode({ cwd: path.join(real, 'proj', 'sub'), home, nodeVersion: '24.1.0', fsx }), null);
});

test('projectNode: a cwd reached through a symlinked home stops at home', () => {
  const home = tmp();
  const link = path.join(tmp(), 'home-link');
  fs.symlinkSync(home, link, 'dir');
  // realpath(link) is home: a package.json read at the resolved home is inside home, so the walk must not report it.
  const pkg = path.join(fs.realpathSync(home), 'package.json');
  fs.writeFileSync(pkg, JSON.stringify({ engines: { node: '>=22' } }));
  const fsx = { existsSync: (p) => path.resolve(p) === path.resolve(pkg), readFileSync: () => fs.readFileSync(pkg, 'utf8') };
  assert.equal(projectNode({ cwd: path.join(link, 'proj'), home, nodeVersion: '24.1.0', fsx }), null);
});

// P2: the Windows Bun undo script must name the `home` argument, never os.homedir().
test('bun undo script targets the home argument, not os.homedir()', () => {
  const target = tmp();
  const home = path.join(target, 'target-home');
  for (const onPath of [true, false]) {
    const undo = bunInstall(home, target, 'win32', null, 'x64', { userPath: () => onPath }).undo;
    const script = undo.flat().filter((a) => typeof a === 'string' && /\.bun/.test(a)).join('\n');
    assert.ok(script.includes(JSON.stringify(path.join(home, '.bun'))), 'the script names the home argument');
    assert.ok(!script.includes(JSON.stringify(path.join(os.homedir(), '.bun'))), 'never the real home');
    assert.ok(!/os"?\)?\.homedir\(\)|require\(["']os["']\)/.test(script), 'no os.homedir() in the undo script');
    const run = undo.find((argv) => argv[0] === process.execPath);
    assert.doesNotThrow(() => new Function(run[run.indexOf('-e') + 1]), 'the undo script parses');
  }
});

// P2: `~` plugin entries resolve through the engine's home, not process.env.HOME.
test('localPluginFiles: a ~ plugin entry resolves under the engine home', () => {
  const home = tmp();
  const dir = path.join(home, 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const plugin = path.join(home, 'tui.js');
  fs.writeFileSync(plugin, 'export const api = {};');
  // A bare `~` entry is the home long form this adapter writes; the defaulted reader resolved it against process.env.HOME.
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ plugins: ['~'] }));
  const found = localPluginFiles(dir, { home });
  assert.deepEqual(found.map((f) => f.file), [plugin]);
});

test('localPluginFiles: no home argument never reads the real home for ~ entries', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ plugins: ['~/somebody-elses-tui'] }));
  assert.deepEqual(localPluginFiles(dir), [], 'a ~ entry without a home is skipped, not resolved against the real HOME');
});
