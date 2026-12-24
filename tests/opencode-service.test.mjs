// #548: --update leaves no OpenCode 2 background service behind when its own commands started it.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serviceStopRow, serviceGuard, runningBlocker, opencodeDefers, OPENCODE_RUNNING, OPENCODE_RUNNING_INSIDE } from '../scripts/lib/opencode-service.mjs';
import { claudeAdapter } from '../scripts/lib/adapters/claude.mjs';
import { cursorAdapter } from '../scripts/lib/adapters/cursor.mjs';
import { antigravityAdapter } from '../scripts/lib/adapters/antigravity.mjs';
import { opencodeV2Adapter } from '../scripts/lib/adapters/opencode-v2.mjs';
import { terminalCommands } from '../scripts/lib/terminals.mjs';

const skillRun = (argv) => /^npx -y skills@\S+ (add|remove) /.test(argv.join(' '));
// #546: the RTK OpenCode plugin refresh writes plugins/rtk.ts only (it runs `opencode --version`, no database).
const rtkOpencodeRun = (argv) => /^rtk init -g --opencode( --uninstall)?$/.test(argv.join(' '));
// #728: Orca's own installer writes files only; its undo is the digest-checked records in state, so it carries no command.
const orcaSkillsRun = (argv) => /(^|[\\/])orca(\.exe)? skills install /.test(argv.join(' '));
const stop = ['opencode', 'service', 'stop'];

test('no pid before and a new one after: one opencode service stop row', () => {
  const row = serviceStopRow({ before: new Set(), agents: ['opencode-v2'], pids: () => [42] });
  assert.deepEqual(row.run, [stop]);
  assert.match(row.desc, /stop the OpenCode 2 background service/);
});

test('the same pid before and after: nothing is stopped', () => {
  assert.equal(serviceStopRow({ before: new Set([7]), agents: ['opencode-v2'], pids: () => [7] }), null);
});

test('a pid before and a new one after: nothing is stopped (not ours)', () => {
  assert.equal(serviceStopRow({ before: new Set([7]), agents: ['opencode-v2'], pids: () => [7, 42] }), null);
});

test('no pid before and none after: nothing is stopped', () => {
  assert.equal(serviceStopRow({ before: new Set(), agents: ['opencode-v2'], pids: () => [] }), null);
});

test('OpenCode 2 not configured: nothing is stopped', () => {
  assert.equal(serviceStopRow({ before: new Set(), agents: ['claude'], pids: () => [42] }), null);
});

test('cannot list the processes: nothing is stopped', () => {
  assert.equal(serviceStopRow({ before: new Set(), agents: ['opencode-v2'], pids: () => { throw new Error('ps failed'); } }), null);
});

test('the before list could not be read: nothing is stopped', () => {
  assert.equal(serviceStopRow({ before: null, agents: ['opencode-v2'], pids: () => [42] }), null);
});

test('#592: a guard stops the service its call started', () => {
  const ran = [];
  let pids = [];
  const g = serviceGuard({ agents: ['opencode-v2'], pids: () => pids });
  pids = [42];
  g.stop((argv) => ran.push(argv.join(' ')));
  assert.deepEqual(ran, ['opencode service stop']);
});

test('#592: a guard leaves a service that was running before its call', () => {
  const ran = [];
  let pids = [7];
  const g = serviceGuard({ agents: ['opencode-v2'], pids: () => pids });
  pids = [7, 42];
  g.stop((argv) => ran.push(argv));
  assert.deepEqual(ran, []);
});

test('#592: a guard lists nothing and stops nothing without OpenCode 2', () => {
  let listed = 0;
  const ran = [];
  const g = serviceGuard({ agents: ['claude'], pids: () => { listed += 1; return [42]; } });
  g.stop((argv) => ran.push(argv));
  assert.equal(listed, 0);
  assert.deepEqual(ran, []);
});

test('#592: a guard whose process list cannot be read never stops anything', () => {
  const ran = [];
  const g = serviceGuard({ agents: ['opencode-v2'], pids: () => { throw new Error('ps failed'); } });
  g.stop((argv) => ran.push(argv));
  assert.deepEqual(ran, []);
});

test('the refusal names the safe service stop command', () => {
  const r = runningBlocker([{ agent: 'opencode-v2', desc: 'RTK plugin for OpenCode', run: [['rtk', 'init', '-g', '--opencode']] }], () => ['opencode'], {});
  assert.equal(r, OPENCODE_RUNNING);
  assert.match(r, /run 'opencode service stop' \(safe: it stops only the background service\) and close OpenCode windows, then run this again/);
});

test('#546: the OpenCode CLI upgrade still blocks on a running service', () => {
  const up = { agent: 'opencode-v2', tool: 'opencode-v2', desc: 'upgrade opencode-v2 2.2.5 -> 2.2.7', run: [['npm', 'i', '-g', 'opencode-ai@2.2.7']] };
  assert.equal(runningBlocker([up], () => ['opencode'], {}), OPENCODE_RUNNING);
});

test('#546: inside OpenCode the fix never tells the agent to stop its own service', () => {
  const up = { agent: 'opencode-v2', tool: 'opencode-v2', desc: 'upgrade opencode-v2 2.2.5 -> 2.2.7', run: [['npm', 'i', '-g', 'opencode-ai@2.2.7']] };
  const r = runningBlocker([up], () => ['opencode'], { OPENCODE: '1' });
  assert.equal(r, OPENCODE_RUNNING_INSIDE);
  assert.equal(r, 'you are running inside OpenCode: close this OpenCode session, then run `lean-agents --update` from a terminal');
  assert.doesNotMatch(r, /service stop/);
});

test('#546: the RTK OpenCode plugin refresh does not block inside OpenCode', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const core = { agents: [], mcp: {} };
  const opts = { tools: ['rtk'], terminals: [], network: {}, platform: 'darwin', env: {}, shell: 'default' };
  const commands = opencodeV2Adapter({ home, core, profile: null, opts, rulesPath: path.join(home, 'rules.md') }).commands;
  assert.ok(commands.some((c) => c.desc === 'RTK plugin for OpenCode'), 'the RTK command is planned');
  assert.equal(runningBlocker(commands, () => ['opencode'], { OPENCODE: '1' }), null);
  fs.rmSync(home, { recursive: true, force: true });
});

test('#546: only Skills CLI add/remove or the RTK OpenCode plugin refresh carry filesOnly', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-home-'));
  const core = { agents: [], mcp: {} };
  const opts = { tools: ['caveman', 'rtk'], terminals: ['orca'], network: {}, platform: 'darwin', env: {}, shell: 'default' };
  const commands = [
    ...claudeAdapter({ home, core, profile: null, opts, rulesPath: path.join(home, 'AGENTS.md') }).commands,
    ...cursorAdapter({ home, core, opts }).commands,
    ...antigravityAdapter({ home, core, profile: null, opts, rules: '' }).commands,
    ...opencodeV2Adapter({ home, core, profile: null, opts, rulesPath: path.join(home, 'rules.md') }).commands,
    ...terminalCommands({ terminals: ['orca'], agents: ['claude'], network: {}, system: false, platform: 'darwin', find: () => 'orca', run: () => ({ ok: false, out: '' }) }),
  ];
  const skills = commands.filter((c) => (c.run ?? []).some((a) => skillRun(a) || orcaSkillsRun(a)));
  assert.ok(skills.length >= 5, `every skill refresh was checked (${skills.length})`);
  assert.deepEqual(skills.filter((c) => !c.filesOnly).map((c) => c.desc), [], 'every Skills CLI add/remove is filesOnly');
  const others = commands.filter((c) => c.filesOnly && !(c.run ?? []).some((a) => skillRun(a) || orcaSkillsRun(a)));
  assert.deepEqual(others.map((c) => c.desc), ['RTK plugin for OpenCode'], 'no other filesOnly command');
  for (const c of commands.filter((x) => x.filesOnly)) {
    for (const argv of c.run) assert.ok(skillRun(argv) || rtkOpencodeRun(argv) || orcaSkillsRun(argv), `${c.desc}: ${argv.join(' ')}`);
    if ((c.run ?? []).some(orcaSkillsRun)) assert.deepEqual(c.undo, [], `${c.desc}: no undo command (the file records are it)`);
    for (const argv of c.undo ?? []) assert.ok(skillRun(argv) || rtkOpencodeRun(argv), `${c.desc} undo: ${argv.join(' ')}`);
  }
  fs.rmSync(home, { recursive: true, force: true });
});

test('--update defers OpenCode steps whenever OpenCode is open, outside its session too; an unreadable process list still refuses', () => {
  const up = { agent: 'opencode-v2', tool: 'opencode-v2', desc: 'upgrade opencode-v2 2.2.5 -> 2.2.7', run: [['npm', 'i', '-g', 'opencode-ai@2.2.7']] };
  const never = () => { throw new Error('no second process list when runningBlocker already answered'); };
  assert.equal(opencodeDefers(runningBlocker([up], () => ['opencode'], {}), never, {}), true, 'from a terminal');
  assert.equal(opencodeDefers(runningBlocker([up], () => ['opencode'], { OPENCODE: '1' }), never, { OPENCODE: '1' }), true, 'inside OpenCode');
  assert.equal(opencodeDefers(null, () => true, {}), true, 'only files to change, OpenCode seen open');
  assert.equal(opencodeDefers(null, () => false, {}), false);
  const unreadable = runningBlocker([up], () => { throw new Error('ps failed'); }, {});
  assert.equal(opencodeDefers(unreadable, never, {}), false);
});
