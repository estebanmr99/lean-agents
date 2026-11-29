// #611: OPENCODE=0 is not inside, deferred steps are redacted, and deferral uses an explicit flag.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deferredStep, insideOpenCode, touchesOpenCode } from '../scripts/lib/opencode-service.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

const OLD_TOUCHES = (c) => !c.filesOnly && /opencode/i.test([c.desc, ...(c.run ?? []).flat()].join(' '));

function plan(args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-plan-'));
  const r = spawnSync(process.execPath, [LEAN, '--home', home, ...args], {
    encoding: 'utf8',
    env: { PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`, HOME: home, NVM_DIR: path.join(home, '.nvm') },
    input: '',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('insideOpenCode ignores 0, empty and blank values', () => {
  for (const env of [{ OPENCODE: '0' }, { OPENCODE: '' }, { OPENCODE: ' ' }, {}]) assert.equal(insideOpenCode(env), false);
  assert.equal(insideOpenCode({ OPENCODE: '1' }), true);
});

test('deferredStep redacts the home directory', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-redact-'));
  const step = deferredStep({ tool: 'x', desc: `run ${path.join(home, 'bin', 'tool')}` }, home);
  assert.equal(step.tool, 'x');
  assert.equal(step.desc.includes(home), false);
  assert.match(step.desc, /~/);
  assert.deepEqual(deferredStep({ tool: 'opencode', file: true, desc: 'update x' }, home), { tool: 'opencode', desc: 'update x', file: true });
});

test('touchesOpenCode uses the agent and the explicit flag, not text', () => {
  assert.equal(touchesOpenCode({ agent: 'opencode-v2', desc: 'x', run: [['npx', 'y']] }), true);
  assert.equal(touchesOpenCode({ opencode: true, desc: 'install all runtimes' }), true);
  assert.equal(touchesOpenCode({ agent: 'claude', desc: 'mentions opencode in text' }), false);
  assert.equal(touchesOpenCode({ opencode: true, filesOnly: true, desc: 'x' }), false);
});

test('parity: every command the old regex flagged still matches', () => {
  // --terminal none: the JSON drops filesOnly, so the Orca skill command would look flagged when it never was.
  const out = plan(['--yes', '--agents', 'opencode-v2,claude', '--all-tools', '--terminal', 'none', '--no-exec', '--dry-run', '--json']);
  const flagged = out.commands.filter(OLD_TOUCHES);
  assert.ok(flagged.length > 0);
  for (const c of flagged) assert.equal(touchesOpenCode(c), true, c.desc);
});

test('parity: a claude-only plan matches no OpenCode command', () => {
  const out = plan(['--yes', '--agents', 'claude', '--all-tools', '--no-exec', '--dry-run', '--json']);
  assert.equal(out.commands.filter(touchesOpenCode).length, 0);
});