// #769: the demo GIF render was cancelled because GitHub could not get it a macOS arm64 runner within 15 minutes.
// The job keeps macOS (the tapes show the macOS plan); a repository variable can move it to the x64 macOS runner, and a
// newer push replaces an older render.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'assets.yml'), 'utf8');

test('the GIF render runner comes from DEMO_GIFS_RUNNER, macos-latest when unset (#769)', () => {
  const runsOn = yml.match(/^ {4}runs-on: (.+)$/m)?.[1];
  assert.equal(runsOn, "${{ vars.DEMO_GIFS_RUNNER || 'macos-latest' }}");
});

test('a newer push cancels an older GIF render (#769)', () => {
  assert.match(yml, /^concurrency:\n {2}group: demo-gifs-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}\n {2}cancel-in-progress: true$/m);
});

test('the render keeps its 20-minute limit and the 1 MB size check', () => {
  assert.match(yml, /timeout-minutes: 20/);
  assert.match(yml, /size >= 1048576/);
});
