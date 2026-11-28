// #640: on Windows every bare-name spawn resolves through PATH-only absolute forms, never the child's cwd.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { probeSpawn } from '../scripts/lib/inventory.mjs';
import { git, gitArgv, orcaArgv } from '../scripts/lib/parallel.mjs';
import { taskkillPath as pluginTaskkill } from '../scripts/lib/plugin-health.mjs';
import { taskkillPath as proxyTaskkill } from '../tools/code-mode-proxy/upstream.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('#640: probeInitialize resolves a bare MCP command to an absolute .exe on win32', () => {
  const s = probeSpawn('node', ['server.mjs'], {}, 'win32', () => ['D:\\tools\\node.exe']);
  assert.equal(s.file, 'D:\\tools\\node.exe');
  assert.equal(s.missing, undefined);
});

test('#640: probeInitialize marks a bare MCP command with no PATH match as missing', () => {
  const s = probeSpawn('npx', ['-y', 'pkg'], {}, 'win32', () => []);
  assert.equal(s.missing, true);
  assert.equal(s.file, 'npx');
});

test('#640: the git helper resolves to an absolute .exe on win32', () => {
  const s = gitArgv(['status'], 'win32', () => ['D:\\tools\\git.exe']);
  assert.equal(s.file, 'D:\\tools\\git.exe');
  assert.equal(s.missing, undefined);
});

test('#640: the orca helper marks a bare name with no PATH match as missing', () => {
  const s = orcaArgv(['agent-context'], 'win32', () => []);
  assert.equal(s.missing, true);
});

test('#640: the plugin-health stop command is absolute System32 taskkill', () => {
  assert.equal(pluginTaskkill().endsWith('System32\\taskkill.exe'), true);
  assert.equal(path.win32.isAbsolute(pluginTaskkill()), true);
});

test('#640: the proxy killTree command is absolute System32 taskkill', () => {
  assert.equal(proxyTaskkill().endsWith('System32\\taskkill.exe'), true);
  assert.equal(path.win32.isAbsolute(proxyTaskkill()), true);
});

const winOnly = { skip: process.platform !== 'win32' && 'Windows-only' };

test('#640: win32: a git.exe copy in the cwd is never run and the helper reports not found', winOnly, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-640-'));
  const empty = path.join(dir, 'empty-path');
  fs.mkdirSync(empty);
  fs.copyFileSync(process.execPath, path.join(dir, 'git.exe'));
  fs.copyFileSync(process.execPath, path.join(dir, 'orca.exe'));
  const system32 = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const child = path.join(dir, 'child.mjs');
  const parallelUrl = pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'parallel.mjs')).href;
  fs.writeFileSync(child, `import { git } from ${JSON.stringify(parallelUrl)};\nconsole.log(JSON.stringify(git(process.cwd(), ['--version'])));\n`);
  const r = spawnSync(process.execPath, [child], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: [empty, system32].join(path.win32.delimiter), SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT },
  });
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout.trim());
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.out, /^v\d+/);
});