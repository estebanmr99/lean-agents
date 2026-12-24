// Undo scope (#157): Bun undo keeps what the user put in ~/.bun and refuses a hand-edited dir outside ~/.bun.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bunInstall } from '../scripts/lib/system.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-undo-scope-')));
const touch = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x'); };
const runUndo = (argv, home) => spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') } });

const bunUndo = (home) => bunInstall(home, path.join(home, 'state'), 'win32', null, 'x64').undo[0];

test('Bun undo (win32) removes only the binary and keeps the user\'s ~/.bun content', () => {
  const home = tmp();
  touch(path.join(home, '.bun', 'bin', 'bun.exe'));
  touch(path.join(home, '.bun', 'install', 'cache', 'x'));
  assert.equal(runUndo(bunUndo(home), home).status, 0);
  assert.ok(!fs.existsSync(path.join(home, '.bun', 'bin')));
  assert.ok(fs.existsSync(path.join(home, '.bun', 'install', 'cache', 'x')));
});

test('Bun undo (win32) removes the dirs it created once they are empty', () => {
  const home = tmp();
  touch(path.join(home, '.bun', 'bin', 'bun.exe'));
  assert.equal(runUndo(bunUndo(home), home).status, 0);
  assert.ok(!fs.existsSync(path.join(home, '.bun')));
});

test('Bun undo refuses a hand-edited dir that is not ~/.bun', () => {
  const home = tmp();
  const outside = tmp();
  touch(path.join(outside, 'bin', 'bun.exe'));
  const argv = bunUndo(home).slice(0, -1).concat(outside);
  assert.notEqual(runUndo(argv, home).status, 0);
  assert.ok(fs.existsSync(path.join(outside, 'bin', 'bun.exe')));
});
