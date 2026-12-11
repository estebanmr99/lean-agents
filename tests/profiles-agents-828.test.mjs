// Profiles name the agents that can use them. OpenCode 1.x is gone (#796) and VS Code Copilot replaced Copilot CLI
// in 2.0.0 (#828), so no profile may point at either removed agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { fileURLToPath } from 'node:url';

const dir = path.resolve(fileURLToPath(new URL('../profiles', import.meta.url)));
const profiles = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
const load = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));

test('#828: no profile lists opencode-v1 or Copilot CLI', () => {
  assert.ok(profiles.length);
  for (const name of profiles) {
    const { agents } = load(name);
    assert.ok(!agents.some((a) => /opencode-v1|copilot-cli/.test(a)), `${name}: ${agents.join(', ')}`);
  }
});

test('#828: the github-copilot profile lists vscode-copilot and keeps its unprefixed-model note', () => {
  const p = load('github-copilot.json');
  assert.deepEqual(p.agents, ['vscode-copilot', 'opencode-v2']);
  assert.match(p.notes, /without the github-copilot\/ prefix/);
});
