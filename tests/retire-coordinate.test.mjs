// The coordinate skill was retired in 2.4.0 (#749): --update and --uninstall remove its records through retireOwned. Temp HOME only.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `lean-${p}-`));
const stateOf = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const engine = (home, args) => {
  const r = spawnSync(process.execPath, [ENGINE, '--home', home, '--yes', '--no-exec', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
  return `${r.stdout}${r.stderr}`;
};

// A 2.3.0-like install that recorded the coordinate skill files lean-agents wrote (the opt-in tool of 0.8.0).
function asOldInstall(home, skill = '// managed by lean-agents\ntext\n') {
  engine(home, ['--agents', 'claude', '--tools', 'lean-team']);
  const dir = path.join(home, '.claude', 'skills', 'coordinate');
  fs.mkdirSync(dir, { recursive: true });
  const files = ['SKILL.md', 'session-prompt.md'].map((name) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, skill);
    return { path: file, kind: 'file', created: true, backup: null, hash: sha(skill), tool: 'coordinate' };
  });
  const st = JSON.parse(fs.readFileSync(stateOf(home), 'utf8'));
  st.options.tools = [...st.options.tools, 'coordinate'];
  st.files.push(...files);
  fs.writeFileSync(stateOf(home), JSON.stringify(st, null, 2));
  return { dir, files: files.map((f) => f.path) };
}

// The user's own copy of a file with the retired skill's name lives on and keeps its record.
test('--update keeps a file with a retired name that is not marked as managed', () => {
  const home = tmp('home');
  asOldInstall(home);
  const command = path.join(home, '.claude', 'commands', 'coord-watch.sh');
  fs.mkdirSync(path.dirname(command), { recursive: true });
  fs.writeFileSync(command, '#!/bin/sh\necho mine\n');
  const st = JSON.parse(fs.readFileSync(stateOf(home), 'utf8'));
  st.files.push({ path: command, kind: 'file', created: true, backup: null, hash: sha('#!/bin/sh\necho mine\n'), tool: 'other' });
  fs.writeFileSync(stateOf(home), JSON.stringify(st, null, 2));
  engine(home, ['--update']);
  assert.ok(fs.existsSync(command), 'an unmarked file with a retired name stays');
});

test('--update removes a managed coordinate skill and its records', () => {
  const home = tmp('home');
  const { files } = asOldInstall(home);
  assert.match(engine(home, ['--update', '--dry-run']), /^ {2}- .*coordinate[\\/]SKILL\.md$/m, 'the dry run lists it');
  engine(home, ['--update']);
  for (const f of files) assert.ok(!fs.existsSync(f), `${f} is gone`);
  const st = JSON.parse(fs.readFileSync(stateOf(home), 'utf8'));
  assert.ok(!st.files.some((f) => files.includes(f.path)), 'no record stays');
  assert.ok(!st.options.tools.includes('coordinate'), 'the tool name is dropped');
});

test('--update keeps a managed coordinate skill the user edited, and says so', () => {
  const home = tmp('home');
  const { files } = asOldInstall(home);
  const mine = '// managed by lean-agents\nmy change\n';
  fs.writeFileSync(files[0], mine);
  assert.match(engine(home, ['--update']), /kept .*coordinate[\\/]SKILL\.md \(you edited it\)/);
  assert.equal(fs.readFileSync(files[0], 'utf8'), mine);
});

test('--uninstall removes a recorded coordinate skill of an install that never ran --update', () => {
  const home = tmp('home');
  const { files } = asOldInstall(home);
  engine(home, ['--uninstall']);
  for (const f of files) assert.ok(!fs.existsSync(f), `${f} is gone`);
});
