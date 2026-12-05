import test from 'node:test';
import assert from 'node:assert/strict';
import { npxFailDetail } from '../scripts/lib/doctor.mjs';
import { spawnFor } from '../scripts/lib/system.mjs';
import { decodeOutput, psUtf8Argv } from '../scripts/lib/decode.mjs';

test('npxFailDetail: ECOMPROMISED advises clearing _npx cache, not npm cache verify', () => {
  const out = 'npm error code ECOMPROMISED\nnpm error Lock compromised';
  const res = npxFailDetail(out, { home: '/tmp', env: {} });
  assert.doesNotMatch(res, /npm cache verify/);
  assert.match(res, /%LOCALAPPDATA%\\npm-cache\\_npx/);
});

test('npxFailDetail: EINTEGRITY still advises npm cache verify', () => {
  const out = 'npm error code EINTEGRITY\nnpm error sha512-deadbeef integrity checksum failed';
  const res = npxFailDetail(out, { home: '/tmp', env: {} });
  assert.match(res, /npm cache verify/);
});

test('decodeOutput: decodes CP850 bytes and preserves valid UTF-8', () => {
  const cp850 = Buffer.from([
    0x45, 0x6e, 0x20, 0x6c, 0xa1, 0x6e, 0x65, 0x61, 0x3a, 0x20, 0x31, 0x20,
    0x43, 0x61, 0x72, 0xa0, 0x63, 0x74, 0x65, 0x72,
  ]);
  assert.equal(decodeOutput(cp850), 'En l\u00ednea: 1 Car\u00e1cter');

  const utf8 = Buffer.from('En l\u00ednea: 1 Car\u00e1cter \u2014 ok', 'utf8');
  assert.equal(decodeOutput(utf8), 'En l\u00ednea: 1 Car\u00e1cter \u2014 ok');
  assert.equal(decodeOutput(Buffer.alloc(0)), '');
  assert.equal(decodeOutput('plain'), 'plain');
});

test('psUtf8Argv: prefixes OutputEncoding=UTF8 for powershell -Command', () => {
  const argv = ['powershell', '-NoProfile', '-NonInteractive', '-Command', 'Write-Output 1'];
  const out = psUtf8Argv(argv);
  assert.equal(out[4], 'try{[Console]::OutputEncoding=[Text.Encoding]::UTF8}catch{};Write-Output 1');
  const existing = ['powershell', '-Command', '$OutputEncoding = [Text.Encoding]::UTF8; Write-Output 1'];
  assert.deepEqual(psUtf8Argv(existing), existing);
  assert.deepEqual(psUtf8Argv(['git', 'status']), ['git', 'status']);
});

test('spawnFor: decodes non-UTF-8 CP850 child stdout when encoding is utf8', () => {
  const script = 'process.stdout.write(Buffer.from([0x45,0x6e,0x20,0x6c,0xa1,0x6e,0x65,0x61,0x3a,0x20,0x31,0x20,0x43,0x61,0x72,0xa0,0x63,0x74,0x65,0x72]))';
  const r = spawnFor([process.execPath, '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'En l\u00ednea: 1 Car\u00e1cter');
});
