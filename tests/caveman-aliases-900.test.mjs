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
import { loadCore } from '../scripts/lib/render.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { opencodeV2Adapter } from '../scripts/lib/adapters/opencode-v2.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';
import { cursorAdapter } from '../scripts/lib/adapters/cursor.mjs';
import { vscodeCopilotAdapter } from '../scripts/lib/adapters/vscode-copilot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENTS = ['claude', 'opencode-v2', 'antigravity', 'cursor', 'vscode-copilot'];

test('the caveman skill list carries the alias targets', () => {
  assert.deepEqual(CAVEMAN_SKILLS, ['caveman', 'caveman-compress', 'caveman-stats', 'ultracave', 'megacave']);
  for (const n of ['ultracave', 'megacave']) assert.ok(BUILTIN_SKILL_NAMES.includes(n), `${n} is a lean skill name`);
});

test('every harness plans ultracave and megacave with caveman (#900)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const root = tempRoot();
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--yes', '--no-exec',
      '--agents', AGENTS.join(','), '--tools', 'caveman', '--lang', 'en'],
    { encoding: 'utf8', env: hermeticEnv(root, { LEAN_AGENTS_NODE: TOOL_NODE }) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const adds = r.stdout.split('\n').filter((l) => /skills@\S+ add \S*caveman/.test(l));
    for (const id of ['claude-code', 'opencode', 'antigravity-cli', 'cursor', 'github-copilot']) {
      const line = adds.find((l) => l.includes(` -a ${id} `));
      assert.ok(line, `a caveman add for ${id}`);
      assert.match(line, /--skill caveman caveman-compress caveman-stats ultracave megacave -a/);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const FIVE = ['caveman', 'caveman-compress', 'caveman-stats', 'ultracave', 'megacave'];
const CORE = loadCore(ROOT);
// The skill names in an argv: the words after `word`, up to the next flag.
const namesAfter = (argv, word) => {
  const rest = argv.slice(argv.indexOf(word) + 1);
  const end = rest.findIndex((w) => w.startsWith('-'));
  return end < 0 ? rest : rest.slice(0, end);
};
const ADAPTERS = { claude: claudeAdapter, 'opencode-v2': opencodeV2Adapter, antigravity: antigravityAdapter, cursor: cursorAdapter, 'vscode-copilot': vscodeCopilotAdapter };

// The argv each adapter returns, not its source: the add and the undo of the caveman step both name all five skills.
test('caveman install and undo name the same five skills in every adapter (#900)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  try {
    for (const [agent, adapter] of Object.entries(ADAPTERS)) {
      const { commands } = adapter({ home, core: CORE, profile: null, rules: '', rulesPath: path.join(home, 'rules.md'), adhdCommand: null,
        opts: { tools: ['caveman'], prior: [], privacy: 'standard', network: { outbound: 'on' } } });
      const c = commands.filter((x) => x.tool === 'caveman' || /^Caveman/.test(x.desc ?? ''));
      assert.equal(c.length, 1, `${agent}: one caveman step`);
      const [add] = c[0].run;
      const [undo] = c[0].undo;
      assert.deepEqual(namesAfter(add, '--skill'), FIVE, `${agent} add: ${add.join(' ')}`);
      assert.deepEqual(namesAfter(undo, 'remove'), FIVE, `${agent} undo: ${undo.join(' ')}`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A stub `npx` on PATH that does nothing, so the install saves the same caveman record a real one does
// (a --no-exec install saves none, so --remove-tools would have nothing to plan). The removal is a --no-exec dry run.
test('--remove-tools caveman plans an undo that names ultracave and megacave (#900)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-900-'));
  try {
    const home = path.join(root, 'home');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'stub.mjs'), '');
    if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'npx.cmd'), `@"${process.execPath}" "${path.join(bin, 'stub.mjs')}" %*\r\n`);
    else fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, 'stub.mjs')}" "$@"\n`, { mode: 0o755 });
    const env = hermeticEnv(root, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), PATH: bin });
    const lean = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env });
    const install = lean(['--yes', '--agents', 'claude,opencode-v2', '--tools', 'caveman', '--no-core', '--lang', 'en']);
    assert.equal(install.status, 0, install.stdout.slice(-1500) + install.stderr);
    // --no-exec alone refuses to undo commands; with --dry-run it prints the plan and changes nothing.
    const r = lean(['--remove-tools', 'caveman', '--yes', '--no-exec', '--dry-run']);
    assert.equal(r.status, 0, r.stdout.slice(-1500) + r.stderr);
    const undos = r.stdout.split('\n').filter((l) => /skills@\S+ remove /.test(l));
    assert.equal(undos.length, 2, r.stdout);
    for (const l of undos) assert.deepEqual(namesAfter(l.trim().split(/\s+/), 'remove'), FIVE, l);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
