// #899: the explore agent may only name tool classes its harness grants it.
// Every read-only render gets search and read tools and none gets symbol tools, so no render may ask for them.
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('core explore agent names no symbol tools', () => {
  const text = fs.readFileSync(path.join(ROOT, 'core', 'agents', 'explore.md'), 'utf8');
  assert.doesNotMatch(text, /symbol tools/i);
  assert.match(text, /grep and glob first/i);
});

test('no rendered explore agent names symbol tools (#899)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec',
      '--agents', 'claude,opencode-v2,antigravity,cursor,vscode-copilot', '--tools', 'serena', '--lang', 'en'],
    { encoding: 'utf8', env: hermeticEnv(tempRoot(), { LEAN_AGENTS_NODE: TOOL_NODE }) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const found = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/^explore(\.agent)?\.md$/.test(e.name)) found.push(p);
      }
    };
    walk(home);
    assert.ok(found.length >= 4, `expected an explore agent per harness, found ${found.map((f) => path.relative(home, f)).join(', ')}`);
    for (const f of found) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /symbol tools/i, path.relative(home, f));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
