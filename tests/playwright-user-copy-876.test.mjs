// #876: `skills remove playwright-cli -a github-copilot|cursor|opencode -g` also deletes a copy in that agent's own folder
// (~/.copilot/skills, ~/.cursor/skills, OpenCode's skills folder) that lean never wrote, and an agent-less remove every agent's. --uninstall, --remove-tools and --remove-agents must not run that
// undo while the user has a copy there. Every engine run is --home (a temp dir) with a PATH of stubs that only log their argv.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';
import { pwAgentless, skillCommand, userCopiesHit } from '../scripts/lib/playwright-cli.mjs';

const ENGINE = path.join(path.resolve(fileURLToPath(new URL('..', import.meta.url))), 'scripts', 'lean.mjs');
const SKILL = 'playwright-cli';
const AGENTS = ['vscode-copilot', 'cursor'];
// Claude Code stays on --remove-agents; its own ~/.claude/skills copy is not shared.
const options = { agents: [...AGENTS, 'claude'], tools: ['playwright'], privacy: 'standard', lang: 'en', terminals: [], network: { telemetry: 'off', autoUpdate: 'off', outbound: 'off' } };

// A state as an install of the playwright-cli skill for VS Code and Cursor (or `agents`) leaves it, with lean's copy in
// ~/.agents/skills. `theirs` is a skills folder that gets a playwright-cli copy of the user's.
function seed(home, theirs, agents = AGENTS) {
  const commands = agents.map((agent) => ({ ...skillCommand({ agent, home }), ok: true }));
  const state = { version: '2.8.0', installedAt: new Date().toISOString(), files: [], commands, pins: {}, options: { ...options, agents: [...new Set([...agents, 'claude'])] } };
  const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const lean = path.join(home, '.agents', 'skills', SKILL, 'SKILL.md');
  fs.mkdirSync(path.dirname(lean), { recursive: true });
  fs.writeFileSync(lean, 'lean copy\n');
  if (theirs) {
    const file = path.join(theirs, SKILL, 'SKILL.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'user copy\n');
    return file;
  }
  return null;
}

// `npx` (and on Windows `npx.cmd`) logs its argv and succeeds; nothing else is on PATH.
function run(home, args, extra = {}) {
  const bin = path.join(home, '.stub-bin');
  fs.mkdirSync(bin, { recursive: true });
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'npx.cmd'), '@echo off\r\necho %*>> "%HOME%\\npx.log"\r\n');
  else fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$HOME/npx.log"\n', { mode: 0o755 });
  const env = hermeticEnv(tempRoot(), { PATH: bin, HOME: home, USERPROFILE: home, LEAN_AGENTS_NODE: TOOL_NODE, LEAN_AGENTS_APP_VERSIONS: '{}', OPENCODE: '0', ...extra });
  const r = childProcess.spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--yes', '--terminal', 'none', ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = path.join(home, 'npx.log');
  const removes = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split(/\r?\n/).map((l) => l.replace(/"/g, '')).filter((l) => l.includes(`remove ${SKILL}`)) : [];
  return { ...r, removes };
}

test('#876 a playwright-cli remove reaches a user copy in that agent\'s own folder', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-copy-876-'));
  try {
    seed(home, path.join(home, '.copilot', 'skills'));
    const argv = (id) => ['npx', '-y', 'skills@1.11.0', 'remove', SKILL, ...(id ? ['-a', id] : []), '-g', '-y'];
    assert.deepEqual(userCopiesHit(home, argv('github-copilot')), [path.join(home, '.copilot', 'skills', SKILL)]);
    assert.deepEqual(userCopiesHit(home, argv('cursor')), []);
    assert.ok(pwAgentless(argv(null)) && !pwAgentless(argv('cursor')), 'an agent-less remove is told apart');
    // A link into lean's own copy is lean's.
    fs.rmSync(path.join(home, '.copilot'), { recursive: true });
    fs.mkdirSync(path.join(home, '.copilot', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(home, '.agents', 'skills', SKILL), path.join(home, '.copilot', 'skills', SKILL), 'junction');
    assert.deepEqual(userCopiesHit(home, argv('github-copilot')), []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

const COMMANDS = [['--uninstall'], ['--remove-tools', 'playwright'], ['--remove-agents', 'vscode-copilot,cursor']];
const COPIES = [[['.copilot'], 'github-copilot'], [['.cursor'], 'cursor']];

for (const args of COMMANDS) {
  for (const [dir, id] of COPIES) {
    test(`#876 ${args[0]} keeps a user playwright-cli copy in ~/${dir[0]}/skills: the undo that would delete it does not run`, () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-copy-876-'));
      try {
        const theirs = seed(home, path.join(home, ...dir, 'skills'));
        const r = run(home, args);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.ok(fs.existsSync(theirs), 'the user copy is still there');
        const hits = r.removes.filter((l) => !/ -a /.test(l) || l.includes(`-a ${id} `));
        assert.deepEqual(hits, [], `no remove for ${id}, and none without -a\n${r.removes.join('\n')}`);
        assert.match(r.stdout, /kept your playwright-cli copy in/);
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    });
  }
  test(`#876 ${args[0]} still runs the playwright-cli undo without a user copy`, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-copy-876-'));
    try {
      seed(home, null);
      const r = run(home, args);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(r.removes.length > 0, `a remove ran\n${r.stdout}${r.stderr}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
}

// Round 3: an agent-less remove (the old --uninstall and --remove-tools shape) also reaches folders no check covers, such as
// ~/.codex/skills, so every playwright-cli undo names its agent.
for (const args of COMMANDS.slice(0, 2)) {
  test(`#876 ${args[0]} keeps a user playwright-cli copy in ~/.codex/skills: every remove names its agent`, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-copy-876-'));
    try {
      const theirs = seed(home, path.join(home, '.codex', 'skills'));
      const r = run(home, args);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(fs.existsSync(theirs), 'the user copy is still there');
      assert.ok(r.removes.length > 0 && r.removes.every((l) => / -a /.test(l)), `no agent-less remove\n${r.removes.join('\n')}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
}

test('#876 --uninstall finds a user copy in OpenCode\'s skills folder under XDG_CONFIG_HOME', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-copy-876-'));
  try {
    const xdg = path.join(home, 'xdg');
    const theirs = seed(home, path.join(xdg, 'opencode', 'skills'), ['opencode-v2']);
    const r = run(home, ['--uninstall'], { XDG_CONFIG_HOME: xdg });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(fs.existsSync(theirs), 'the user copy is still there');
    assert.deepEqual(r.removes.filter((l) => !/ -a /.test(l) || l.includes('-a opencode ')), [], `no remove reaches it\n${r.removes.join('\n')}`);
    assert.match(r.stdout, /kept your playwright-cli copy in/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('#876 --uninstall runs Claude Code\'s playwright-cli undo before the shared one, each with -a', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-copy-876-'));
  try {
    seed(home, null, ['opencode-v2', 'claude']);
    const r = run(home, ['--uninstall']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const ids = r.removes.map((l) => / -a (\S+) /.exec(l)?.[1] ?? null);
    assert.deepEqual(ids, ['claude-code', 'opencode'], r.removes.join('\n'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
