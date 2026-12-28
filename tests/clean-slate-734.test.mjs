// #734: clean slate is a guided skill, not an engine flag. lean-agents provides `--uninstall` and a machine-readable
// `--doctor --json` (every row plus the state.json-owned items), and the skill ships like setup-doctor for every agent.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PINS, pinInUse } from '../scripts/lib/pins.mjs';
import { homeRel } from '../scripts/lib/fsops.mjs';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');
const SKILL = path.join(ROOT, 'skills', 'clean-slate', 'SKILL.md');
const AGENTS = ['claude', 'opencode-v2', 'vscode-copilot', 'cursor', 'antigravity'];
const SKILLS_AGENT = { claude: 'claude-code', 'opencode-v2': 'opencode', 'vscode-copilot': 'github-copilot', cursor: 'cursor', antigravity: 'antigravity-cli' };

// A fake npx first on PATH answers every step and records its argv, one line per call. The log path is written into
// the script: the engine hands children only an allowlisted env, so an exported variable would not reach it.
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clean-slate-734-'));
  const bin = path.join(home, 'bin');
  const log = path.join(home, 'npx.log').split(path.sep).join('/');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\n[ "\${1:-}" = "-y" ] && shift\nprintf '%s\\n' "$*" >> '${log}'\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx.cmd'), `@echo off\r\necho %*>>"${path.win32.join(home, 'npx.log')}"\r\nexit /b 0\r\n`);
  fs.writeFileSync(path.join(bin, 'rtk'), '#!/bin/sh\n[ "$1" = "--version" ] && echo "rtk 1.3.0"\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'rtk.cmd'), '@if "%~1"=="--version" echo rtk 1.3.0\r\nexit /b 0\r\n');
  return { home, bin, log: path.join(home, 'npx.log') };
}
const childEnv = (s) => {
  const env = hermeticEnv(tempRoot(), { LEAN_AGENTS_NODE: process.execPath, PATH: s.bin });
  delete env.LEAN_AGENTS_SKILL_SOURCE;
  return env;
};
const lean = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--no-exec', ...args], { encoding: 'utf8', timeout: 180000, env: childEnv(s) });
const exec = (s, args) => spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--tools', 'caveman', ...args], { encoding: 'utf8', timeout: 180000, env: childEnv(s) });
const npxCalls = (s) => (fs.existsSync(s.log) ? fs.readFileSync(s.log, 'utf8').split('\n').filter(Boolean) : []);

test('the clean-slate pin rides along with every install, from the setup-doctor pin', () => {
  assert.equal(PINS['clean-slate']?.kind, 'skill');
  assert.equal(PINS['clean-slate'].source, 'estebanmr99/lean-agents');
  assert.equal(PINS['clean-slate'].version, PINS['setup-doctor'].version);
  assert.equal(pinInUse('clean-slate', { agents: AGENTS, tools: [] }), true);
});

test('--no-exec plans one clean-slate step per agent and --uninstall plans its removal', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  try {
    const r = lean(s, ['--agents', AGENTS.join(',')]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = r.stdout.split('\n');
    const steps = lines.filter((l) => /^  - clean-slate skill for \S+$/.test(l));
    assert.equal(steps.length, AGENTS.length, `expected one step per agent, got ${steps.length}:\n${r.stdout}`);
    assert.deepEqual(steps.map((l) => l.match(/clean-slate skill for (\S+)/)[1]), AGENTS.map((a) => SKILLS_AGENT[a]));
    for (const l of steps) {
      const cmd = lines[lines.indexOf(l) + 1];
      assert.ok(cmd.includes(`${PINS['clean-slate'].source}#${PINS['clean-slate'].version} --skill clean-slate`), cmd);
    }
    assert.deepEqual(npxCalls(s), [], '--no-exec ran nothing');
    // The real run records one entry per agent; --uninstall lists each one (it drops -a, see LEAN_SKILLS).
    const e = exec(s, ['--agents', 'claude,opencode-v2']);
    assert.equal(e.status, 0, e.stdout + e.stderr);
    const u = spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--uninstall', '--dry-run'], { encoding: 'utf8', env: childEnv(s) });
    assert.equal(u.status, 0, u.stdout + u.stderr);
    assert.match(u.stdout, /undo: clean-slate skill for claude-code/, u.stdout);
    assert.match(u.stdout, /undo: clean-slate skill for opencode/, u.stdout);
    assert.ok(u.stdout.split('\n').includes('  - undo: clean-slate skill for opencode'), u.stdout);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('--doctor --json prints one parseable document with rows and the state-owned items', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  try {
    const r = exec(s, ['--agents', 'claude,opencode-v2']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Hermetic, like setup-doctor-781: the passed Node reports a version above the floor, so the host's Node does not decide.
    const d = spawnSync(process.execPath, [LEAN, '--home', s.home, '--doctor', '--no-exec', '--json'], { encoding: 'utf8', env: { ...childEnv(s), LEAN_AGENTS_NODE: TOOL_NODE } });
    assert.equal(d.status, 0, d.stderr);
    const doc = JSON.parse(d.stdout);
    for (const k of ['ok', 'behind', 'rows', 'owned']) assert.ok(k in doc, `missing ${k}`);
    // The rows keep the doctor's shape; `owned.rows` is the same list marked `lean` or `yours` for the skill.
    for (const row of doc.rows) {
      assert.equal(typeof row.item, 'string');
      assert.equal(typeof row.status, 'string');
      assert.equal(typeof row.detail, 'string');
    }
    assert.equal(doc.owned.rows.length, doc.rows.length);
    assert.ok(doc.owned.rows.some((r) => r.owner === 'lean') && doc.owned.rows.some((r) => r.owner === 'yours'));
    for (const r of doc.owned.rows) assert.ok(['lean', 'yours'].includes(r.owner), `row ${r.item} has owner ${r.owner}`);
    const state = JSON.parse(fs.readFileSync(path.join(s.home, '.config', 'lean-agents', 'state.json'), 'utf8'));
    // Every recorded path is listed once, under "files" if its latest state.json record is a lean-created file, else
    // under "edits" (a JSON edit or a marked block). Paths read `~/...`, never absolute.
    const latest = new Map();
    for (const f of state.files) latest.set(f.path, f.kind === 'file');
    for (const [p, isFile] of latest) {
      const rel = `~/${path.relative(s.home, p).split(path.sep).join('/')}`;
      const listed = isFile ? doc.owned.files : doc.owned.edits;
      const other = isFile ? doc.owned.edits : doc.owned.files;
      assert.ok(listed.some((f) => f.path === rel), `${rel} missing from ${isFile ? 'files' : 'edits'}: ${JSON.stringify(doc.owned)}`);
      assert.ok(!other.some((f) => f.path === rel), `${rel} listed twice`);
    }
    assert.equal(new Set(doc.owned.files.map((f) => f.path)).size, doc.owned.files.length, 'a path is listed once');
    assert.ok(doc.owned.edits.some((f) => f.path === homeRel(path.join(s.home, '.claude', 'CLAUDE.md'), s.home)), JSON.stringify(doc.owned.edits));
    // The rows name the config files lean owns, so the skill can tell `lean` from `yours`.
    const row = doc.owned.rows.find((x) => x.item === homeRel(path.join(s.home, '.claude', 'CLAUDE.md'), s.home));
    assert.equal(row?.owner, 'lean', JSON.stringify(row));
    assert.equal(doc.owned.rows.find((x) => x.item === 'lean-agents')?.owner, 'yours');
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

// #858: a real install's commands carry absolute paths (tool Node, nvm, plugin dirs) and env values. `run` was already
// redacted; `desc` and `undo` were not, so the JSON handed the skill the raw home path and any secret env value.
test('--doctor --json redacts every owned field, not just run', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  const secret = 's3cretValue0123456789';
  try {
    const r = exec(s, ['--agents', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const file = path.join(s.home, '.config', 'lean-agents', 'state.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    const node = path.join(s.home, '.local', 'share', 'lean-agents', 'node', 'bin', 'node');
    const plugin = path.join(s.home, '.config', 'opencode', 'plugins', 'lean.js');
    // The env is the doctor's: a real command can carry a value read from it, and `run` already scrubs secrets that way.
    const key = 'CONTEXT_MODE_TOKEN';
    state.commands.push({
      desc: `Context Mode plugin for Node ${node} (key ${secret})`,
      tool: 'context-mode', agent: 'opencode-v2', ok: true,
      run: [['node', path.join(s.home, '.config', 'lean-agents', 'bin.js'), '--key', secret]],
      undo: [[node, '-e', `require(${JSON.stringify(plugin)}).undo(${JSON.stringify(key)})`, `--key=${secret}`], [`untrack ${s.home}/x`]],
    });
    fs.writeFileSync(file, JSON.stringify(state));
    const d = spawnSync(process.execPath, [LEAN, '--home', s.home, '--doctor', '--no-exec', '--json'], { encoding: 'utf8', env: { ...childEnv(s), LEAN_AGENTS_NODE: TOOL_NODE, [key]: secret } });
    assert.equal(d.status, 0, d.stderr);
    for (const [what, hay] of [['stdout', d.stdout], ['stderr', d.stderr]]) {
      assert.ok(!hay.includes(`"${s.home}`), `${what} leaks an absolute home path:\n${hay}`);
      assert.ok(!hay.includes(secret), `${what} leaks a secret env value:\n${hay}`);
    }
    const doc = JSON.parse(d.stdout);
    const cmd = doc.owned.commands.find((c) => c.tool === 'context-mode');
    assert.ok(cmd, 'the injected command is listed');
    // The row copies this desc; both must read the same redacted text.
    const rel = path.join(s.home, '.local', 'share', 'lean-agents', 'node', 'bin', 'node');
    assert.equal(cmd.desc, `Context Mode plugin for Node ${rel.replace(s.home, '~')} (key <redacted>)`);
    assert.equal(doc.rows.find((x) => x.item === cmd.desc)?.item, cmd.desc, 'the row carries the redacted desc');
    assert.equal(cmd.run, `node ${path.join('~', '.config', 'lean-agents', 'bin.js')} --key <redacted>`);
    assert.deepEqual(cmd.undo, [
      `${rel.replace(s.home, '~')} -e require("${plugin.replace(s.home, '~')}").undo("${key}") --key=<redacted>`,
      `untrack ${path.join('~', 'x')}`,
    ]);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('an upgraded record for the same path lands in files or edits once, never both', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  try {
    const r = exec(s, ['--agents', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // What --update leaves: the new block record after an older kind:"file" one for the same path.
    const file = path.join(s.home, '.config', 'lean-agents', 'state.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    state.files.unshift({ path: path.join(s.home, '.claude', 'CLAUDE.md'), kind: 'file', created: true, backup: null, dirs: [], hash: '0'.repeat(64) });
    fs.writeFileSync(file, JSON.stringify(state));
    const d = spawnSync(process.execPath, [LEAN, '--home', s.home, '--doctor', '--no-exec', '--json'], { encoding: 'utf8', env: { ...childEnv(s), LEAN_AGENTS_NODE: TOOL_NODE } });
    const doc = JSON.parse(d.stdout);
    const listed = [...doc.owned.files, ...doc.owned.edits].filter((f) => f.path === '~/.claude/CLAUDE.md');
    assert.equal(listed.length, 1, JSON.stringify(listed));
    assert.notEqual(listed[0].kind, 'file', 'the latest record wins');
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('the skill names all five phases, the never-touch list and --doctor --json', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  assert.match(text, /^---\nname: clean-slate\ndescription: .+\nmetadata:\n(?:  [^\n]+\n)+---\n/, 'front matter like setup-doctor');
  for (const phase of [/## Phase 1: read-only inventory/, /## Phase 2: group and ask/, /## Phase 3: back up/, /## Phase 4: remove/, /## Phase 5: re-inventory/]) assert.match(text, phase);
  for (const group of ['binaries', 'MCP entries', 'skills and plugins', 'rules imports']) assert.ok(text.includes(group), group);
  assert.ok(text.includes('--doctor --json'));
  assert.ok(text.includes('lean-agents --uninstall'));
  assert.ok(text.includes('macOS') && text.includes('PowerShell 5.1'));
  for (const never of ['sessions', 'chat history', 'auth and login files', 'project files', 'editors and editor extensions']) assert.ok(text.includes(never), never);
  assert.match(text, /explicit yes/);
});

test('--doctor --json carries no absolute home path in any string, details included', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX-only stub');
  const s = sandbox();
  const secret = 's3cretValue0123456789';
  try {
    const r = exec(s, ['--agents', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // The "project Node" row names the package.json it read in its detail: a project under HOME puts a home path there.
    const proj = path.join(s.home, 'work', 'app');
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'app', engines: { node: '>=22.20' } }));
    const key = 'CONTEXT_MODE_TOKEN';
    const d = spawnSync(process.execPath, [LEAN, '--home', s.home, '--doctor', '--no-exec', '--json'], { cwd: proj, encoding: 'utf8', env: { ...childEnv(s), LEAN_AGENTS_NODE: TOOL_NODE, [key]: secret } });
    assert.equal(d.status, 0, d.stderr);
    const doc = JSON.parse(d.stdout);
    const row = doc.rows.find((x) => x.item === 'project Node');
    assert.ok(row?.detail.includes('package.json'), `the project Node row names the package.json:\n${d.stdout}`);
    assert.ok(!d.stdout.includes(s.home), `stdout leaks the absolute home path:\n${d.stdout}`);
    assert.ok(!d.stdout.includes(secret), 'stdout leaks a secret env value');
    assert.ok(!d.stderr.includes(s.home), 'stderr leaks the absolute home path');
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});
