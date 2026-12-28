// Regression tests for #629 (--remove-tools token matching, no-record warning, warn-only output).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TOOL_NODE } from './helpers/tool-node.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const env = (home) => hermeticEnv(home, { LEAN_AGENTS_NODE: TOOL_NODE });

const run = (home, args) => spawnSync(process.execPath, [ENGINE, '--home', home, '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: env(home) });
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const readState = (home) => JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
const writeState = (home, state) => fs.writeFileSync(stateFile(home), JSON.stringify(state, null, 2));
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

test('#629: --remove-tools playwright does not match playwright-extension files or untagged commands', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rm-629-pw-'));
  const setup = run(home, ['--no-exec', '--yes', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode,playwright,playwright-extension', '--network', 'on']);
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);

  const pwFile = path.join(home, '.config', 'opencode', 'playwright', 'note.txt');
  const extFile = path.join(home, '.config', 'opencode', 'playwright-extension', 'note.txt');
  const untaggedExtFile = path.join(home, '.config', 'opencode', 'playwright-extension', 'legacy.txt');
  for (const fp of [pwFile, extFile, untaggedExtFile]) {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, '// managed by lean-agents\n');
  }
  const hash = sha('// managed by lean-agents\n');

  const s = readState(home);
  s.files.push(
    { path: pwFile, kind: 'file', created: true, hash, tool: 'playwright' },
    { path: extFile, kind: 'file', created: true, hash, tool: 'playwright-extension' },
    { path: untaggedExtFile, kind: 'file', created: true, hash },
  );
  s.commands.push(
    { desc: 'playwright MCP setup', run: [], undo: [[process.execPath, '-e', '0', '--', 'pw-undo']], ok: true },
    { desc: 'playwright-extension MCP setup', run: [], undo: [[process.execPath, '-e', '0', '--', 'ext-undo']], ok: true },
  );
  writeState(home, s);

  const dry = run(home, ['--remove-tools', 'playwright', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /pw-undo/);
  assert.doesNotMatch(dry.stdout, /ext-undo/, 'playwright must not match playwright-extension untagged command');
  assert.doesNotMatch(dry.stdout, /Apply these changes\?|Remove playwright\?/);

  const rm = run(home, ['--remove-tools', 'playwright', '--yes']);
  assert.equal(rm.status, 0, rm.stderr + rm.stdout);
  assert.ok(!fs.existsSync(pwFile), 'playwright file removed');
  assert.ok(fs.existsSync(extFile), 'playwright-extension file survives');
  assert.ok(fs.existsSync(untaggedExtFile), 'untagged playwright-extension file survives');

  const after = readState(home);
  assert.ok(!after.options.tools.includes('playwright'), 'playwright removed from saved tools');
  assert.ok(after.options.tools.includes('playwright-extension'), 'playwright-extension stays saved');
  assert.ok(!after.commands.some((c) => c.desc === 'playwright MCP setup'), 'playwright untagged command undone');
  assert.ok(after.commands.some((c) => c.desc === 'playwright-extension MCP setup'), 'playwright-extension untagged command stays');
});

test('#629: --remove-tools warn-only no-record install uses neutral wording and says Nothing to remove', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rm-629-warn-'));
  const setup = run(home, ['--no-exec', '--yes', '--agents', 'opencode-v2', '--tools', 'rtk,context-mode,caveman', '--network', 'on']);
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);

  const s = readState(home);
  s.files = s.files.filter((f) => f.tool !== 'caveman');
  s.commands = s.commands.filter((c) => c.tool !== 'caveman');
  writeState(home, s);

  const r = run(home, ['--remove-tools', 'caveman', '--yes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /! caveman: no per-tool record; any files stay until --uninstall/);
  assert.doesNotMatch(r.stdout, /files from an earlier install/);
  assert.match(r.stdout, /Nothing to remove\./);
  assert.doesNotMatch(r.stdout, /Removing tools:|restores \d+ files/);
  assert.ok(readState(home).options.tools.includes('caveman'), 'caveman stays saved');
});
