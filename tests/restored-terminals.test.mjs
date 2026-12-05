// Restored Warp and Orca app installers: one state record per app, update guards, no data spliced into scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PINS } from '../scripts/lib/pins.mjs';
import { terminalCommands } from '../scripts/lib/terminals.mjs';

const win = { home: 'D:\\home', terminals: [], agents: [], platform: 'win32', system: true, env: { LOCALAPPDATA: 'D:\\home\\AppData\\Local' } };
const mac = { home: '/opt/x', terminals: [], agents: [], platform: 'darwin', system: true };
const app = (opts, tool, updating) => terminalCommands({ ...opts, installTerminals: [tool], updateApps: updating ? [tool] : [] }).find((c) => c.tool === tool);

test('app install and update share one desc, so state keeps one undo per app', () => {
  // lean.mjs replaces earlier state.commands records by desc; two descs would run the uninstall twice.
  for (const opts of [win, mac]) {
    for (const tool of ['warp', 'orca']) assert.equal(app(opts, tool, true).desc, app(opts, tool, false).desc, `${opts.platform} ${tool}`);
  }
});

test('a Windows Warp update refuses while Warp runs, before downloading', () => {
  const update = app(win, 'warp', true).run;
  assert.match(update[0].at(-1), /Get-Process -Name warp.*exit 1/);
  assert.equal(update[1][0], 'curl');
  assert.equal(app(win, 'warp', false).run[0][0], 'curl', 'a fresh install has no guard');
});

test('the macOS Orca script takes target, url, sha and verifier as positional args', () => {
  const home = '/opt/x"$(touch pwned)';
  const [bash, flag, script, , ...args] = app({ ...mac, home }, 'orca', true).run[0];
  assert.deepEqual([bash, flag], ['bash', '-c']);
  const key = process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
  const target = path.join(home, 'Applications', 'Orca.app');
  assert.equal(args[0], target);
  assert.deepEqual(args.slice(1, 3), [PINS['orca-app'].url[key], PINS['orca-app'].sha256[key]]);
  assert.match(args[3], /verify-sha256\.mjs$/);
  for (const value of args) assert.equal(script.includes(value), false, `${value} is not in the script text`);
});
