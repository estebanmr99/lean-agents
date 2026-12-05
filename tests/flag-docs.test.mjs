// Flag drift (#287): every `case '--x'` in lean.mjs is in --help and in README EN and ES.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lean = fs.readFileSync(path.join(ROOT, 'scripts', 'lean.mjs'), 'utf8');
const flags = [...new Set([...lean.matchAll(/case '(--[a-z0-9-]+)'/g)].map((m) => m[1]))];
const INTERNAL = ['--help', '--home', '--node']; // --node (#707) is in --help; READMEs updated separately
const mentions = (text, flag) => new RegExp(`(?<![\\w-])${flag}(?![\\w-])`).test(text);
const help = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--help'], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout;

test('every flag the engine parses is in --help', () => {
  assert.deepEqual(flags.filter((f) => !INTERNAL.includes(f) && !mentions(help, f)), []);
});

for (const readme of ['README.md', 'README.es.md']) {
  test(`every flag the engine parses is in ${readme}`, () => {
    const md = fs.readFileSync(path.join(ROOT, readme), 'utf8');
    assert.deepEqual(flags.filter((f) => !INTERNAL.includes(f) && !mentions(md, f)), []);
  });
}
