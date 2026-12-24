// #782: a repo's .mcp.json runs on each teammate's own Node, so --doctor notes the local Node; the home-level harness stays strict.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { launchOf } from '../scripts/lib/inventory.mjs';

test('#782: a project .mcp.json on Node 22 is a note, the home copilot harness entry stays an error', () => {
  const cwd = process.cwd();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-mcp-scope-'));
  const repo = path.join(home, 'repo');
  const ctx = { command: 'npx', args: ['-y', 'context-mode@2.2.11', 'server', '--agent', 'vscode'] };
  const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); };
  // The running Node never decides: npx resolves to a fake '22.0.0' Node, and the injected launch reads the entry's Node.
  const dir = path.join(home, 'node22');
  const node = path.join(dir, 'node');
  const fsx = { existsSync: (p) => p === node, realpathSync: (p) => p };
  const rowsFor = (nodeVersion) => {
    const launch = (argv) => ({ ...launchOf(argv, { env: { PATH: dir }, platform: process.platform, fsx }), nodeVersion });
    const rows = [];
    doctor({ home, state: null, exec: false, collect: rows, env: { PATH: dir, NVM_DIR: path.join(home, 'no-nvm') }, platform: process.platform, fsx, launch });
    return (item) => rows.find((r) => r.item === item);
  };
  try {
    write(path.join(repo, '.mcp.json'), { mcpServers: { 'context-mode': ctx } });
    write(path.join(home, '.copilot', 'mcp-config.json'), { mcpServers: { 'context-mode': ctx } });
    process.chdir(repo);
    const row = rowsFor('22.0.0');
    const project = row('node for copilot-harness-project mcp context-mode');
    const harness = row('node for copilot-harness mcp context-mode');
    assert.equal(project.status, 'note', project.detail);
    assert.match(project.detail, /each teammate's Node, so this one \(22\.0\.0\)/);
    assert.equal(harness.status, 'error', harness.detail);
    assert.match(harness.detail, /needs Node >=24\.15\.0 but this entry runs Node 22\.0\.0/);
    const at24 = rowsFor('24.15.0');
    assert.equal(at24('node for copilot-harness-project mcp context-mode').status, 'ok');
    assert.equal(at24('node for copilot-harness mcp context-mode').status, 'ok');
  } finally {
    process.chdir(cwd);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
