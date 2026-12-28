// Pins for tools lean-agents tracks (rtk, uv, gh, jq, antigravity-cask, antigravity-app-cask, bun). Offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PINS, pinVersions, toolPins } from '../scripts/lib/pins.mjs';

const KEYS = ['rtk', 'uv', 'gh', 'jq', 'antigravity-cask', 'antigravity-app-cask', 'bun'];

test('rtk, uv, gh, jq, the Antigravity casks and Bun are tracked with a source, version and check date', () => {
  assert.deepEqual(toolPins().map((t) => t.key).sort(), [...KEYS].sort());
  for (const k of KEYS) {
    assert.match(PINS[k].version, /^v?\d+\.\d+\.\d+$/, k);
    assert.match(PINS[k].verified, /^\d{4}-\d{2}-\d{2}$/, k);
    assert.ok(PINS[k].source && PINS[k].ci, k);
  }
});

// #879: a refresh that re-checks a pin without moving it must say why, or the date means nothing.
test('every non-harness pin either moved this refresh or carries a why (#879)', () => {
  const harness = ['claude-code', 'opencode-v2', 'antigravity-cli-win', 'antigravity-cask'];
  const stale = Object.entries(PINS)
    .filter(([k, p]) => !harness.includes(k) && !(p.verified >= '2026-12-15' || p.why))
    .map(([k]) => k);
  assert.deepEqual(stale, []);
});

test('tool, cask and download pins stay out of state.json pins; the rtk release pin is tracked so --update can move it (#839)', () => {
  for (const k of KEYS.filter((x) => x !== 'rtk')) assert.equal(pinVersions()[k], undefined, k);
  assert.equal(pinVersions().rtk, PINS.rtk.version);
});
