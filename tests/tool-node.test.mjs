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
// A line that sets LEAN_AGENTS_NODE, then one of its operators (`:`, `=`, `??=`, `||=`, `&&=`) or a call.
const SETS = /LEAN_AGENTS_NODE\s*(?:\((?:[^()]*)\)|(?:\?\?|\|\||&&)?=|[:(])/;
// Any quoted semver on such a line, whatever the quote and however the range operator leads. Global, so matchAll
// continues past the first literal and a second hard-coded version cannot hide behind an allowed one.
const SEMVER = /(['"`])(?:>=?|\^|~)?\s*(\d+\.\d+\.\d+)\1/g;
// The old-Node values a few tests pin on purpose (they assert the skip line); everything else must come from TOOL_NODE.
const DELIBERATE = new Set(['22.20.0', '99.0.0']);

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
    .flatMap((f) => fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')
      // Every quoted semver on the line counts, so a second literal cannot ride along after a DELIBERATE one.
      .filter((line) => SETS.test(line) && [...line.matchAll(SEMVER)].some((m) => !DELIBERATE.has(m[2])))
      .map((line) => `${f}: ${line.trim()}`));
  assert.deepEqual(offenders, [], 'import TOOL_NODE from ./helpers/tool-node.mjs instead of a literal');
});
