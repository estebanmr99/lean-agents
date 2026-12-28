// File safety: no writes through symlinks or outside home/project, owner-only backups and state, owned mark near the top.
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
import { plan, apply, undo, describe, hasMark, dropBackups, OWNED_MARK } from '../scripts/lib/fsops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = ['--yes', '--no-exec', '--agents', 'claude,opencode-v2', '--all-tools', '--privacy', 'strict', '--lang', 'en', '--profile', 'github-copilot'];
process.env.LEAN_AGENTS_NODE ??= TOOL_NODE;

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-safety-')));
const lean = (home, args) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, ...args], { encoding: 'utf8', env: hermeticEnv(tempRoot(), { LEAN_AGENTS_NODE: TOOL_NODE }) });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout;
};
const posix = process.platform !== 'win32';

test('a symlinked target is skipped and its file stays unchanged', { skip: !posix }, () => {
  const home = tmp();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'real.md'), 'mine\n');
  fs.symlinkSync(path.join(outside, 'real.md'), path.join(home, 'link.md'));
  const planned = plan([{ kind: 'file', path: path.join(home, 'link.md'), content: `${OWNED_MARK}\n`, force: true }], [home]);
  assert.equal(planned[0].status, 'skip');
  assert.match(planned[0].note, /symlink to .*real\.md; edit by hand/);
  apply(planned, path.join(home, 'b'), home, [home]);
  assert.equal(fs.readFileSync(path.join(outside, 'real.md'), 'utf8'), 'mine\n');
});

test('a symlinked parent that leaves the roots is skipped', { skip: !posix }, () => {
  const home = tmp();
  const outside = tmp();
  fs.symlinkSync(outside, path.join(home, 'dir'));
  const planned = plan([{ kind: 'file', path: path.join(home, 'dir', 'x.md'), content: `${OWNED_MARK}\n` }], [home]);
  assert.equal(planned[0].status, 'skip');
  assert.equal(planned[0].note, 'outside home and project');
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('a symlinked parent that stays inside the roots still works', { skip: !posix }, () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, 'dotfiles'));
  fs.symlinkSync(path.join(home, 'dotfiles'), path.join(home, 'cfg'));
  const planned = plan([{ kind: 'file', path: path.join(home, 'cfg', 'x.md'), content: `${OWNED_MARK}\n` }], [home]);
  assert.equal(planned[0].status, 'create');
});

test('a target outside both roots is skipped, and apply throws when forced', () => {
  const home = tmp();
  const elsewhere = path.join(tmp(), 'x');
  const [skipped] = plan([{ kind: 'file', path: elsewhere, content: `${OWNED_MARK}\n` }], [home]);
  assert.equal(skipped.status, 'skip');
  assert.throws(() => apply([{ ...skipped, status: 'create', before: null, after: 'x' }], path.join(home, 'b'), home, [home]), /outside home and project/);
  assert.equal(fs.existsSync(elsewhere), false);
});

test('undo leaves a path that became a symlink', { skip: !posix }, () => {
  const home = tmp();
  const outside = path.join(tmp(), 'real');
  fs.writeFileSync(outside, 'mine\n');
  fs.symlinkSync(outside, path.join(home, 'f.md'));
  const report = undo([{ path: path.join(home, 'f.md'), kind: 'file', created: true, hash: 'x' }], [home]);
  assert.deepEqual(report, [['left (symlink)', path.join(home, 'f.md')]]);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'mine\n');
});

test('the owned mark counts only in the first 10 lines', () => {
  const home = tmp();
  const file = path.join(home, 'a.md');
  const action = { kind: 'file', path: file, content: `${OWNED_MARK}\nnew\n` };
  fs.writeFileSync(file, `${'line\n'.repeat(19)}see: ${OWNED_MARK}\n`);
  assert.equal(plan([action], [home])[0].status, 'skip');
  fs.writeFileSync(file, `---\n# ${OWNED_MARK}\n---\nbody\n`);
  assert.equal(plan([action], [home])[0].status, 'modify');
  assert.equal(hasMark(`${'x\n'.repeat(10)}${OWNED_MARK}`), false);
});

test('every file the engine owns carries the mark in its first 10 lines', () => {
  const home = tmp();
  lean(home, ALL);
  const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  // The i-have-adhd flag files are empty on purpose: the upstream hook only checks that they exist.
  const owned = state.files.filter((f) => f.kind === 'file' && fs.statSync(f.path).size > 0);
  assert.ok(owned.length > 5);
  for (const f of owned) assert.ok(hasMark(fs.readFileSync(f.path, 'utf8')), `${f.path} lacks the mark`);
});

test('backups and state.json are owner-only', { skip: !posix }, () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{"keep":"secret"}\n');
  lean(home, ALL);
  const dir = path.join(home, '.config', 'lean-agents');
  const mode = (p) => fs.statSync(p).mode & 0o777;
  assert.equal(mode(path.join(dir, 'state.json')), 0o600);
  assert.equal(mode(dir), 0o700);
  const backups = path.join(dir, 'backups');
  assert.equal(mode(backups), 0o700);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [[path.join(d, e.name), 0o700], ...walk(path.join(d, e.name))] : [[path.join(d, e.name), 0o600]]));
  const found = walk(backups);
  assert.ok(found.some(([p]) => p.endsWith('settings.json')));
  for (const [p, want] of found) assert.equal(mode(p), want, p);
});

test('a valid JSONC file with a UTF-8 BOM is still edited', () => {
  const home = tmp();
  const file = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '\uFEFF{\n  "model": "opus"\n}\n');
  const [planned] = plan([{ kind: 'json', path: file, edits: [{ mode: 'set', path: ['statusLine'], value: 'x' }] }], [home]);
  assert.equal(planned.status, 'modify', planned.note);
  apply([planned], path.join(home, 'backups'), home, [home]);
  const written = fs.readFileSync(file, 'utf8');
  assert.ok(written.startsWith('\uFEFF{'), 'the BOM is kept');
  const after = JSON.parse(written.replace(/^\uFEFF/, ''));
  assert.deepEqual(after, { model: 'opus', statusLine: 'x' });
});

test('a JSON file that does not parse is skipped, left unchanged, and the note says so', () => {
  const home = tmp();
  const file = path.join(home, '.claude', 'settings.json');
  const broken = '{\n  "model": "opus",\n  "edit by hand" "yes"\n}\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, broken);
  const planned = plan([{ kind: 'json', path: file, edits: [{ mode: 'set', path: ['statusLine'], value: 'x' }] }], [home]);
  assert.equal(planned[0].status, 'skip');
  assert.match(planned[0].note, /could not parse; edit by hand/);
  assert.match(describe(planned, home), /could not parse; edit by hand/);
  apply(planned, path.join(home, 'backups'), home, [home]);
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
});

test('--uninstall --yes keeps the backups; dropBackups deletes them', () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{"keep":1}\n');
  lean(home, ALL);
  const backups = path.join(home, '.config', 'lean-agents', 'backups');
  assert.ok(fs.existsSync(backups));
  assert.match(lean(home, ['--uninstall', '--yes', '--no-exec']), /Backups are kept in/);
  assert.ok(fs.existsSync(backups));
  dropBackups(backups);
  assert.equal(fs.existsSync(backups), false);
});

test('a rerun fixes the old Context Mode entry, keeps an edited one, and uninstall restores it', () => {
  const user = (home) => process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Code', 'User')
    : process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming', 'Code', 'User')
      : path.join(home, '.config', 'Code', 'User');
  const run = (home, mcp) => {
    const file = path.join(user(home), 'mcp.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, mcp);
    lean(home, ['--yes', '--no-exec', '--agents', 'vscode-copilot', '--tools', 'context-mode', '--lang', 'en']);
    return file;
  };
  const entry = (args) => `{\n  "servers": {\n    "context-mode": ${JSON.stringify({ type: 'stdio', command: 'npx', args })}\n  }\n}\n`;

  const old = tmp();
  const oldArgs = ['-y', 'context-mode@2.0.1'];
  const oldFile = run(old, entry(oldArgs));
  assert.deepEqual(JSON.parse(fs.readFileSync(oldFile, 'utf8')).servers['context-mode'].args.slice(-2), ['--agent', 'vscode']);
  lean(old, ['--uninstall', '--yes']);
  assert.deepEqual(JSON.parse(fs.readFileSync(oldFile, 'utf8')).servers['context-mode'].args, oldArgs);

  const mine = tmp();
  const edited = entry(['-y', 'context-mode@2.0.1', '--my-flag']);
  assert.equal(fs.readFileSync(run(mine, edited), 'utf8'), edited);
});

test('undo removes the folders apply created only while they are empty (#223)', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-dirs-')));
  const file = (rel) => plan([{ kind: 'file', path: path.join(home, rel), content: `${OWNED_MARK}\n` }], [home]);
  const entries = apply(file('a/b/x.md'), path.join(home, 'bk'), home, [home]);
  apply(file('c/y.md'), path.join(home, 'bk'), home, [home], entries);
  fs.writeFileSync(path.join(home, 'c', 'mine.txt'), 'user file\n');
  undo(entries, [home]);
  assert.ok(!fs.existsSync(path.join(home, 'a')), 'a/b and a are removed');
  assert.equal(fs.readFileSync(path.join(home, 'c', 'mine.txt'), 'utf8'), 'user file\n');
  fs.rmSync(home, { recursive: true, force: true });
});
