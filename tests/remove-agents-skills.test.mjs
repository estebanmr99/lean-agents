// #832: --remove-agents <agent> undoes the lean-team and lean-update skills for that agent only. Their undo used to be
// `skills remove <name> -g -y` with no -a, which removed the skill from every agent while state.json kept the copy of the
// remaining agents. A --no-exec install never records commands, so every case here writes the state.json a real install
// saves (same shape as the records in scripts/lean.mjs:645 and the `ran` entry around :994) and plans with --dry-run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = ['lean-team', 'lean-update'];
const CLI = 'skills@1.10.1';
const SOURCE = 'https://github.com/org/lean-agents#v2.6.0';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'remove-agents-skills-'));
const stateFile = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const writeState = (home, state) => {
  fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true });
  fs.writeFileSync(stateFile(home), `${JSON.stringify(state, null, 2)}\n`);
};
const lean = (home, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--lang', 'en', ...args], {
  encoding: 'utf8',
  env: { PATH: process.env.PATH, HOME: home },
});
// The `ran` entry a real install saves for one skill command; `undoAgent` is the Skills CLI name its undo names.
const skillRecord = (name, cli, agent, undoAgent) => ({
  tool: name,
  desc: `${name} skill for ${agent}`,
  ok: true,
  undo: [['npx', '-y', CLI, 'remove', name, ...(undoAgent ? ['-a', undoAgent] : []), '-g', '-y']],
  agent,
  filesOnly: true,
  run: [['npx', '-y', CLI, 'add', SOURCE, '--skill', name, '-a', agent, '-g', '-y']],
});
// What a 2.6.0 install saved: the agent-less undo and no `agent` on the record.
const oldRecord = (name, agent) => {
  const { agent: _dropped, ...rec } = skillRecord(name, CLI, agent, null);
  return rec;
};
// The options and the marked file records a real --no-exec install saves for these agents, read from it, not copied by
// hand. The records keep the install's temp paths, so the fixture state.json lives in that same HOME.
const savedInstall = (home) => {
  const r = lean(home, '--no-exec', '--yes', '--agents', 'claude,opencode-v2', '--tools', 'lean-team', '--privacy', 'standard');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const { files, options } = JSON.parse(fs.readFileSync(stateFile(home), 'utf8'));
  return { options, files };
};
// (a) the current shape for claude and opencode-v2.
const state = (home, records = (name, agent) => skillRecord(name, CLI, agent, agent)) => ({
  version: 1,
  installedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...savedInstall(home),
  commands: [
    // A custom skill (#816) keeps its own undo: the uninstall rewrite is only for the lean skills.
    { ...skillRecord('mine', CLI, 'opencode', 'opencode'), customSkill: 'mine', agent: 'opencode-v2' },
    skillRecord('setup-doctor', CLI, 'claude-code', 'claude-code'),
    ...SKILLS.map((name) => records(name, 'claude-code')),
    skillRecord('setup-doctor', CLI, 'opencode', 'opencode'),
    ...SKILLS.map((name) => records(name, 'opencode')),
  ],
});
// Planned `skills remove <name>` lines of a --remove-agents plan (the indented `$ ...` lines under `- undo:`).
const removes = (stdout, name) => stdout.split('\n').filter((l) => l.includes(' remove ') && l.trimStart().startsWith('$')).filter((l) => l.includes(` remove ${name} `));
// `-a <value>` of a planned `skills remove`, or null when the undo is agent-less.
const removeAgent = (line) => {
  const argv = line.trim().split(/\s+/);
  assert.ok(argv.includes('remove'), `not a skills remove: ${line}`);
  return argv.includes('-a') ? argv[argv.indexOf('-a') + 1] : null;
};

for (const name of SKILLS) {
  // (a) Pins the shape: only the claude record matches, its undo names that agent's Skills CLI folder (so the opencode
  // copy and the shared folder stay), and it drops claude's record. Current records and 2.6.0 ones must plan the same.
  test(`#832 --remove-agents claude undoes ${name} for claude only and keeps the opencode records`, () => {
    for (const records of [undefined, oldRecord]) {
      const home = tmp();
      try {
        const S = state(home, records);
        writeState(home, S);
        const r = lean(home, '--remove-agents', 'claude', '--dry-run', '--no-exec', '--yes');
        assert.equal(r.status, 0, r.stderr + r.stdout);
        assert.match(r.stdout, new RegExp(`undo: ${name} skill for claude-code`), 'the claude record is not undone');
        assert.doesNotMatch(r.stdout, new RegExp(`undo: ${name} skill for opencode`), 'the opencode record is undone too');
        const mine = removes(r.stdout, name);
        assert.deepEqual(mine.map(removeAgent), ['claude-code'], `not one claude-code undo: ${mine.join('\n')}`);
        assert.deepEqual(fs.readFileSync(stateFile(home), 'utf8'), `${JSON.stringify(S, null, 2)}\n`, 'dry run changes nothing');
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    }
  });

  // #832: the records it undid are dropped from state.json; the remaining agent's stay (a copy of a record must not keep
  // the original behind). `npx` is stubbed so no real Skills CLI runs.
  test(`#832 --remove-agents claude drops claude's ${name} record and keeps opencode's`, () => {
    const home = tmp();
    try {
      const bin = path.join(home, 'bin');
      fs.mkdirSync(bin);
      // A stub that does nothing: Windows needs the .cmd launcher, POSIX a one-word shebang.
      fs.writeFileSync(path.join(bin, 'stub.mjs'), '');
      if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'npx.cmd'), `@"${process.execPath}" "${path.join(bin, 'stub.mjs')}" %*\r\n`);
      else fs.writeFileSync(path.join(bin, 'npx'), `#!${process.execPath} ${path.join(bin, 'stub.mjs')}\n`, { mode: 0o755 });
      writeState(home, state(home));
      const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--lang', 'en', '--remove-agents', 'claude', '--yes'], {
        encoding: 'utf8',
        env: { ...process.env, PATH: process.platform === 'win32' ? `${bin};${process.env.PATH}` : `${bin}:${process.env.PATH}`, HOME: home, USERPROFILE: home },
      });
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const kept = JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).commands.map((c) => c.desc);
      assert.deepEqual(kept.filter((d) => d.startsWith(name)), [`${name} skill for opencode`], `only opencode's record should stay: ${kept.join(', ')}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
}

// (c) Pins --uninstall: every agent goes, so one agent-less `remove <skill> -g -y` per lean skill (the 2.6.0 shape) and
// no per-agent one; that is what drops ~/.agents/skills even while another skill agent's folder exists (#832).
// `npx` is stubbed to write its argv, so this checks what runs, not only what the plan prints.
test('#832 --uninstall runs one agent-less removal per lean skill and no per-agent one', () => {
  for (const records of [undefined, oldRecord]) {
    const home = tmp();
    try {
      const bin = path.join(home, 'bin');
      const log = path.join(home, 'argv.txt');
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, 'stub.mjs'), `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
      if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'npx.cmd'), `@"${process.execPath}" "${path.join(bin, 'stub.mjs')}" %*\r\n`);
      else fs.writeFileSync(path.join(bin, 'npx'), `#!${process.execPath} ${path.join(bin, 'stub.mjs')}\n`, { mode: 0o755 });
      writeState(home, state(home, records));
      const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--lang', 'en', '--uninstall', '--yes'], {
        encoding: 'utf8',
        env: { ...process.env, PATH: process.platform === 'win32' ? `${bin};${process.env.PATH}` : `${bin}:${process.env.PATH}`, HOME: home, USERPROFILE: home },
      });
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const ran = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((argv) => argv.includes('remove'));
      for (const name of [...SKILLS, 'setup-doctor']) {
        const mine = ran.filter((argv) => argv.includes(name));
        assert.deepEqual(mine.map((argv) => (argv.includes('-a') ? argv[argv.indexOf('-a') + 1] : null)), [null], `not one agent-less removal of ${name}: ${JSON.stringify(mine)}`);
      }
      assert.deepEqual(ran.filter((argv) => argv.includes('mine')).map((argv) => (argv.includes('-a') ? argv[argv.indexOf('-a') + 1] : null)), ['opencode'], 'a custom skill keeps its undo');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }
});

// #832: --remove-tools lean-team removes the skill for every agent too (one agent-less `remove lean-team -g -y`), so
// ~/.agents/skills/lean-team cannot stay behind with its record dropped. Every lean-team record goes, failed ones too;
// the other tools' records stay.
for (const records of [undefined, oldRecord]) {
  test(`#832 --remove-tools lean-team plans one agent-less removal and drops its records${records ? ' (2.6.0 records)' : ''}`, () => {
    const home = tmp();
    try {
      const bin = path.join(home, 'bin');
      const log = path.join(home, 'argv.txt');
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, 'stub.mjs'), `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
      if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'npx.cmd'), `@"${process.execPath}" "${path.join(bin, 'stub.mjs')}" %*\r\n`);
      else fs.writeFileSync(path.join(bin, 'npx'), `#!${process.execPath} ${path.join(bin, 'stub.mjs')}\n`, { mode: 0o755 });
      writeState(home, state(home, records));
      const env = { ...process.env, PATH: process.platform === 'win32' ? `${bin};${process.env.PATH}` : `${bin}:${process.env.PATH}`, HOME: home, USERPROFILE: home };
      const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--lang', 'en', ...args], { encoding: 'utf8', env });
      const plan = run('--remove-tools', 'lean-team', '--dry-run', '--no-exec', '--yes');
      assert.equal(plan.status, 0, plan.stderr + plan.stdout);
      const planned = removes(plan.stdout, 'lean-team');
      assert.deepEqual(planned.map(removeAgent), [null], `not one agent-less removal: ${planned.join('\n')}`);
      assert.doesNotMatch(plan.stdout, /undo: lean-update|undo: setup-doctor/, 'a tool nobody asked for is undone');
      const r = run('--remove-tools', 'lean-team', '--yes');
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const ran = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((argv) => argv.includes('remove'));
      assert.deepEqual(ran.filter((argv) => argv.includes('lean-team')).map((argv) => (argv.includes('-a') ? argv[argv.indexOf('-a') + 1] : null)), [null], `not one agent-less removal: ${JSON.stringify(ran)}`);
      const kept = JSON.parse(fs.readFileSync(stateFile(home), 'utf8')).commands.map((c) => c.desc);
      assert.deepEqual(kept.filter((d) => d.startsWith('lean-team')), [], `no lean-team record may stay: ${kept.join(', ')}`);
      assert.deepEqual(kept.filter((d) => d.startsWith('lean-update')), ['lean-update skill for claude-code', 'lean-update skill for opencode'], 'another tool lost its records');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
}
