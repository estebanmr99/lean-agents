// #868: a test that starts scripts/lean.mjs never hands the child the host env or the host Node folder.
// The rule is plain text matching on purpose: a file that references the engine and builds an env from process.env
// (spread, `env: process.env`, `env = process.env`, Object.assign, `PATH: process.env.PATH`) or puts process.execPath's
// folder on PATH fails, and so does one that spawns without importing the helper,
// whatever the spawn's flags. Such a file takes its env from tests/helpers/hermetic.mjs.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const RULES = [
  ['spreads process.env', /\.\.\.\s*process\.env\b(?![.[])/],
  ['passes process.env as env', /\benv\s*[:=]\s*process\.env\b(?![.[])/],
  ['copies process.env with Object.assign', /Object\.assign\(\s*[^,()]+,[^)]*\bprocess\.env\b(?![.[])/],
  ['passes the host PATH', /\bPATH\s*:[^\n]*process\.env\.PATH\b/],
  ['puts the Node folder on PATH', /dirname\(\s*process\.execPath\s*\)/],
];

// True when the file runs the engine, directly or through one of its helpers.
function referencesEngine(text) {
  if (/lean\.mjs/.test(text)) return true;
  for (const m of text.matchAll(/from\s+'\.\/helpers\/([\w.-]+)\.mjs'/g)) {
    const helper = fs.readFileSync(path.join(ROOT, 'tests', 'helpers', `${m[1]}.mjs`), 'utf8');
    if (/lean\.mjs/.test(helper)) return true;
  }
  return false;
}

// The names of the rules `text` breaks.
function offenses(text) {
  return RULES.filter(([, re]) => re.test(text)).map(([name]) => name);
}

test('the rule catches every way to hand a child the host env', () => {
  const bad = [
    '{ ...process.env, HOME: h }',
    '{ env: process.env }',
    'function lean(h, a, env = process.env) {}',
    'Object.assign({}, process.env, { A: 1 })',
    'PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}`',
    '{ PATH: process.env.PATH, HOME: h }',
    'PATH: `${bin}${path.delimiter}${process.env.PATH}`',
  ];
  for (const text of bad) assert.notEqual(offenses(text).length, 0, `not caught: ${text}`);
  const good = ['{ PATHEXT: process.env.PATHEXT }', 'Object.assign(process.env, saved)', 'hermeticEnv(home, { HOME: h })'];
  for (const text of good) assert.deepEqual(offenses(text), [], `false positive: ${text}`);
});

test('no test that references the engine builds its env from process.env (#868)', () => {
  const bad = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'tests')).filter((n) => n.endsWith('.test.mjs') && n !== 'hermetic-exec-only.test.mjs')) {
    const text = fs.readFileSync(path.join(ROOT, 'tests', file), 'utf8');
    const names = offenses(text);
    if (/\b(?:spawnSync|spawn|execFileSync|execFile|execSync)\s*\(/.test(text) && !/from '\.\/helpers\/hermetic\.mjs'/.test(text)) names.push('spawns without hermeticEnv (inherits process.env)');
    if (referencesEngine(text) && names.length) bad.push(`${file}: ${names.join(', ')}`);
  }
  assert.deepEqual(bad, [], 'take the env from tests/helpers/hermetic.mjs instead:\n' + bad.join('\n'));
});

test('hermeticEnv puts a node shim on PATH and keeps everything inside root', { skip: process.platform === 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-hermetic-'));
  const env = hermeticEnv(root, { PATH: '/nonexistent-stub' });
  const r = spawnSync('/bin/sh', ['-c', 'command -v node'], { env, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), path.join(root, '.hermetic', 'bin', 'node'));
  assert.ok(env.PATH.startsWith('/nonexistent-stub' + path.delimiter));
  assert.ok(!env.PATH.split(path.delimiter).includes(path.dirname(process.execPath)));
  fs.rmSync(root, { recursive: true, force: true });
  assert.ok(!fs.existsSync(`${root}-hermetic`));
});
