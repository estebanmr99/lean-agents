// #817: the lean-team skill and the review agent carry the method's key rules, in every installed copy.
import './helpers/temp-cleanup.mjs';
import './stub-orca.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = ['claude', 'opencode-v2', 'cursor', 'vscode-copilot', 'antigravity'];
const REVIEW_AGENT = {
  claude: ['.claude', 'agents', 'review.md'],
  'opencode-v2': ['.config', 'opencode', 'agents', 'review.md'],
  cursor: ['.cursor', 'agents', 'review.md'],
  'vscode-copilot': ['.copilot', 'agents', 'review.agent.md'],
  antigravity: ['.gemini', 'config', 'agents', 'review.md'],
};

// Rules the issue decided; wording may be tightened, so match the meaning, not a sentence.
const PHRASES = [
  ['BLOCKER', /BLOCKER/],
  ['UNVERIFIED:', /UNVERIFIED:/],
];

// Rounds, repro and host-subagents-first are the orchestrator's rules (SKILL.md); the review agent only judges a diff.
const SKILL_ONLY = [
  ['3 rounds cap', /(max |after )\*{0,2}3\*{0,2}[^\n]*round/i],
  ['repro before fix round 2', /reproduction[^\n]*round 2/i],
  ['host subagents first', /host subagents first/i],
];

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-817-'));
  try {
    return fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('the review agent ships the method rules to all 5 adapters', () => {
  withTempHome((home) => {
    const emptyBin = path.join(home, 'empty-bin');
    fs.mkdirSync(emptyBin, { recursive: true });
    // HOME is left alone: --home is what makes the engine isolate every home variable (system.mjs isolate()); an inherited
    // COPILOT_HOME would be used when HOME already equals --home.
    const env = hermeticEnv(tempRoot(), { PATH: emptyBin });
    const res = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--no-exec', '--yes', '--agents', ALL.join(','), '--no-tools', '--lang', 'en'],
      { cwd: ROOT, encoding: 'utf8', env },
    );
    assert.equal(res.status, 0, res.stderr || res.stdout);
    for (const agent of ALL) {
      const file = path.join(home, ...REVIEW_AGENT[agent]);
      assert.ok(fs.existsSync(file), `${agent}: ${file} installed`);
      const text = fs.readFileSync(file, 'utf8');
      for (const [name, re] of PHRASES) assert.match(text, re, `${agent}: review agent mentions ${name}`);
    }
  });
});

test('the lean-team skill source carries the same rules', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'lean-team', 'SKILL.md'), 'utf8');
  assert.match(text, /^---\nname: lean-team\ndescription: .+\nmetadata:\n(?:  [^\n]+\n)+---\n/, 'front matter the skill loaders read');
  for (const [name, re] of PHRASES) assert.match(text, re, `skill mentions ${name}`);
  for (const [name, re] of SKILL_ONLY) assert.match(text, re, `skill mentions ${name}`);
  // #817 moved the method to host subagents first; Orca is opt-in only.
  assert.match(text, /[Dd]o not run `orca` unless requested|Orca optional/i, 'Orca is optional');
  assert.match(text, /security[^\n]*(auth|secrets)/i, 'security review is conditional on risky paths');
});
