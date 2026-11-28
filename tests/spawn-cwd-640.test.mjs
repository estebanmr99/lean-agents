// #640: on Windows every bare-name spawn resolves through PATH-only absolute forms, never the child's cwd.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { probeSpawn, probeToolCall } from '../scripts/lib/inventory.mjs';
import { git, gitArgv, orcaArgv, orcaAvailable } from '../scripts/lib/parallel.mjs';
import { sys32 } from '../scripts/lib/system.mjs';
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

test('#640: probeToolCall does not spawn a missing win32 command', async () => {
  let spawned = 0;
  const r = await probeToolCall(['node', '-e', 'process.exit(1)'], {
    platform: 'win32',
    resolve: () => [],
    spawnFn: () => { spawned += 1; },
    timeoutMs: 1000,
  });
  assert.equal(spawned, 0);
  assert.equal(r.ok, false);
  assert.match(r.error, /ENOENT/);
});

test('#640: production git() spawns the absolute .exe resolved on win32', () => {
  const calls = [];
  const r = git(process.cwd(), ['--version'], {
    platform: 'win32',
    resolve: () => ['D:\\tools\\git.exe'],
    spawnFn: (file, args, opts) => { calls.push({ file, args, opts }); return { status: 0, stdout: 'ok', stderr: '' }; },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'D:\\tools\\git.exe');
  assert.equal(path.win32.isAbsolute(calls[0].file), true);
  assert.equal(r.ok, true);
});

test('#640: production orcaAvailable() spawns the absolute .exe resolved on win32', () => {
  const calls = [];
  const r = orcaAvailable({
    platform: 'win32',
    resolve: () => ['D:\\tools\\orca.exe'],
    spawnFn: (file) => { calls.push(file); return { status: 0 }; },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0], 'D:\\tools\\orca.exe');
  assert.equal(path.win32.isAbsolute(calls[0]), true);
  assert.equal(r, true);
});

test('#640: a relative SystemRoot falls back to C:\\Windows for sys32 and both taskkill paths', async () => {
  const old = process.env.SystemRoot;
  process.env.SystemRoot = 'evil';
  try {
    assert.equal(sys32('taskkill.exe').startsWith('C:\\Windows'), true);
    assert.equal(pluginTaskkill().startsWith('C:\\Windows'), true);
    const proxy = await import('../tools/code-mode-proxy/upstream.mjs?systemroot=evil-640');
    assert.equal(proxy.taskkillPath().startsWith('C:\\Windows'), true);
  } finally {
    if (old === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = old;
  }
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