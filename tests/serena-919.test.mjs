// #919: Serena runs from one pinned `uv tool install` and starts with no project, so a session costs its Python process
// until the agent calls activate_project (measured: ~333 MB private per session with uvx + --project-from-cwd, 89 MB now).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { PACKAGE, serenaBin, serenaInstallStep, serenaTrees, processTable } from '../scripts/lib/serena.mjs';
import { renderRules } from '../scripts/lib/render.mjs';
import { projectPlan } from '../scripts/lib/project.mjs';
import { gitSpec } from '../scripts/lib/pins.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-919-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('#919 serenaBin is uv\'s tool bin dir; a temp HOME ignores the caller\'s uv variables', () => {
  const home = path.join(os.tmpdir(), 'h');
  const env = { UV_TOOL_BIN_DIR: path.join(os.tmpdir(), 'elsewhere') };
  assert.equal(serenaBin(home, { env, realHome: false, platform: 'linux' }), path.join(home, '.local', 'bin', 'serena'));
  assert.equal(serenaBin(home, { env, realHome: true, platform: 'linux' }), path.join(env.UV_TOOL_BIN_DIR, 'serena'));
  assert.equal(serenaBin(home, { env: {}, realHome: true, platform: 'win32' }), path.join(home, '.local', 'bin', 'serena.exe'));
});

test('#919 the install step pins the git ref, undoes by the uv package name, and leaves a user copy alone', () => {
  const home = path.join(os.tmpdir(), 'h');
  const step = serenaInstallStep({ home, realHome: false, platform: 'linux', exists: () => false });
  // A fresh install has no --force, so uv never replaces a serena-agent it already has; only lean's own copy is forced.
  assert.deepEqual(step.run, [['uv', 'tool', 'install', '--python', '3.13', gitSpec('serena')]]);
  assert.deepEqual(step.undo, [['uv', 'tool', 'uninstall', PACKAGE]]);
  assert.equal(PACKAGE, 'serena-agent');
  assert.match(step.desc, /^install serena v\d/);
  assert.equal(step.owner, 'lean');
  assert.equal(step.skipIfExists, path.join(home, '.local', 'bin', 'serena'));
  // A temp HOME keeps uv's tool dir inside it; the bin dir is the one the MCP entries point at.
  assert.deepEqual(step.env, { UV_TOOL_BIN_DIR: path.join(home, '.local', 'bin'), UV_TOOL_DIR: path.join(home, '.local', 'share', 'uv', 'tools') });
  assert.equal(serenaInstallStep({ home, realHome: true, env: {}, platform: 'linux', exists: () => false }).env.UV_TOOL_DIR, undefined);
  // A copy already there that state.json does not credit to lean: no step, so nothing is installed over it or undone.
  assert.equal(serenaInstallStep({ home, platform: 'linux', exists: () => true }), null);
  // A serena-agent the user installed with uv under another bin dir (`uv tool list`) is theirs too: no step.
  assert.equal(serenaInstallStep({ home, platform: 'linux', exists: () => false, listed: true }), null);
  // lean's own copy still plans its step (skipped while there, reinstalled with --force when the pin moves).
  const own = serenaInstallStep({ home, platform: 'linux', exists: () => true, mine: true, listed: true });
  assert.deepEqual(own.run, [['uv', 'tool', 'install', '--python', '3.13', '--force', gitSpec('serena')]]);
});

// Review of #919: a failed `install serena` record kept its undo, and --uninstall ran it for any non-owned tool, so a copy
// the user installed after that failure was uninstalled. Now only a record that says lean installed it is undone.
for (const [label, ok, undone] of [['a failed install', false, false], ['lean\'s install', true, true]]) {
  test(`#919 --uninstall undoes the Serena install only when lean installed it: ${label}`, (t) => {
    const home = tmp(t);
    const stateFile = path.join(home, '.config', 'lean-agents', 'state.json');
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const commands = [{ desc: 'install serena v2.1.0', ok, owner: 'lean', tool: 'serena', undo: [['uv', 'tool', 'uninstall', PACKAGE]] }];
    fs.writeFileSync(stateFile, JSON.stringify({ version: '2.9.0', files: [], pins: {}, harnesses: {}, options: { agents: [], tools: ['serena'] }, commands }));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--uninstall', '--no-exec', '--dry-run', '--yes'],
      { encoding: 'utf8', env: hermeticEnv(home, { USERPROFILE: home }) });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(/undo: install serena/.test(r.stdout), undone, r.stdout);
  });
}

test('#919 serenaTrees counts each server once with everything it started', () => {
  const procs = [
    { pid: 1, ppid: 0, kb: 50000, cmd: 'claude' },
    // A uvx launcher, the uv it runs and the serena it starts: one server.
    { pid: 10, ppid: 1, kb: 1024, cmd: 'uvx -p 3.13 --from git+https://github.com/oraios/serena@abc serena start-mcp-server' },
    { pid: 11, ppid: 10, kb: 88064, cmd: 'uv tool uvx --from git+https://github.com/oraios/serena@abc serena start-mcp-server' },
    { pid: 12, ppid: 11, kb: 1024, cmd: 'serena start-mcp-server --context claude-code' },
    { pid: 13, ppid: 12, kb: 91136, cmd: 'python serena' },
    { pid: 14, ppid: 13, kb: 154624, cmd: 'node typescript-language-server --stdio' },
    // An installed copy: another server.
    { pid: 20, ppid: 1, kb: 1024, cmd: '/home/u/.local/bin/serena start-mcp-server --context ide' },
    { pid: 21, ppid: 20, kb: 90112, cmd: 'python' },
    { pid: 30, ppid: 1, kb: 9999, cmd: 'rtk' },
  ];
  assert.deepEqual(serenaTrees(procs), [{ pid: 10, mb: 328 }, { pid: 20, mb: 89 }]);
  assert.deepEqual(serenaTrees([]), []);
});

test('#919 processTable reads CIM lines on Windows and ps lines elsewhere; a failed probe is empty', () => {
  const win = processTable(() => ({ ok: true, out: '10\t1\t2048\tserena start-mcp-server\r\n4\t0\t0\t\r\nbad line\r\n' }), 'win32');
  assert.deepEqual(win, [{ pid: 10, ppid: 1, kb: 2048, cmd: 'serena start-mcp-server' }, { pid: 4, ppid: 0, kb: 0, cmd: '' }]);
  const nix = processTable(() => ({ ok: true, out: '   10     1  2048 serena start-mcp-server --context ide\n' }), 'darwin');
  assert.deepEqual(nix, [{ pid: 10, ppid: 1, kb: 2048, cmd: 'serena start-mcp-server --context ide' }]);
  assert.deepEqual(processTable(() => ({ ok: false, out: '' }), 'linux'), []);
});

test('#919 the rules tell agents to activate the project first, in English and Spanish, only with serena', () => {
  for (const [lang, re] of [['en', /call its `activate_project` with the repository root once per session, before its symbol tools/], ['es', /llama a su `activate_project` con la raíz del repositorio/]]) {
    assert.match(renderRules(ROOT, { lang, tools: ['serena'], agents: ['claude'] }), re, lang);
    assert.doesNotMatch(renderRules(ROOT, { lang, tools: ['rtk'], agents: ['claude'] }), /activate_project/, lang);
  }
});

test('#919 a team repository (--project) keeps the uvx launch: no home path is written into the repo', (t) => {
  const dir = tmp(t);
  const { actions } = projectPlan(ROOT, dir, { tools: ['serena'], network: { outbound: 'on' }, privacy: 'standard' });
  const vscode = actions.find((a) => a.kind === 'json' && a.path === path.join(dir, '.vscode', 'mcp.json'));
  const serena = vscode.edits.find((e) => e.path.at(-1) === 'serena').value;
  assert.equal(serena.command, 'uvx');
  assert.deepEqual(serena.args.slice(-5), ['start-mcp-server', '--context', 'ide', '--enable-web-dashboard', 'false']);
  assert.ok(!JSON.stringify(actions).includes('{uvbin:'), 'no unresolved placeholder');
});

test('#919 --doctor reads lean\'s serena binary against the pin and notes the running servers', (t) => {
  const home = tmp(t);
  const bin = serenaBin(home, { realHome: false });
  const run = (argv) => {
    if (argv[0] === bin && argv[1] === '--version') return { ok: true, out: 'Serena 2.1.0\n' };
    if (argv[0] === 'powershell' || argv[0] === 'ps') {
      const rows = [[10, 1, 1024, `${bin} start-mcp-server --context ide`], [11, 10, 90112, 'python'], [20, 1, 1024, `${bin} start-mcp-server --context claude-code`]];
      return { ok: true, out: rows.map((r) => (process.platform === 'win32' ? r.join('\t') : r.join(' '))).join('\n') };
    }
    return { ok: false, out: '' };
  };
  const state = { version: '2.8.0', commands: [], files: [], options: { agents: [], tools: ['serena'], privacy: 'standard', network: preset('off') } };
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try { doctor({ home, state, exec: true, json: true, run }); } finally { process.stdout.write = write; }
  const rows = JSON.parse(out).rows;
  const version = rows.find((r) => r.item === 'serena (uv tool)');
  assert.equal(version?.status, 'ok', JSON.stringify(version));
  assert.match(version.detail, /^2\.1\.0 /);
  const running = rows.find((r) => r.item === 'serena servers running');
  assert.equal(running?.status, 'note', JSON.stringify(running));
  assert.match(running.detail, /^2 \(one per agent session\), 90 MB/);
  assert.ok(!running.detail.includes(home), 'only the count and memory are shown');
});
