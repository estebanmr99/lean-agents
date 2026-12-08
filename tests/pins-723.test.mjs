import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PINS, marketplaceSource, pinInUse, behindPins } from '../scripts/lib/pins.mjs';
import { terminalCommands } from '../scripts/lib/terminals.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { egmCommands } from '../scripts/lib/egm.mjs';

test('warp-claude-plugin pin uses commit ref and marketplaceSource returns repo#sha', () => {
  const pin = PINS['warp-claude-plugin'];
  assert.ok(pin, 'warp-claude-plugin must exist in core/pins.json');
  assert.equal(pin.kind, 'marketplace');
  assert.equal(pin.source, 'warpdotdev/claude-code-warp');
  assert.equal(pin.ref, 'commit');
  assert.match(pin.sha, /^[0-9a-f]{40}$/);
  assert.equal(marketplaceSource('warp-claude-plugin'), `${pin.source}#${pin.sha}`);
});

test('pinInUse and behindPins track warp-claude-plugin only when Warp and Claude are selected', () => {
  assert.equal(pinInUse('warp-claude-plugin', { terminals: ['warp'], agents: ['claude'] }), true);
  assert.equal(pinInUse('warp-claude-plugin', { terminals: ['warp'], agents: ['opencode-v2'] }), false);
  assert.equal(pinInUse('warp-claude-plugin', { terminals: ['orca'], agents: ['claude'] }), false);
  assert.equal(pinInUse('warp-claude-plugin', {}), false);

  const behind = behindPins({
    pins: { 'warp-claude-plugin': '0.0.1' },
    options: { terminals: ['warp'], agents: ['claude'], tools: [] },
  });
  assert.deepEqual(behind, [{
    tool: 'warp-claude-plugin',
    installed: '0.0.1',
    pinned: PINS['warp-claude-plugin'].version,
  }]);

  const notUsed = behindPins({
    pins: { 'warp-claude-plugin': '0.0.1' },
    options: { terminals: ['warp'], agents: ['opencode-v2'], tools: [] },
  });
  assert.deepEqual(notUsed, []);
});

test('terminalCommands: Warp Claude plugin uses pinned marketplaceSource and undo removes the marketplace', () => {
  const cmds = terminalCommands({
    home: path.join('tmp', 'home'),
    terminals: ['warp'],
    agents: ['claude'],
    platform: 'darwin',
    system: false,
  });
  const warp = cmds.find((c) => c.tool === 'warp');
  assert.ok(warp);
  assert.deepEqual(warp.run, [
    ['claude', 'plugin', 'marketplace', 'add', marketplaceSource('warp-claude-plugin')],
    ['claude', 'plugin', 'install', 'warp@claude-code-warp'],
  ]);
  assert.deepEqual(warp.undo, [
    ['claude', 'plugin', 'uninstall', 'warp@claude-code-warp'],
    ['claude', 'plugin', 'marketplace', 'remove', 'claude-code-warp'],
  ]);
});

test('claudeAdapter: Warp extraKnownMarketplaces ignore entry includes the pinned commit ref', () => {
  const { actions } = claudeAdapter({
    home: path.join('tmp', 'home'),
    core: { agents: [], mcp: {} },
    profile: null,
    rulesPath: path.join('tmp', 'rules.md'),
    adhdCommand: null,
    opts: {
      tools: [],
      prior: [],
      terminals: ['warp'],
      network: { telemetry: 'on', outbound: 'on', autoUpdate: 'off' },
    },
  });
  const settings = actions.find((a) => a.kind === 'json');
  const mp = settings.ignore.find((e) => e.path[0] === 'extraKnownMarketplaces' && e.path[1] === 'claude-code-warp');
  assert.ok(mp);
  assert.equal(mp.repo, PINS['warp-claude-plugin'].source);
  assert.equal(mp.ref, PINS['warp-claude-plugin'].sha);
});

test('egmCommands: Antigravity manual line prints the pinned EGM version from core/pins.json', () => {
  const [cmd] = egmCommands(['antigravity']);
  assert.ok(cmd);
  assert.equal(cmd.manual, true);
  assert.ok(cmd.desc.includes(PINS.egm.version), `expected ${PINS.egm.version} in: ${cmd.desc}`);
});
