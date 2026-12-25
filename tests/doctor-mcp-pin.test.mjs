// #729: --doctor notes when a lean MCP server name has a command/args differing from the pinned launch.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { pinSpec } from '../scripts/lib/pins.mjs';
import { vscodeUserDir } from '../scripts/lib/adapters/vscode-copilot.mjs';
import { serenaBin } from '../scripts/lib/serena.mjs';

// lean's own launch for the core `playwright` server (#777: `--headless`), as the adapters write it.
const pwArgs = ['-y', pinSpec('playwright-mcp'), ...JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'core', 'mcp.json'), 'utf8')).servers.playwright.command.slice(3)];

const j = path.join;

function runDoctor(home, agents = ['claude', 'opencode-v2', 'antigravity', 'cursor', 'vscode-copilot']) {
  const state = {
    version: '2.2.1',
    commands: [],
    files: [],
    options: { agents, tools: ['playwright'], privacy: 'standard', network: preset('off') },
  };
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    doctor({ home, state, exec: false, json: true });
  } finally {
    process.stdout.write = write;
  }
  return JSON.parse(out);
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

test('unpinned @playwright/mcp@latest --extension emits a note row with expected command across all clients', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-pin-'));
  try {
    writeJson(j(home, '.claude.json'), {
      mcpServers: { playwright: { command: 'npx', args: ['-y', '@playwright/mcp@latest', '--extension'] } },
    });
    writeJson(j(home, '.config', 'opencode', 'opencode.jsonc'), {
      mcp: { servers: { playwright: { type: 'local', command: ['npx', '-y', '@playwright/mcp@latest', '--extension'] } } },
    });
    writeJson(j(home, '.gemini', 'config', 'mcp_config.json'), {
      mcpServers: { playwright: { command: 'npx', args: ['-y', '@playwright/mcp@latest', '--extension'] } },
    });
    writeJson(j(home, '.cursor', 'mcp.json'), {
      mcpServers: { 'playwright-extension': { command: 'npx', args: ['-y', '@playwright/mcp@latest', '--extension'] } },
    });
    writeJson(j(vscodeUserDir(home), 'mcp.json'), {
      servers: { playwright: { type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] } },
    });

    const report = runDoctor(home);
    assert.equal(report.ok, true, 'a pin mismatch is a note, not an error');

    const pwPin = pinSpec('playwright-mcp');
    const pinRows = report.rows.filter((r) => r.item.endsWith(' pin') && r.item.includes(' mcp '));
    assert.equal(pinRows.length, 5, `expected 5 pin note rows, got: ${JSON.stringify(pinRows)}`);

    for (const [client, name, expected] of [
      ['claude', 'playwright', `npx -y ${pwPin}`],
      ['opencode', 'playwright', `npx -y ${pwPin}`],
      ['antigravity', 'playwright', `npx -y ${pwPin}`],
      ['cursor', 'playwright-extension', `npx -y ${pwPin} --extension`],
      ['vscode', 'playwright', `npx -y ${pwPin}`],
    ]) {
      const row = pinRows.find((r) => r.item === `${client} mcp ${name} pin`);
      assert.ok(row, `missing row for ${client} ${name}`);
      assert.equal(row.status, 'note');
      assert.ok(row.detail.includes(expected), `expected "${expected}" in detail: ${row.detail}`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('pinned lean MCP entries emit no pin note row', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-pinned-'));
  try {
    const pwPin = pinSpec('playwright-mcp');
    const ctxPin = pinSpec('context-mode');
    // #919: lean's uv tool copy for this HOME, started with no project.
    const serena = serenaBin(home, { realHome: false });

    writeJson(j(home, '.claude.json'), {
      mcpServers: {
        playwright: { command: 'npx', args: pwArgs },
        serena: { command: serena, args: ['start-mcp-server', '--context', 'claude-code', '--enable-web-dashboard', 'false'] },
      },
    });
    writeJson(j(home, '.config', 'opencode', 'opencode.jsonc'), {
      mcp: {
        servers: {
          playwright: { type: 'local', command: ['npx', ...pwArgs] },
          'playwright-extension': { type: 'local', command: ['npx', '-y', pwPin, '--extension'] },
          serena: { type: 'local', command: [serena, 'start-mcp-server', '--context', 'ide', '--enable-web-dashboard', 'false'] },
          'context-mode': { type: 'local', command: ['npx', '-y', ctxPin, 'server', '--agent', 'opencode'] },
        },
      },
    });
    writeJson(j(home, '.gemini', 'config', 'mcp_config.json'), {
      mcpServers: { playwright: { command: 'npx', args: pwArgs } },
    });
    writeJson(j(home, '.cursor', 'mcp.json'), {
      mcpServers: { 'playwright-extension': { command: 'npx', args: ['-y', pwPin, '--extension'] } },
    });
    writeJson(j(vscodeUserDir(home), 'mcp.json'), {
      servers: {
        playwright: { type: 'stdio', command: 'npx', args: pwArgs },
        'context-mode': { type: 'stdio', command: j(home, 'node', 'bin', 'node'), args: [j(home, 'node', 'lib', 'node_modules', 'context-mode', 'cli.mjs'), 'server', '--agent', 'vscode'] },
      },
    });

    const report = runDoctor(home);
    const pinRows = report.rows.filter((r) => r.item.endsWith(' pin') && r.item.includes(' mcp '));
    assert.deepEqual(pinRows, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('non-lean server names are ignored even when unpinned', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-other-'));
  try {
    writeJson(j(home, '.claude.json'), {
      mcpServers: { 'my-browser': { command: 'npx', args: ['-y', '@playwright/mcp@latest', '--extension'] } },
    });
    writeJson(j(home, '.config', 'opencode', 'opencode.jsonc'), {
      mcp: { servers: { custom: { type: 'local', command: ['npx', '-y', 'some-other-mcp@latest'] } } },
    });

    const report = runDoctor(home);
    const pinRows = report.rows.filter((r) => r.item.endsWith(' pin') && r.item.includes(' mcp '));
    assert.deepEqual(pinRows, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('user server named constructor or __proto__ does not crash doctor', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-proto-'));
  try {
    fs.writeFileSync(j(home, '.claude.json'), '{"mcpServers":{"constructor":{"command":"npx","args":["-y","foo"]},"__proto__":{"command":"npx","args":["-y","bar"]}}}');
    const report = runDoctor(home);
    const pinRows = report.rows.filter((r) => r.item.endsWith(' pin') && r.item.includes(' mcp '));
    assert.deepEqual(pinRows, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('leading cmd /c before a pinned launch emits no false note', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-cmdc-'));
  try {
    const pwPin = pinSpec('playwright-mcp');
    writeJson(j(home, '.claude.json'), {
      mcpServers: { playwright: { command: 'cmd', args: ['/c', 'npx', ...pwArgs] } },
    });
    writeJson(j(home, '.cursor', 'mcp.json'), {
      mcpServers: { 'playwright-extension': { command: 'CMD.EXE', args: ['/C', 'npx', '-y', pwPin, '--extension'] } },
    });
    const report = runDoctor(home);
    const pinRows = report.rows.filter((r) => r.item.endsWith(' pin') && r.item.includes(' mcp '));
    assert.deepEqual(pinRows, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('entry matching a core/mcp.json legacy command suggests run --update', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-legacy-'));
  try {
    writeJson(j(home, '.config', 'opencode', 'opencode.jsonc'), {
      mcp: { servers: { 'context-mode': { type: 'local', command: ['npx', '-y', 'context-mode@2.1.4', 'server', '--agent', 'opencode'] } } },
    });
    const report = runDoctor(home, ['opencode-v2']);
    const row = report.rows.find((r) => r.item === 'opencode mcp context-mode pin');
    assert.ok(row, 'expected opencode mcp context-mode pin row');
    assert.equal(row.status, 'note');
    assert.match(row.detail, /run --update/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// #919: a 2.8 uvx Serena entry still works, but it is the old launch: the pin row names today's and says --update moves it.
test('#919 a lean-written 2.8 uvx serena entry emits a pin note with run --update', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-mcp-serena-919-'));
  try {
    const old = ['-p', '3.13', '--from', pinSpec('serena'), 'serena', 'start-mcp-server', '--context', 'claude-code', '--enable-web-dashboard', 'false', '--project-from-cwd'];
    writeJson(j(home, '.claude.json'), { mcpServers: { serena: { command: 'uvx', args: old } } });
    const rows = runDoctor(home, ['claude']).rows.filter((r) => r.item === 'claude mcp serena pin');
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.match(rows[0].detail, /run --update/);
    assert.match(rows[0].detail, /expected: \S*serena(\.exe)? start-mcp-server --context claude-code --enable-web-dashboard false; run --update/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
