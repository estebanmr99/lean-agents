// #782: a repo's .mcp.json runs on each teammate's own Node, so --doctor notes the local Node; the home-level harness stays strict.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';

test('#782: a project .mcp.json on an old Node is a note, the home copilot harness entry stays an error', () => {
  const cwd = process.cwd();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-mcp-scope-'));
  const repo = path.join(home, 'repo');
  const ctx = { command: 'npx', args: ['-y', 'context-mode@2.2.11', 'server', '--agent', 'vscode'] };
  const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); };
  try {
    write(path.join(home, '.copilot', 'mcp-config.json'), { mcpServers: { 'context-mode': ctx } });
    // npx on PATH resolves to the Node running this test: currently 22 in the Node 22 gate.
    const bin = path.join(home, 'bin');
    fs.mkdirSync(bin);
    fs.symlinkSync(process.execPath, path.join(bin, 'node'));
    write(path.join(repo, '.mcp.json'), { mcpServers: { 'context-mode': ctx } });
    process.chdir(repo);
    const rows = [];
    doctor({ home, state: null, exec: false, collect: rows, env: { PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`, NVM_DIR: path.join(home, 'no-nvm') }, platform: process.platform });
    const row = (item) => rows.find((r) => r.item === item);
    const project = row('node for copilot-harness-project mcp context-mode');
    const harness = row('node for copilot-harness mcp context-mode');
    if (process.versions.node.startsWith('22.')) {
      assert.equal(project.status, 'note', project.detail);
      assert.match(project.detail, /each teammate's Node, so this one \(22\.\d+\.\d+\)/);
      assert.equal(harness.status, 'error', harness.detail);
    } else {
      assert.equal(project.status, 'ok', project.detail);
      assert.equal(harness.status, 'ok', harness.detail);
    }
  } finally {
    process.chdir(cwd);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
