// --update skips a pinned command that is not behind and succeeded before (#724).
// Stub claude, npx and git on PATH log each call; temp HOMEs only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LEAN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'lean.mjs');
const CAVEMAN = 'Caveman skills for Claude Code';
const PONYTAIL = 'Ponytail plugin';

function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-skip-'));
  const bin = path.join(home, 'bin');
  const log = path.join(home, 'calls.log');
  fs.mkdirSync(bin);
  for (const name of ['claude', 'npx', 'git', 'orca']) { // orca: never this machine's real one (#728)
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, `${name}.cmd`), `@echo off\r\necho ${name} %*>> "${log}"\r\nexit /b 0\r\n`);
  }
  return { home, bin, log };
}
const lean = (s, args) => {
  // Keep the rest of PATH: Windows needs System32 (cmd.exe) to run the .cmd stubs. Windows spells the key `Path`.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  const r = spawnSync(process.execPath, [LEAN, '--home', s.home, '--yes', '--no-core', '--no-bun', '--no-gh', ...args], {
    encoding: 'utf8', timeout: 180000,
    env: { ...env, PATH: [s.bin, process.env.PATH].join(path.delimiter), LEAN_AGENTS_NODE: process.execPath },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
};
const stateFile = (s) => path.join(s.home, '.config', 'lean-agents', 'state.json');
const readState = (s) => JSON.parse(fs.readFileSync(stateFile(s), 'utf8'));
const seed = (s, edit) => { const st = readState(s); edit(st); fs.writeFileSync(stateFile(s), JSON.stringify(st)); };
const calls = (s) => (fs.existsSync(s.log) ? fs.readFileSync(s.log, 'utf8') : '');
const planned = (s) => JSON.parse(lean(s, ['--update', '--dry-run', '--json'])).commands.map((c) => c.desc);

// A first install with stubs writes a real state.json with ok records; `edit` seeds the case.
function updated(edit, check) {
  const s = sandbox();
  try {
    lean(s, ['--agents', 'claude', '--tools', 'caveman,ponytail']);
    assert.ok(readState(s).commands.some((c) => c.desc === CAVEMAN && c.ok));
    if (edit) seed(s, edit);
    const plan = planned(s);
    fs.rmSync(s.log, { force: true });
    const out = lean(s, ['--update']);
    check({ s, plan, out, log: calls(s), state: readState(s) });
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
}
// Windows stubs log each argument quoted ("add"), so quotes are optional; doesNotMatch then holds on Windows too.
const ranCaveman = /npx .*"?skills@[^\s"]+"? "?add"? .*caveman/;
const ranPonytail = /claude "?plugin"? "?install"? "?ponytail@ponytail/;

test('unchanged pins and an ok record: not run, not planned, record kept', () => {
  updated(null, ({ s, plan, log, state }) => {
    assert.doesNotMatch(log, ranCaveman);
    assert.doesNotMatch(log, ranPonytail);
    assert.ok(!plan.includes(CAVEMAN) && !plan.includes(PONYTAIL), plan.join('; '));
    for (const desc of [CAVEMAN, PONYTAIL]) {
      const rec = state.commands.filter((c) => c.desc === desc);
      assert.equal(rec.length, 1);
      assert.ok(rec[0].ok && rec[0].undo.length);
    }
    assert.match(lean(s, ['--uninstall', '--dry-run']), new RegExp(`undo: ${CAVEMAN}`));
  });
});

test('a changed pin still runs, and only that tool', () => {
  updated((st) => { st.pins.caveman = '0.0.1'; }, ({ plan, log }) => {
    assert.match(log, ranCaveman);
    assert.doesNotMatch(log, ranPonytail);
    assert.ok(plan.includes(CAVEMAN) && !plan.includes(PONYTAIL), plan.join('; '));
  });
});

test('a failed or missing earlier record still runs', () => {
  updated((st) => {
    st.commands.find((c) => c.desc === CAVEMAN).ok = false;
    st.commands = st.commands.filter((c) => c.desc !== PONYTAIL);
  }, ({ log }) => {
    assert.match(log, ranCaveman);
    assert.match(log, ranPonytail);
  });
});

test('state saved by another lean-agents version still runs', () => {
  updated((st) => { st.version = '0.0.1'; }, ({ log }) => {
    assert.match(log, ranCaveman);
    assert.match(log, ranPonytail);
  });
});

test('a plain re-run without --update still runs everything', () => {
  const s = sandbox();
  try {
    const args = ['--agents', 'claude', '--tools', 'caveman,ponytail'];
    lean(s, args);
    fs.rmSync(s.log, { force: true });
    lean(s, args);
    assert.match(calls(s), ranCaveman);
    assert.match(calls(s), ranPonytail);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

// lean.mjs runs main() on import, so evaluate just these two declarations from its source.
const pinSkip = new Function(`${/^const REPEATABLE = [\s\S]*?\n\n/m.exec(fs.readFileSync(LEAN, 'utf8').replace(/\r\n/g, '\n'))[0]}return pinSkip;`)();

test('only Skills CLI npx steps are skipped; another npx add, or a step with no run, is not', () => {
  const skip = (argv) => pinSkip({ tool: 't', desc: 'd', ...(argv && { run: [argv] }) }, new Set(), [{ desc: 'd', ok: true }]);
  assert.equal(skip(['npx', '-y', 'skills@1.8.1', 'add', 'repo']), true);
  assert.equal(skip(['npx', '-y', 'other-cli@1.0.0', 'add', 'repo']), false);
  assert.equal(skip(undefined), false);
});

test('a pinned step that is not repeatable still runs on --update', () => {
  const s = sandbox();
  try {
    const skill = path.join(s.home, '.agents', 'skills', 'i-have-adhd', 'SKILL.md'); // the stub claude installs no copy
    fs.mkdirSync(path.dirname(skill), { recursive: true });
    fs.writeFileSync(skill, '---\ndisable-model-invocation: true\n---\n');
    lean(s, ['--agents', 'claude', '--tools', 'i-have-adhd']);
    const LOAD = 'Let agents load the i-have-adhd skill';
    assert.ok(readState(s).commands.some((c) => c.desc === LOAD && c.ok));
    const plan = planned(s);
    assert.ok(plan.includes(LOAD) && !plan.includes('i-have-adhd plugin'), plan.join('; '));
    assert.match(lean(s, ['--update']), new RegExp(LOAD));
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('a moved orca-cli pin runs the Orca skill step', () => {
  const s = sandbox();
  try {
    lean(s, ['--agents', 'claude', '--tools', 'caveman', '--terminal', 'orca']);
    // #728: Orca's own installer replaces the Skills CLI step; its run is `orca skills install`, so the step is never pin-skipped.
    const ORCA = 'Orca skills (orca-cli, orchestration, orca-computer-use) for the selected agents, via `orca skills install`';
    assert.ok(planned(s).includes(ORCA), 'planned on --update even without a moved pin');
    seed(s, (st) => { st.pins['orca-cli'] = '0.0.1'; });
    assert.ok(planned(s).includes(ORCA));
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});
