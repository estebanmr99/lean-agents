// #860: the installed rules (EN and ES) may only name Context Mode tools the pinned version exposes.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderRules } from '../scripts/lib/render.mjs';
import { PINS } from '../scripts/lib/pins.mjs';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = PINS['context-mode'].version;
const pinned = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', `context-mode-${version}-tools.json`), 'utf8'));

// The host Node must not decide whether Context Mode is planned (it needs Node 24.15+); child engines inherit this.
process.env.LEAN_AGENTS_NODE ??= TOOL_NODE;

const namedCtxTools = (rules) => [...new Set(rules.match(/ctx_\w+/g) ?? [])];

test('#860: every ctx_* tool the rendered rules name exists in the pinned Context Mode', () => {
  assert.ok(pinned.tools.includes('ctx_execute'), 'fixture parses the pinned tool list');
  for (const lang of ['en', 'es']) {
    const named = namedCtxTools(renderRules(ROOT, { lang, tools: ['context-mode', 'playwright', 'serena'], agents: ['claude', 'opencode-v2'] }));
    assert.ok(named.length > 0, `${lang}: the rules name Context Mode tools`);
    for (const name of named) assert.ok(pinned.tools.includes(name), `${lang}: ${name} is not in context-mode ${version}`);
  }
});

test('#860: --update rewrites installed rules that still name stale Context Mode tools', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const lean = (...args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], {
      encoding: 'utf8',
      env: hermeticEnv(tempRoot(), { LEAN_AGENTS_NODE: TOOL_NODE }),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  };
  const base = ['--yes', '--no-exec', '--agents', 'claude', '--tools', 'playwright', '--privacy', 'standard'];
  lean(...base, '--lang', 'en');
  const en = path.join(home, '.config', 'lean-agents', 'AGENTS.md');
  fs.writeFileSync(en, fs.readFileSync(en, 'utf8').replaceAll('ctx_batch', 'ctx_batch_execute'));
  assert.match(fs.readFileSync(en, 'utf8'), /ctx_batch_execute/);
  lean('--update', '--yes', '--no-exec');
  assert.ok(namedCtxTools(fs.readFileSync(en, 'utf8')).length > 0, 'the updated rules name Context Mode tools');
  for (const name of namedCtxTools(fs.readFileSync(en, 'utf8'))) assert.ok(pinned.tools.includes(name), name);
  assert.doesNotMatch(fs.readFileSync(en, 'utf8'), /ctx_batch_execute/);
});

