// #759 P2: the Node version the tests plan tool installs for comes from core/pins.json, like the engine's, so a Node
// floor bump changes one file. A hard-coded copy silently plans nothing (an older Node skips Context Mode).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS } from '../scripts/lib/pins.mjs';
import { TOOL_NODE } from './helpers/tool-node.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const VERSION = TOOL_NODE.replaceAll('.', '\\.');
// The setting, then one of its operators (`:`, `=`, `??=`, `||=`, `&&=`), then the version quoted on the same line.
const HARDCODED = [
  new RegExp(`LEAN_AGENTS_NODE\\s*(?:\\?\\?|\\|\\||&&)?=\\s*'${VERSION}'`),
  new RegExp(`LEAN_AGENTS_NODE\\s*:\\s*'${VERSION}'`),
  new RegExp(`LEAN_AGENTS_NODE\\s*\\(\\s*'${VERSION}'`),
];

test('TOOL_NODE is the highest Node range the pins declare, without the range operator', () => {
  const ranges = Object.values(PINS).map((p) => p.node).filter(Boolean).map((r) => r.replace(/^>=\s*/, ''));
  const highest = ranges.sort((a, b) => {
    const va = a.split('.').map(Number);
    const vb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((va[i] ?? 0) !== (vb[i] ?? 0)) return (va[i] ?? 0) - (vb[i] ?? 0);
    return 0;
  }).at(-1);
  assert.equal(TOOL_NODE, highest);
  assert.match(TOOL_NODE, /^\d+\.\d+\.\d+$/);
});

test('no test file hard-codes the tool Node version; LEAN_AGENTS_NODE comes from TOOL_NODE', () => {
  const offenders = fs.readdirSync(DIR)
    .filter((f) => f.endsWith('.test.mjs') && f !== 'tool-node.test.mjs')
    .filter((f) => {
      const lines = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n');
      return lines.some((line) => line.includes('LEAN_AGENTS_NODE') && HARDCODED.some((re) => re.test(line)));
    });
  assert.deepEqual(offenders, [], 'import TOOL_NODE from ./helpers/tool-node.mjs instead of a literal');
});
