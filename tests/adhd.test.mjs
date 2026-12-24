// adhdSkillFiles finds the skill where skills 1.7 (~/.agents) and 1.8 (~/.gemini/config) install it.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { adhdSkillFiles } from '../scripts/lib/adhd.mjs';

const put = (home, ...rel) => {
  const f = path.join(home, ...rel, 'i-have-adhd', 'SKILL.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '---\nname: i-have-adhd\ndisable-model-invocation: true\n---\nKeep this text.\n');
  return f;
};
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-adhd-'));
const script = path.resolve('scripts/adhd-skill.mjs');
const run = (home, mode) => spawnSync(process.execPath, [script, mode, home], {
  encoding: 'utf8',
  env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') },
});

test('adhdSkillFiles finds the skills 1.7 layout', () => {
  const home = temp();
  assert.deepEqual(adhdSkillFiles(home), []);
  const f = put(home, '.agents', 'skills');
  assert.deepEqual(adhdSkillFiles(home), [f]);
});

test('adhdSkillFiles finds the skills 1.8 Antigravity layout', () => {
  const home = temp();
  const f = put(home, '.gemini', 'config', 'skills');
  assert.deepEqual(adhdSkillFiles(home), [f]);
});

test('adhdSkillFiles returns every layout that exists', () => {
  const home = temp();
  const a = put(home, '.agents', 'skills');
  const g = put(home, '.gemini', 'config', 'skills');
  assert.deepEqual(adhdSkillFiles(home), [a, g]);
});

test('i-have-adhd changes are backed up and restored byte-for-byte', () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  assert.equal(run(home, 'on').status, 0);
  assert.match(fs.readFileSync(f, 'utf8'), /disable-model-invocation: false/);
  assert.equal(run(home, 'off').status, 0);
  assert.equal(fs.readFileSync(f, 'utf8'), '---\nname: i-have-adhd\ndisable-model-invocation: true\n---\nKeep this text.\n');
});

test('i-have-adhd undo preserves a skill file edited after install', () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  assert.equal(run(home, 'on').status, 0);
  fs.appendFileSync(f, 'User addition.\n');
  assert.equal(run(home, 'off').status, 0);
  assert.match(fs.readFileSync(f, 'utf8'), /User addition\./);
  assert.match(fs.readFileSync(f, 'utf8'), /disable-model-invocation: true/);
  assert.equal(fs.readdirSync(path.join(home, '.config', 'lean-agents', 'backups')).length, 0);
});

test('i-have-adhd does not change a pre-existing false setting', () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('disable-model-invocation: true', 'disable-model-invocation: false'));
  assert.equal(run(home, 'on').status, 0);
  assert.equal(run(home, 'off').status, 0);
  assert.match(fs.readFileSync(f, 'utf8'), /disable-model-invocation: false/);
  assert.equal(run(home, 'off').status, 0);
  assert.match(fs.readFileSync(f, 'utf8'), /disable-model-invocation: false/);
});

test('legacy i-have-adhd undo restores the upstream default without a journal', () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('disable-model-invocation: true', 'disable-model-invocation: false'));
  assert.equal(run(home, 'off').status, 0);
  assert.match(fs.readFileSync(f, 'utf8'), /disable-model-invocation: true/);
});

test('i-have-adhd reports a missing invocation field without changing the skill', () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  fs.writeFileSync(f, '---\nname: i-have-adhd\n---\nKeep this text.\n');
  const before = fs.readFileSync(f, 'utf8');
  assert.notEqual(run(home, 'on').status, 0);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
});

test('i-have-adhd keeps the config directory permissions unchanged', { skip: process.platform === 'win32' }, () => {
  const home = temp();
  const config = path.join(home, '.config');
  fs.mkdirSync(config);
  fs.chmodSync(config, 0o755);
  put(home, '.agents', 'skills');
  assert.equal(run(home, 'on').status, 0);
  assert.equal(fs.statSync(config).mode & 0o777, 0o755);
});

test('i-have-adhd refuses a dangling journal symlink before changing the skill', { skip: process.platform === 'win32' }, () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  const stateDir = path.join(home, '.config', 'lean-agents');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.symlinkSync(path.join(stateDir, 'missing.json'), path.join(stateDir, 'adhd-skill-files.json'));
  const before = fs.readFileSync(f, 'utf8');
  assert.notEqual(run(home, 'on').status, 0);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
});

test('i-have-adhd skips an old cached skill copy without the managed field', () => {
  const home = temp();
  const old = path.join(home, '.claude', 'plugins', 'cache', 'i-have-adhd', 'i-have-adhd', '1.0', 'skills', 'i-have-adhd', 'SKILL.md');
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, '---\nname: i-have-adhd\n---\nOld copy.\n');
  const current = put(home, '.agents', 'skills');
  assert.equal(run(home, 'on').status, 0);
  assert.equal(fs.readFileSync(old, 'utf8'), '---\nname: i-have-adhd\n---\nOld copy.\n');
  assert.match(fs.readFileSync(current, 'utf8'), /disable-model-invocation: false/);
});

test('i-have-adhd keeps its journal when an installed skill path becomes a symlink', { skip: process.platform === 'win32' }, () => {
  const home = temp();
  const f = put(home, '.agents', 'skills');
  assert.equal(run(home, 'on').status, 0);
  const target = path.join(home, 'user-skill.md');
  fs.writeFileSync(target, 'User-owned skill.\n');
  fs.rmSync(f);
  fs.symlinkSync(target, f);
  assert.notEqual(run(home, 'off').status, 0);
  assert.equal(fs.existsSync(path.join(home, '.config', 'lean-agents', 'adhd-skill-files.json')), true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'User-owned skill.\n');
});
