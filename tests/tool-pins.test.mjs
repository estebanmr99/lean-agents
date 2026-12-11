// Pins for tools lean-agents tracks (rtk, uv, gh, jq, antigravity-cask, bun). Offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PINS, pinVersions, toolPins } from '../scripts/lib/pins.mjs';

const KEYS = ['rtk', 'uv', 'gh', 'jq', 'antigravity-cask', 'bun'];

test('rtk, uv, gh, jq, the Antigravity cask and Bun are tracked with a source, version and check date', () => {
  assert.deepEqual(toolPins().map((t) => t.key).sort(), [...KEYS].sort());
  for (const k of KEYS) {
    assert.match(PINS[k].version, /^v?\d+\.\d+\.\d+$/, k);
    assert.match(PINS[k].verified, /^\d{4}-\d{2}-\d{2}$/, k);
    assert.ok(PINS[k].source && PINS[k].ci, k);
  }
});

test('tool, cask and download pins stay out of state.json pins; the rtk release pin is tracked so --update can move it (#839)', () => {
  for (const k of KEYS.filter((x) => x !== 'rtk')) assert.equal(pinVersions()[k], undefined, k);
  assert.equal(pinVersions().rtk, PINS.rtk.version);
});
