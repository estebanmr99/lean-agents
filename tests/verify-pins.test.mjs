import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verify } from '../scripts/verify-pins.mjs';
import { readFileSync } from 'node:fs';

const pins = {
  a: { source: '@s/a', version: '1.0.0', integrity: 'sha512-ok', node: '>=24.0.0' },
  b: { source: 'o/b', version: 'v2.0.0', sha: 'c'.repeat(40) },
};
const upstream = (integrity, sha, node = '>=24.0.0') => async (url) => {
  if (url.includes('registry.npmjs.org')) return { dist: { integrity }, engines: { node } };
  if (url.includes('/git/ref/tags/')) return { object: { type: 'commit', sha } };
  throw new Error(`unexpected ${url}`);
};

test('verify: matching integrity and sha pass', async () => {
  assert.deepEqual(await verify(pins, upstream('sha512-ok', 'c'.repeat(40))), []);
});
test('verify: a changed or missing engines.node is reported', async () => {
  assert.match((await verify(pins, upstream('sha512-ok', 'c'.repeat(40), '>=25.0.0')))[0], /^a: engines\.node >=25\.0\.0 != pinned >=24\.0\.0/);
  const none = async (url) => (url.includes('registry.npmjs.org') ? { dist: { integrity: 'sha512-ok' } } : upstream('', 'c'.repeat(40))(url));
  assert.match((await verify(pins, none))[0], /engines\.node undefined/);
});
test('verify: a republished package or a moved tag is reported', async () => {
  const bad = await verify(pins, upstream('sha512-other', 'd'.repeat(40)));
  assert.equal(bad.length, 2);
  assert.match(bad[0], /^a: integrity/);
  assert.match(bad[1], /^b: v2\.0\.0 is d+/);
});

test('verify: ref=commit pins check /commits/<sha> instead of /git/ref/tags', async () => {
  const sha = 'e'.repeat(40);
  const commitPins = { c: { source: 'o/c', version: '2.4.0', sha, ref: 'commit' } };
  const calls = [];
  const okGet = async (url) => {
    calls.push(url);
    if (url.endsWith(`/repos/o/c/commits/${sha}`)) return { sha };
    throw new Error(`unexpected ${url}`);
  };
  assert.deepEqual(await verify(commitPins, okGet), []);
  assert.equal(calls.length, 1);

  const mismatchGet = async () => ({ sha: 'f'.repeat(40) });
  const mismatch = await verify(commitPins, mismatchGet);
  assert.equal(mismatch.length, 1);
  assert.match(mismatch[0], /^c: /);

  const missingGet = async () => { throw new Error('HTTP 404'); };
  const missing = await verify(commitPins, missingGet);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /^c: HTTP 404/);
});

// #777: playwright-cli's npm version is 0.1.26 but its upstream tag is v0.1.26; the pin names the tag (`tag`), and the real
// pin in core/pins.json must verify against an upstream that only knows that tag.
test('verify: a pin with `tag` resolves that tag, not the bare npm version', async () => {
  const sha = 'a'.repeat(40);
  const only = async (url) => {
    if (url.endsWith('/git/ref/tags/v1.2.3')) return { object: { type: 'commit', sha } };
    throw new Error(`${url}: HTTP 404`);
  };
  assert.deepEqual(await verify({ t: { source: 'o/t', version: '1.2.3', tag: 'v1.2.3', sha } }, only), []);
  assert.match((await verify({ t: { source: 'o/t', version: '1.2.3', sha } }, only))[0], /^t: .*HTTP 404/);
});
test('verify: the playwright-cli pin of core/pins.json verifies against an upstream that only has its v-prefixed tag', async () => {
  const pin = JSON.parse(readFileSync(new URL('../core/pins.json', import.meta.url), 'utf8')).pins['playwright-cli'];
  const upstreamTag = async (url) => {
    if (url.includes('registry.npmjs.org')) return { dist: { integrity: pin.integrity }, engines: { node: pin.node } };
    if (url.endsWith(`/repos/${pin.repo}/git/ref/tags/v${pin.version}`)) return { object: { type: 'commit', sha: pin.sha } };
    throw new Error(`${url}: HTTP 404`);
  };
  assert.deepEqual(await verify({ 'playwright-cli': pin }, upstreamTag), []);
});
