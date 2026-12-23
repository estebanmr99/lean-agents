// #900: the caveman skill sends `/caveman ultra` and `/caveman wenyan` to the ultracave and megacave skills,
// so every harness installs and undoes those two next to caveman, caveman-compress and caveman-stats.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';
import { CAVEMAN_SKILLS } from '../scripts/lib/pins.mjs';
import { BUILTIN_SKILL_NAMES } from '../scripts/lib/custom-mcp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENTS = ['claude', 'opencode-v2', 'antigravity', 'cursor', 'vscode-copilot'];

test('the caveman skill list carries the alias targets', () => {
  assert.deepEqual(CAVEMAN_SKILLS, ['caveman', 'caveman-compress', 'caveman-stats', 'ultracave', 'megacave']);
  for (const n of ['ultracave', 'megacave']) assert.ok(BUILTIN_SKILL_NAMES.includes(n), `${n} is a lean skill name`);
});

test('every harness plans ultracave and megacave with caveman (#900)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec',
      '--agents', AGENTS.join(','), '--tools', 'caveman', '--lang', 'en'],
    { encoding: 'utf8', env: hermeticEnv(tempRoot(), { LEAN_AGENTS_NODE: TOOL_NODE }) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const adds = r.stdout.split('\n').filter((l) => /skills@\S+ add \S*caveman/.test(l));
    for (const id of ['claude-code', 'opencode', 'antigravity-cli', 'cursor', 'github-copilot']) {
      const line = adds.find((l) => l.includes(` -a ${id} `));
      assert.ok(line, `a caveman add for ${id}`);
      assert.match(line, /--skill caveman caveman-compress caveman-stats ultracave megacave -a/);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A --no-exec run records no commands, so the undo side is checked where it is built: every adapter takes both lists
// from CAVEMAN_SKILLS, and none keeps the old three-name list that would leave ultracave and megacave behind on undo.
test('caveman undo removes the same five skills in every adapter (#900)', () => {
  for (const a of ['claude', 'opencode-v2', 'antigravity', 'cursor', 'vscode-copilot']) {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'adapters', `${a}.mjs`), 'utf8');
    assert.doesNotMatch(src, /'caveman', 'caveman-compress', 'caveman-stats'/, a);
    assert.match(src, /CAVEMAN_SKILLS/, a);
  }
});
