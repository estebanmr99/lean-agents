// #699 / #14: saved undo commands must still run after the package folder that installed them is gone (npx cache).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { remapUndo, refreshUndo } from '../scripts/lib/fsops.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const fixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-699-scripts-'));
  const scriptsDir = path.join(root, 'scripts');
  fs.mkdirSync(path.join(scriptsDir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(scriptsDir, 'adhd-skill.mjs'), '');
  fs.writeFileSync(path.join(scriptsDir, 'lib', 'fsops.mjs'), '');
  return scriptsDir;
};
const GONE = '/gone/lean-agents-old/scripts';

test('#14: a missing scripts/X.mjs argument points at this package when X exists here', () => {
  const scriptsDir = fixture();
  assert.deepEqual(
    remapUndo(['node', `${GONE}/adhd-skill.mjs`, 'off', '/home/u'], { scriptsDir }),
    ['node', path.join(scriptsDir, 'adhd-skill.mjs'), 'off', '/home/u'],
  );
});

test('#14: a missing scripts/lib/X.mjs argument points at this package lib folder', () => {
  const scriptsDir = fixture();
  assert.deepEqual(
    remapUndo(['node', `${GONE}/lib/fsops.mjs`], { scriptsDir }),
    ['node', path.join(scriptsDir, 'lib', 'fsops.mjs')],
  );
});

test('#14: a missing file that does not exist here is left as it is', () => {
  const scriptsDir = fixture();
  const argv = ['node', `${GONE}/gone.mjs`, 'off'];
  assert.deepEqual(remapUndo(argv, { scriptsDir }), argv);
});

test('#14: an existing file is left as it is', () => {
  const scriptsDir = fixture();
  const real = path.join(scriptsDir, 'adhd-skill.mjs');
  assert.deepEqual(remapUndo(['node', real], { scriptsDir }), ['node', real]);
});

test('#14: a missing absolute node binary runs as this node', () => {
  const scriptsDir = fixture();
  assert.deepEqual(remapUndo(['/gone/bin/node', '-v'], { scriptsDir, execPath: '/this/node' }), ['/this/node', '-v']);
  assert.deepEqual(remapUndo(['C:\\gone\\node.exe', '-v'], { scriptsDir, execPath: 'C:\\this\\node.exe' }), ['C:\\this\\node.exe', '-v']);
});

test('#14: a file: URL in an -e script is rebuilt for this package when the old file is missing', () => {
  const scriptsDir = fixture();
  const old = `${GONE}/lib/fsops.mjs`;
  const script = `await import(${JSON.stringify(pathToFileURL(old).href)})`;
  const code = remapUndo(['/this/node', '--input-type=module', '-e', script], { scriptsDir }).at(-1);
  assert.equal(code, `await import(${JSON.stringify(pathToFileURL(path.join(scriptsDir, 'lib', 'fsops.mjs')).href)})`);
});

test('#14: refreshUndo gives a skipped command the undo planned by this package, and keeps the rest', () => {
  const previous = [{ desc: 'a', undo: [['old']] }, { desc: 'b', undo: [['keep']] }];
  const planned = [{ desc: 'a', undo: [['new']] }];
  assert.deepEqual(refreshUndo(previous, planned), [{ desc: 'a', undo: [['new']] }, { desc: 'b', undo: [['keep']] }]);
});

test('#14: --uninstall runs a saved undo whose package folder is gone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-699-home-'));
  const stateDir = path.join(home, '.config', 'lean-agents');
  fs.mkdirSync(stateDir, { recursive: true });
  const undo = [process.execPath, '/gone/lean-agents-old/scripts/adhd-skill.mjs', 'off', home];
  fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({ version: '2.1.0', files: [], commands: [{ desc: 'Let agents load the i-have-adhd skill', ok: true, undo: [undo] }] }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--uninstall', '--yes'], { encoding: 'utf8', env: hermeticEnv(tempRoot()) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Uninstalled\./);
});
