// #895: a test file leaves no temp folders behind, also when it runs alone outside scripts/run-tests.mjs.
import { trackTemp } from './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TESTS = path.dirname(fileURLToPath(import.meta.url));
const HELPER = pathToFileURL(path.join(TESTS, 'helpers', 'temp-cleanup.mjs')).href;

test('#895: every test file that makes a temp folder loads the cleanup helper first', () => {
  const files = fs.readdirSync(TESTS).filter((f) => f.endsWith('.mjs')).map((f) => path.join(TESTS, f));
  const helpers = fs.readdirSync(path.join(TESTS, 'helpers')).filter((f) => f.endsWith('.mjs') && f !== 'temp-cleanup.mjs').map((f) => path.join(TESTS, 'helpers', f));
  const missing = [...files, ...helpers].filter((f) => {
    const text = fs.readFileSync(f, 'utf8');
    if (!/mkdtemp/.test(text) && !/os\.tmpdir\(\)/.test(text)) return false;
    // The helper import has to come before any other import, so nothing runs before mkdtempSync is tracked.
    const first = text.split('\n').find((l) => l.startsWith('import '));
    return !/temp-cleanup\.mjs'/.test(first ?? '');
  }).map((f) => path.relative(TESTS, f));
  assert.deepEqual(missing.filter((f) => f !== 'bench-savings.mjs'), []);
});

test('#895: a file run alone with node --test leaves its temp folder empty', () => {
  const tmp = trackTemp(fs.mkdtempSync(path.join(os.tmpdir(), 'cleanup-895-')));
  const fixtures = trackTemp(fs.mkdtempSync(path.join(os.tmpdir(), 'cleanup-895-fixtures-')));
  const file = path.join(fixtures, 'leaky.test.mjs');
  fs.writeFileSync(file, `import { trackTemp } from ${JSON.stringify(HELPER)};
import fs from 'node:fs';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
test('makes folders and does not remove them', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'a-'));
  fs.writeFileSync(path.join(a, 'f'), 'x');
  mkdtempSync(path.join(os.tmpdir(), 'named-'));
  fs.mkdirSync(trackTemp(path.join(os.tmpdir(), 'sibling-bin')), { recursive: true });
});
`);
  const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', file], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // node --test may keep its own files there; none of the fixture's folders is left.
  assert.deepEqual(fs.readdirSync(tmp).filter((n) => /^(a-|named-|sibling-bin)/.test(n)), []);
});
