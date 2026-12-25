import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PINS, marketplaceSource, pinInUse, behindPins, pinVersions } from '../scripts/lib/pins.mjs';
import { terminalCommands } from '../scripts/lib/terminals.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { egmCommands } from '../scripts/lib/egm.mjs';

test('warp-claude-plugin pin uses commit ref and marketplaceSource returns repo#branch (Claude Code 2.1.322 cannot clone a SHA)', () => {
  const pin = PINS['warp-claude-plugin'];
  assert.ok(pin, 'warp-claude-plugin must exist in core/pins.json');
  assert.equal(pin.kind, 'marketplace');
  assert.equal(pin.source, 'warpdotdev/claude-code-warp');
  assert.equal(pin.ref, 'commit');
  assert.match(pin.sha, /^[0-9a-f]{40}$/);
  assert.equal(pin.branch, 'main');
  assert.equal(marketplaceSource('warp-claude-plugin'), `${pin.source}#main`);
  assert.doesNotMatch(marketplaceSource('warp-claude-plugin'), /#[0-9a-f]{40}$/);
});

test('pinInUse and behindPins track warp-claude-plugin including same-version sha bumps', () => {
  assert.equal(pinInUse('warp-claude-plugin', { terminals: ['warp'], agents: ['claude'] }), true);
  assert.equal(pinInUse('warp-claude-plugin', { terminals: ['warp'], agents: ['opencode-v2'] }), false);
  assert.equal(pinInUse('warp-claude-plugin', { terminals: ['orca'], agents: ['claude'] }), false);
  assert.equal(pinInUse('warp-claude-plugin', {}), false);

  const cur = PINS['warp-claude-plugin'];
  assert.equal(pinVersions()['warp-claude-plugin'], cur.version);

  const behind = behindPins({
    pins: { 'warp-claude-plugin': '0.0.1' },
    options: { terminals: ['warp'], agents: ['claude'], tools: [] },
  });
  assert.deepEqual(behind, [{
    tool: 'warp-claude-plugin',
    installed: '0.0.1',
    pinned: cur.version,
  }]);

  // Same version, different sha must also report as behind (#723).
  const bumpedSha = '1'.repeat(40);
  const nextPins = { ...PINS, 'warp-claude-plugin': { ...cur, sha: bumpedSha } };
  const savedWithSha = {
    pins: { 'warp-claude-plugin': cur.version },
    options: { terminals: ['warp'], agents: ['claude'], tools: [] },
    files: [{ path: path.join('tmp', '.claude', 'settings.json'), ignore: [{ path: ['extraKnownMarketplaces', 'claude-code-warp'], repo: cur.source, ref: cur.sha }] }],
  };
  assert.deepEqual(behindPins(savedWithSha), []);
  assert.deepEqual(behindPins(savedWithSha, nextPins), [{
    tool: 'warp-claude-plugin',
    installed: `${cur.version}@${cur.sha.slice(0, 7)}`,
    pinned: `${cur.version}@${bumpedSha.slice(0, 7)}`,
  }]);

  const notUsed = behindPins({
    pins: { 'warp-claude-plugin': '0.0.1' },
    options: { terminals: ['warp'], agents: ['opencode-v2'], tools: [] },
  });
  assert.deepEqual(notUsed, []);
});

test('claudeAdapter plans Warp plugin with pinned source and plugin-only undo; terminalCommands does not duplicate it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-warp-fresh-'));
  try {
    const tCmds = terminalCommands({ home, terminals: ['warp'], agents: ['claude'], platform: 'darwin', system: false });
    assert.equal(tCmds.find((c) => c.tool === 'warp'), undefined);

    const { actions, commands } = claudeAdapter({
      home,
      core: { agents: [], mcp: {} },
      profile: null,
      rulesPath: path.join(home, 'rules.md'),
      adhdCommand: null,
      opts: {
        tools: [],
        prior: [],
        terminals: ['warp'],
        network: { telemetry: 'on', outbound: 'on', autoUpdate: 'off' },
      },
    });
    const warp = commands.find((c) => c.tool === 'warp');
    assert.ok(warp);
    assert.deepEqual(warp.run, [
      ['claude', 'plugin', 'marketplace', 'add', marketplaceSource('warp-claude-plugin')],
      ['claude', 'plugin', 'install', 'warp@claude-code-warp'],
    ]);
    // Must not run `marketplace remove` (would delete a user-owned marketplace).
    assert.deepEqual(warp.undo, [['claude', 'plugin', 'uninstall', 'warp@claude-code-warp']]);

    const settings = actions.find((a) => a.kind === 'json');
    const mp = settings.ignore.find((e) => e.path[0] === 'extraKnownMarketplaces' && e.path[1] === 'claude-code-warp');
    assert.ok(mp);
    assert.equal(mp.repo, PINS['warp-claude-plugin'].source);
    assert.equal(mp.ref, PINS['warp-claude-plugin'].branch);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('claudeAdapter sets source.ref before marketplace add when existing Warp marketplace entry has no ref', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-warp-noref-'));
  try {
    const settingsPath = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    // 2.2.1 user state: extraKnownMarketplaces entry with our repo and NO ref.
    fs.writeFileSync(settingsPath, `${JSON.stringify({
      extraKnownMarketplaces: {
        'claude-code-warp': { source: { source: 'github', repo: 'warpdotdev/claude-code-warp' } },
      },
    }, null, 2)}\n`);

    const { actions, commands, warnings } = claudeAdapter({
      home,
      core: { agents: [], mcp: {} },
      profile: null,
      rulesPath: path.join(home, 'rules.md'),
      adhdCommand: null,
      opts: {
        tools: [],
        prior: [],
        terminals: ['warp'],
        network: { telemetry: 'on', outbound: 'on', autoUpdate: 'off' },
      },
    });
    assert.deepEqual(warnings, []);
    const settings = actions.find((a) => a.kind === 'json');
    const refEdit = settings.edits.find((e) => e.path.join('.') === 'extraKnownMarketplaces.claude-code-warp.source.ref');
    assert.deepEqual(refEdit, {
      path: ['extraKnownMarketplaces', 'claude-code-warp', 'source', 'ref'],
      value: PINS['warp-claude-plugin'].branch,
      mode: 'set',
      marketplace: 'claude-code-warp',
      keepIfChanged: true,
    });
    const warp = commands.find((c) => c.tool === 'warp');
    assert.deepEqual(warp.run[0], ['claude', 'plugin', 'marketplace', 'add', marketplaceSource('warp-claude-plugin')]);

    // Another repo must stay untouched with a warning.
    fs.writeFileSync(settingsPath, `${JSON.stringify({
      extraKnownMarketplaces: {
        'claude-code-warp': { source: { source: 'github', repo: 'someone/other-warp' } },
      },
    }, null, 2)}\n`);
    const foreign = claudeAdapter({
      home,
      core: { agents: [], mcp: {} },
      profile: null,
      rulesPath: path.join(home, 'rules.md'),
      adhdCommand: null,
      opts: {
        tools: [],
        prior: [],
        terminals: ['warp'],
        network: { telemetry: 'on', outbound: 'on', autoUpdate: 'off' },
      },
    });
    assert.equal(foreign.warnings.length, 1);
    assert.match(foreign.warnings[0], /someone\/other-warp/);
    const foreignSettings = foreign.actions.find((a) => a.kind === 'json');
    assert.equal(foreignSettings.edits.find((e) => e.path[0] === 'extraKnownMarketplaces'), undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('egmCommands: Antigravity manual line prints the pinned EGM version from core/pins.json', () => {
  const [cmd] = egmCommands(['antigravity']);
  assert.ok(cmd);
  assert.equal(cmd.manual, true);
  assert.ok(cmd.desc.includes(PINS.egm.version), `expected ${PINS.egm.version} in: ${cmd.desc}`);
});
