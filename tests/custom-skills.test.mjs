// #816: custom skills from the same custom.json. The loader accepts a `skills` array next to `servers`, rejects a
// source without a #ref, with shell characters, or whose owner/repo/ref is a path or a flag, and a name that hits a
// built-in in any case or duplicates one in another case. The install plans one Skills CLI add per selected agent whose
// undo is a `skills remove`, and every record keeps the lean-agents agent ID. Temp HOME throughout; no real npx runs.
import { trackTemp } from './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAN = path.join(ROOT, 'scripts', 'lean.mjs');

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'custom-skills-'));
const defaultFile = (h) => path.join(h, '.config', 'lean-agents', 'custom.json');
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};
// The engine hands --custom-file to its child processes (NPM_CONFIG_ style), and this loader is never what these tests
// exercise: clear it so the default file under the temp HOME is the one read.
delete process.env.npm_config_custom_file;
const writeRaw = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
// A plain engine run: full env minus the real HOME, and no npx or claude on PATH (--no-exec, --dry-run in every plan).
function lean(h, args) {
  const env = hermeticEnv(h, { XDG_CONFIG_HOME: path.join(h, '.config') });
  return spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env });
}
const loader = () => import('../scripts/lib/custom-mcp.mjs');
const SKILL = { source: 'acme/skills#v1.2.0', skill: 'deploy-helper' };

test('#816 the loader returns { servers, skills } and both arrays are optional', async () => {
  const { loadCustomMcp } = await loader();
  const both = home();
  writeJson(defaultFile(both), { servers: [{ name: 'team', command: 'team-mcp' }], skills: [SKILL] });
  assert.deepEqual(loadCustomMcp({ home: both }), { servers: [{ name: 'team', command: 'team-mcp', args: [], env: {} }], skills: [SKILL] });
  // Skills only: no servers key at all.
  const only = home();
  writeJson(defaultFile(only), { skills: [SKILL] });
  assert.deepEqual(loadCustomMcp({ home: only }), { servers: [], skills: [SKILL] });
  // Servers only: unchanged from #730.
  const serversOnly = home();
  writeJson(defaultFile(serversOnly), { servers: [{ name: 'team', command: 'team-mcp' }] });
  assert.deepEqual(loadCustomMcp({ home: serversOnly }).skills, []);
  // $schema sits next to them.
  const schema = home();
  writeJson(defaultFile(schema), { $schema: 'https://example.invalid/custom.json', skills: [SKILL] });
  assert.deepEqual(loadCustomMcp({ home: schema }).skills, [SKILL]);
});

test('#816 rejects a skill source without a #ref, and one with shell characters', async () => {
  const { loadCustomMcp } = await loader();
  const bad = [
    'acme/skills', // no #ref: `skills add` would ignore @tag, so the ref is required
    'acme/skills@v1.2.0', // @tag instead of #ref
    'acme/skills#', // empty ref
    'acme#v1', // no repo
    'a/b/c#v1', // three segments
    '/skills#v1',
    'acme/skills#v1; rm -rf ~', // shell characters
    'acme/skills#`id`',
    'acme/skills#v1$(whoami)',
    'acme/skills#v1 && echo',
    'acme/skills#v1|cat',
  ];
  for (const source of bad) {
    const h = home();
    writeJson(defaultFile(h), { skills: [{ source, skill: 'deploy-helper' }] });
    assert.throws(() => loadCustomMcp({ home: h }), /source must be owner\/repo#ref/, JSON.stringify(source));
  }
  // A commit SHA and a slashed branch ref are refs too.
  const ok = home();
  writeJson(defaultFile(ok), { skills: [{ source: 'acme/skills#0123456789abcdef0123456789abcdef01234567', skill: 'a' }, { source: 'acme/mono#feature/x', skill: 'b' }] });
  assert.deepEqual(loadCustomMcp({ home: ok }).skills.map((s) => s.skill), ['a', 'b']);
});

test('#816 rejects a skill name lean-agents installs itself in any case, and two names that differ only in case', async () => {
  const { loadCustomMcp } = await loader();
  // macOS and Windows filesystems ignore case, so Lean-Team lands on lean-team's folder and its undo would remove it.
  for (const name of ['Lean-Team', 'CAVEMAN', 'I-Have-Adhd', 'orca-CLI']) {
    const h = home();
    writeJson(defaultFile(h), { skills: [{ source: 'acme/skills#v1', skill: name }] });
    assert.throws(() => loadCustomMcp({ home: h }), /built-in/, name);
  }
  // The two would share one folder: the first install would be overwritten by the second.
  const h = home();
  writeJson(defaultFile(h), { skills: [{ source: 'acme/skills#v1', skill: 'deploy-helper' }, { source: 'acme/skills#v1', skill: 'Deploy-Helper' }] });
  assert.throws(() => loadCustomMcp({ home: h }), /duplicate skill "Deploy-Helper"/);
  // Case still works for a name that collides with nothing.
  const ok = home();
  writeJson(defaultFile(ok), { skills: [{ source: 'acme/skills#v1', skill: 'Deploy-Helper' }] });
  assert.equal(loadCustomMcp({ home: ok }).skills[0].skill, 'Deploy-Helper');
});

test('#816 rejects a source whose owner, repo or ref is a path or a flag', async () => {
  const { loadCustomMcp } = await loader();
  const bad = [
    ['-a/repo#v1', /source must be owner\/repo#ref/], // `git clone -a/repo` would read -a as a flag
    ['--copy/repo#v1', /source must be owner\/repo#ref/],
    ['../repo#v1', /source must be owner\/repo#ref/],
    ['./repo#v1', /source must be owner\/repo#ref/],
    ['acme/..#v1', /repo "acme\/\.\." must be/],
    ['acme/repo#../v1', /ref "\.\.\/v1" must be/],
    ['acme/repo#-v1', /ref "-v1" must be/],
    ['acme/repo#/v1', /ref "\/v1" must be/],
    ['acme/repo#v1/', /ref "v1\/" must be/],
    ['acme/repo#v1//x', /ref "v1\/\/x" must be/],
  ];
  for (const [source, re] of bad) {
    const h = home();
    writeJson(defaultFile(h), { skills: [{ source, skill: 'deploy-helper' }] });
    assert.throws(() => loadCustomMcp({ home: h }), re, source);
  }
  const ok = home();
  writeJson(defaultFile(ok), { skills: [{ source: 'acme/skills#v1.2.0', skill: 'a' }, { source: 'acme/skills#0123456789abcdef0123456789abcdef01234567', skill: 'b' }, { source: 'acme/mono#feature/x', skill: 'c' }] });
  assert.deepEqual(loadCustomMcp({ home: ok }).skills.map((s) => s.source), ['acme/skills#v1.2.0', 'acme/skills#0123456789abcdef0123456789abcdef01234567', 'acme/mono#feature/x']);
});

test('#816 rejects a bad skill name, an unknown key, a duplicate and a built-in name', async () => {
  const { loadCustomMcp, BUILTIN_SKILL_NAMES } = await loader();
  const bad = [
    [[{ source: 'acme/skills#v1' }], /skill must match/],
    [[{ source: 'acme/skills#v1', skill: 'a b' }], /skill must match/],
    [[{ source: 'acme/skills#v1', skill: '-x' }], /skill must match/],
    [[{ source: 'acme/skills#v1', skill: 'x', repo: 'y' }], /unknown key repo/],
    [[{ source: 'acme/skills#v1', skill: 'x' }, { source: 'acme/skills#v2', skill: 'x' }], /duplicate skill/],
    [['not-an-object'], /must be an object/],
  ];
  for (const [entry, re] of bad) {
    const h = home();
    writeJson(defaultFile(h), { skills: entry });
    assert.throws(() => loadCustomMcp({ home: h }), re, JSON.stringify(entry));
  }
  // Every skill lean-agents installs itself: its own undo would remove the custom one.
  for (const name of BUILTIN_SKILL_NAMES) {
    const h = home();
    writeJson(defaultFile(h), { skills: [{ source: 'acme/skills#v1', skill: name }] });
    assert.throws(() => loadCustomMcp({ home: h }), /built-in/, name);
  }
  // Every name lean-agents installs itself: the skills in this repo, the ones pinned from upstream, and Orca's.
  assert.deepEqual(BUILTIN_SKILL_NAMES, ['lean-team', 'lean-update', 'setup-doctor', 'clean-slate', 'caveman', 'caveman-compress', 'caveman-stats', 'ultracave', 'megacave', 'i-have-adhd', 'orca-cli', 'orchestration', 'orca-computer-use']);
  const { ORCA_SKILLS } = await import('../scripts/lib/terminals.mjs');
  for (const name of ORCA_SKILLS) assert.ok(BUILTIN_SKILL_NAMES.includes(name), `${name} is installed by lean-agents`);
  // A key that is not an array is an error, and a file with neither array is still an error.
  const h1 = home();
  writeJson(defaultFile(h1), { skills: {} });
  assert.throws(() => loadCustomMcp({ home: h1 }), /"skills" must be an array/);
  const h2 = home();
  writeJson(defaultFile(h2), { $schema: 'x' });
  assert.throws(() => loadCustomMcp({ home: h2 }), /needs a "servers" array, a "skills" array, or both/);
});

test('#816 customSkillCommands: one add and one per-agent undo for each selected agent, through the shared SKILLS_AGENT map', async () => {
  const { customSkillCommands } = await loader();
  const { SKILLS_AGENT } = await import('../scripts/lib/lean-team.mjs');
  const cmds = customSkillCommands(['claude', 'opencode-v2'], [SKILL]);
  assert.equal(cmds.length, 2, 'one step per agent');
  // The record keeps the lean-agents ID (what --remove-agents matches on); only the Skills CLI words use its -a name.
  for (const [i, [id, agent]] of [['claude', 'claude-code'], ['opencode-v2', 'opencode']].entries()) {
    const c = cmds[i];
    assert.equal(c.desc, `custom skill deploy-helper for ${agent} (acme/skills#v1.2.0)`);
    assert.equal(c.filesOnly, true);
    assert.equal(c.optional, true);
    assert.equal(c.tool, undefined, 'a declared skill is not a tool');
    assert.equal(c.customSkill, 'deploy-helper', 'the record marks it as a custom skill');
    assert.equal(c.agent, id, 'the record keeps the lean-agents agent ID');
    assert.equal(c.run.length, 1);
    assert.equal(c.run[0][0], 'npx');
    assert.equal(c.run[0][1], '-y');
    assert.match(c.run[0][2], /^skills@\d/);
    assert.deepEqual(c.run[0].slice(3), ['add', 'acme/skills#v1.2.0', '--skill', 'deploy-helper', '-a', agent, '-g', '-y']);
    // Per agent: dropping one agent must not take the skill away from the others.
    assert.deepEqual(c.undo, [['npx', '-y', c.run[0][2], 'remove', 'deploy-helper', '-a', agent, '-g', '-y']]);
  }
  assert.equal(SKILLS_AGENT.claude, 'claude-code', 'the mapping is the exported lean-team one');
  assert.deepEqual(customSkillCommands(['unknown-agent'], [SKILL]), [], 'an agent the Skills CLI does not know is skipped');
  // Same agent twice: one step, keyed by the lean-agents ID.
  assert.deepEqual(customSkillCommands(['claude', 'claude'], [SKILL]).map((c) => c.agent), ['claude']);
});

const plan = (h, args) => {
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--json', ...args]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

// A stub `npx` on PATH (a .cmd launcher on Windows): the engine runs the planned Skills CLI steps for real (no shell, it
// hands the words to Node), so state.json gets the same records a real install writes. Nothing is downloaded or run by
// a real Skills CLI.
const stubNpx = (h) => {
  const bin = trackTemp(path.join(path.dirname(h), `${path.basename(h)}-bin`));
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(h, 'npx-calls.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  // `#!<node> <script>` is one shebang word on macOS/Linux: the log goes in the script, not the launcher line.
  fs.writeFileSync(path.join(bin, 'stub.mjs'), `import fs from 'node:fs';\nconst log = ${JSON.stringify(log)};\nfs.appendFileSync(log, ${'`${JSON.stringify(process.argv.slice(2))}\\n`'});\n`);
  // POSIX shebangs allow one word after `#!`: no quotes there (the paths have no spaces in a temp dir), and the log
  // goes in the script. Windows gets a .cmd launcher instead.
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'npx.cmd'), `@"${process.execPath}" "${path.join(bin, 'stub.mjs')}" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'npx'), `#!${process.execPath} ${path.join(bin, 'stub.mjs')}\n`, { mode: 0o755 });
  // Windows: the hermetic PATH plus the stub bin in front (a .cmd is found through PATHEXT), and SystemRoot is needed
  // to start a program at all.
  if (process.platform === 'win32') {
    const SystemRoot = process.env.SystemRoot || 'C:\\Windows';
    return {
      log,
      env: hermeticEnv(h, { XDG_CONFIG_HOME: path.join(h, '.config'), PATH: `${bin}${path.delimiter}${path.join(SystemRoot, 'System32')}`, PATHEXT: process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD', SystemRoot }),
      calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []),
    };
  }
  return {
    log,
    env: hermeticEnv(h, { XDG_CONFIG_HOME: path.join(h, '.config'), PATH: bin }),
    // What the stub was asked, one word list per call.
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
};

// The words of a stubbed call from the Skills CLI verb: `npx -y <spec>` (and argv[0] on Windows' .cmd path) dropped.
const argv = (w) => w.slice(w.indexOf('add') >= 0 && w.indexOf('add') <= 3 ? w.indexOf('add') : w.indexOf('remove'));
// The Skills CLI verb and skill of a stubbed call (`npx -y skills add <src> --skill <name>`).
const verb = (w) => [w[0], w[1]];
const skillOf = (w) => w[w.indexOf('--skill') + 1];
// `-a claude-code` / `-a opencode`: what the Skills CLI was told to install for.
const agentOf = (w) => w[w.indexOf('-a') + 1];

test('#816 a dry run shows the skill add for both agents and reports it in --json', () => {
  const h = home();
  writeJson(defaultFile(h), { skills: [SKILL] });
  const r = lean(h, ['--yes', '--no-exec', '--dry-run', '--agents', 'claude,opencode-v2']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /custom skill deploy-helper for claude-code \(acme\/skills#v1\.2\.0\)/);
  assert.match(r.stdout, /custom skill deploy-helper for opencode \(acme\/skills#v1\.2\.0\)/);
  const out = plan(h, ['--agents', 'claude,opencode-v2']);
  assert.deepEqual(out.customSkills, [SKILL]);
  const adds = out.commands.filter((c) => c.desc.startsWith('custom skill deploy-helper for '));
  assert.equal(adds.length, 2, 'one add per selected agent');
  for (const c of adds) assert.deepEqual(c.run[0].slice(3, 6), ['add', 'acme/skills#v1.2.0', '--skill']);
});

test('#816 one server and one skill in one file: both are planned, and a bad skill stops the run before writing', () => {
  const h = home();
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp' }], skills: [SKILL] });
  const out = plan(h, ['--agents', 'claude,opencode-v2']);
  assert.equal(out.customMcp[0].name, 'team');
  assert.deepEqual(out.customSkills, [SKILL]);
  assert.ok(out.commands.some((c) => c.desc === 'custom skill deploy-helper for claude-code (acme/skills#v1.2.0)'), 'servers and skills share the file');
  const bad = home();
  writeJson(defaultFile(bad), { servers: [], skills: [{ source: 'acme/skills', skill: 'deploy-helper' }] });
  const r = lean(bad, ['--yes', '--no-exec', '--agents', 'claude']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /source must be owner\/repo#ref/);
  assert.equal(fs.existsSync(path.join(bad, '.claude')), false, 'nothing was written');
});

test('#816 a real install runs one add per agent, saves the declared skill, and --uninstall undoes it', () => {
  const h = home();
  const stub = stubNpx(h);
  const run = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env: stub.env });
  writeJson(defaultFile(h), { skills: [SKILL] });
  const r0 = run(['--yes', '--agents', 'claude,opencode-v2', '--no-tools']);
  assert.equal(r0.status, 0, r0.stdout.slice(-1500) + r0.stderr);
  // The log proves the stub ran (otherwise "no add" would pass for the wrong reason).
  const all = stub.calls();
  assert.ok(all.length, `the stub npx ran\n${r0.stdout}`);
  const adds = all.map(argv).filter((w) => verb(w)[0] === 'add' && skillOf(w) === 'deploy-helper');
  assert.equal(adds.length, 2, `one add per agent\n${JSON.stringify(all.map(argv))}\n${r0.stdout}\n${r0.stderr}`);
  assert.deepEqual(adds.map(agentOf).sort(), ['claude-code', 'opencode'], 'Claude Code and OpenCode 2');
  for (const w of adds) assert.deepEqual(w, ['add', 'acme/skills#v1.2.0', '--skill', 'deploy-helper', '-a', agentOf(w), '-g', '-y']);
  const state = JSON.parse(fs.readFileSync(path.join(h, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual(state.options.customSkills, [SKILL], 'the install saves the declared skills');
  assert.deepEqual(state.commands.filter((c) => c.customSkill === 'deploy-helper').map((c) => c.agent).sort(), ['claude', 'opencode-v2'], 'each agent step keeps its record, keyed by the lean-agents agent ID');
  // The file is gone by uninstall time in the real world; the saved record must still plan and run the undo.
  fs.rmSync(defaultFile(h));
  const planOut = run(['--uninstall', '--yes', '--dry-run']);
  assert.equal(planOut.status, 0, planOut.stdout.slice(-1500) + planOut.stderr);
  // The plan lists each agent's undo (the run below prints the argv it executes).
  const planRows = planOut.stdout.split('\n').filter((l) => /- undo: custom skill deploy-helper for \S+ \(acme\/skills#v1\.2\.0\)/.test(l));
  assert.equal(planRows.length, 2, `the skill's undo is planned per agent from state.json\n${planOut.stdout}`);
  const r1 = run(['--uninstall', '--yes']);
  assert.equal(r1.status, 0, r1.stdout.slice(-1500) + r1.stderr);
  const removes = stub.calls().map(argv).filter((w) => verb(w)[0] === 'remove' && verb(w)[1] === 'deploy-helper');
  assert.deepEqual(removes.map(agentOf).sort(), ['claude-code', 'opencode'], `one remove per agent\n${JSON.stringify(removes)}\n${r1.stdout}`);
  assert.equal(fs.existsSync(path.join(h, '.config', 'lean-agents', 'state.json')), false, 'the install is undone');
});

// The plan is the whole install; a record is written only by a real run, so this stubs npx like the test above.
test('#816 --remove-agents plans and runs only the dropped agent\'s skill removal', () => {
  const h = home();
  const stub = stubNpx(h);
  const stateFile = path.join(h, '.config', 'lean-agents', 'state.json');
  const run = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env: stub.env });
  writeJson(defaultFile(h), { skills: [SKILL] });
  const r0 = run(['--yes', '--agents', 'claude,opencode-v2', '--no-tools']);
  assert.equal(r0.status, 0, r0.stdout.slice(-1500) + r0.stderr);
  const planOut = run(['--remove-agents', 'opencode-v2', '--yes', '--dry-run']);
  assert.equal(planOut.status, 0, planOut.stdout.slice(-1500) + planOut.stderr);
  const rows = planOut.stdout.split('\n').filter((l) => /remove deploy-helper -a \S+ -g -y$/.test(l));
  assert.equal(rows.length, 1, `only the dropped agent's removal is planned\n${planOut.stdout}`);
  assert.match(rows[0], /-a opencode -g -y$/, 'the dropped agent (opencode), not claude-code');
  // custom.json gone: the removal comes from the recorded commands, never from the file.
  fs.rmSync(defaultFile(h));
  const r1 = run(['--remove-agents', 'opencode-v2', '--yes']);
  assert.equal(r1.status, 0, r1.stdout.slice(-1500) + r1.stderr);
  const removes = stub.calls().map(argv).filter((w) => verb(w)[0] === 'remove' && verb(w)[1] === 'deploy-helper');
  assert.deepEqual(removes.map(agentOf), ['opencode'], `the dropped agent's step is undone once\n${JSON.stringify(removes)}\n${r1.stdout}`);
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const kept = state.commands.filter((c) => c.customSkill === 'deploy-helper');
  assert.deepEqual(kept.map((c) => c.agent), ['claude'], "the remaining agent's record stays");
  // claude states the same servers and skills, so a re-plan keeps the two; a later --remove-agents still sees it.
  assert.deepEqual(state.options.customSkills, [SKILL], 'the declared skill stays for the remaining agent');
});

// Both agents install the skill; then --update sees a bumped ref or no skill at all, and --remove-agents claude must still
// find claude's own records, which are keyed by the lean-agents agent ID every other per-agent record uses.
test('#816 after --update, --remove-agents drops the claude skill record and keeps the opencode one', () => {
  for (const next of [[{ source: 'acme/skills#v2', skill: 'deploy-helper' }], []]) {
    const h = home();
    const stub = stubNpx(h);
    const stateFile = path.join(h, '.config', 'lean-agents', 'state.json');
    const run = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env: stub.env });
    writeJson(defaultFile(h), { skills: [SKILL] });
    const r0 = run(['--yes', '--agents', 'claude,opencode-v2', '--no-tools']);
    assert.equal(r0.status, 0, r0.stdout.slice(-1500) + r0.stderr);
    writeJson(defaultFile(h), { skills: next });
    const r1 = run(['--update', '--yes']);
    assert.equal(r1.status, 0, r1.stdout.slice(-1500) + r1.stderr);
    fs.rmSync(defaultFile(h), { force: true });
    const planOut = run(['--remove-agents', 'claude', '--yes', '--dry-run']);
    assert.equal(planOut.status, 0, planOut.stdout.slice(-1500) + planOut.stderr);
    const rows = planOut.stdout.split('\n').filter((l) => /remove deploy-helper -a \S+ -g -y$/.test(l));
    assert.equal(rows.length, 1, `only claude's removal is planned, next=${JSON.stringify(next)}\n${planOut.stdout}`);
    assert.match(rows[0], /-a claude-code -g -y$/, 'claude-code, not opencode');
    const r2 = run(['--remove-agents', 'claude', '--yes']);
    assert.equal(r2.status, 0, r2.stdout.slice(-1500) + r2.stderr);
    const removes = stub.calls().map(argv).filter((w) => verb(w)[0] === 'remove' && verb(w)[1] === 'deploy-helper');
    assert.ok(removes.some((w) => agentOf(w) === 'claude-code'), `claude-code's removal ran\n${JSON.stringify(removes)}\n${r2.stdout}`);
    assert.equal(removes.some((w) => agentOf(w) === 'opencode'), false, `opencode's stays\n${JSON.stringify(removes)}`);
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(state.commands.some((c) => c.agent === 'claude' && c.customSkill), false, "claude's record is gone");
    assert.equal(state.commands.some((c) => c.agent === 'opencode-v2' && c.customSkill), true, "opencode's record stays");
  }
});

test('#816 a ref bump leaves one skill record per agent in state.json', () => {
  const h = home();
  const stub = stubNpx(h);
  const stateFile = path.join(h, '.config', 'lean-agents', 'state.json');
  const run = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env: stub.env });
  const skills = () => JSON.parse(fs.readFileSync(stateFile, 'utf8')).commands.filter((c) => c.customSkill === 'deploy-helper').map((c) => [c.agent, c.desc]);
  writeJson(defaultFile(h), { skills: [SKILL] });
  const r0 = run(['--yes', '--agents', 'claude,opencode-v2', '--no-tools']);
  assert.equal(r0.status, 0, r0.stdout.slice(-1500) + r0.stderr);
  assert.equal(skills().length, 2, 'one record per agent');
  writeJson(defaultFile(h), { skills: [{ source: 'acme/skills#v2.0.0', skill: 'deploy-helper' }] });
  const r1 = run(['--update', '--yes']);
  assert.equal(r1.status, 0, r1.stdout.slice(-1500) + r1.stderr);
  const after = skills();
  assert.deepEqual(after.map(([agent]) => agent).sort(), ['claude', 'opencode-v2'], `one record per agent, not the old and the new\n${JSON.stringify(after)}\n${r1.stdout}`);
  for (const [, desc] of after) assert.match(desc, /\(acme\/skills#v2\.0\.0\)$/, 'the record names the new ref');
});

test('#816 the doctor lists the custom skill each install record names, with no file read', async () => {
  const { checkCustomMcp } = await import('../scripts/lib/doctor.mjs');
  const rows = [];
  checkCustomMcp({ home: home(), state: { commands: [
    { desc: 'custom skill deploy-helper for claude-code (acme/skills#v1.2.0)', customSkill: 'deploy-helper', agent: 'claude-code', ok: true, undo: [] },
    { desc: 'custom skill deploy-helper for opencode (acme/skills#v1.2.0)', customSkill: 'deploy-helper', agent: 'opencode', ok: true, undo: [] },
  ] }, platform: 'darwin' }, (name, status, detail) => rows.push({ name, status, detail }));
  assert.deepEqual(rows.map((r) => [r.name, r.status]), [['custom skills', 'ok']]);
  assert.match(rows[0].detail, /deploy-helper/, 'the name, listed once');
  assert.doesNotMatch(rows[0].detail, /deploy-helper, deploy-helper/);
  assert.match(rows[0].detail, /custom\.json/, 'names the file it is declared in');
  // A record whose step failed is not listed as installed.
  const failed = [];
  checkCustomMcp({ home: home(), state: { commands: [{ desc: 'custom skill gone for claude-code (acme/skills#v1)', customSkill: 'gone', ok: false }] }, platform: 'darwin' }, (...r) => failed.push(r));
  assert.equal(failed.some(([name]) => name === 'custom skills'), false);
});

test('#816 --doctor lists the custom skill names with no network', () => {
  const h = home();
  writeJson(defaultFile(h), { skills: [SKILL] });
  // A stub `npx` runs the Skills CLI step for real (the engine hands it the words, no shell), so state.json records it.
  const stub = stubNpx(h);
  const r0 = spawnSync(process.execPath, [LEAN, '--home', h, '--yes', '--agents', 'claude', '--no-tools'], { encoding: 'utf8', env: stub.env });
  assert.equal(r0.status, 0, r0.stdout.slice(-800) + r0.stderr);
  // Remove the file: the doctor's skill row comes from state.json, so it must not need to read it.
  fs.rmSync(defaultFile(h));
  const d = spawnSync(process.execPath, [LEAN, '--home', h, '--doctor', '--no-mcp'], { encoding: 'utf8', env: stub.env });
  const row = d.stdout.split('\n').find((l) => /^(ok|note|error)\s+custom skills\s/.test(l));
  assert.ok(row, `the doctor has a custom skills row\n${d.stdout}\n${d.stderr}`);
  assert.match(row, /deploy-helper/);
  assert.doesNotMatch(d.stdout + d.stderr, /file not found|ENOENT|no such file/, 'no custom.json needed for the row');
});

test('#816 a skill entry that is not an object is named in the error like a server entry', async () => {
  const { loadCustomMcp } = await loader();
  const h = home();
  writeRaw(defaultFile(h), '{ "skills": [ "acme/skills#v1" ] }');
  assert.throws(() => loadCustomMcp({ home: h }), /skills\[0\]: each skill must be an object/);
});

// Lesson 2 of #730: the untagged-desc fallback of --remove-tools must not match a declared skill by its name inside a
// command description. A custom skill named after a tool (caveman.extra) is never offered as that tool.
test('#816 --remove-tools caveman keeps a custom skill named caveman.extra', () => {
  const h = home();
  const stub = stubNpx(h);
  const run = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env: stub.env });
  // A stub `claude` (found through PATHEXT like the real one) so Context Mode's own step does not block the install here.
  const bin = trackTemp(path.join(path.dirname(h), `${path.basename(h)}-bin`));
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'claude.cmd'), '@exit /b 0\r\n');
  else fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeJson(defaultFile(h), { skills: [{ source: 'acme/skills#v1.2.0', skill: 'caveman.extra' }] });
  const r0 = run(['--yes', '--agents', 'claude', '--tools', 'caveman']);
  assert.ok(process.exitCode === undefined, 'no stub leaves a failed step behind for the runner');
  const stateFile = path.join(h, '.config', 'lean-agents', 'state.json');
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.ok(saved.commands.some((c) => c.customSkill === 'caveman.extra'), 'the install recorded the custom skill');
  const r1 = run(['--remove-tools', 'caveman', '--yes']);
  assert.equal(r1.status, 0, r1.stdout.slice(-1500) + r1.stderr);
  const removes = stub.calls().map(argv).filter((w) => verb(w)[0] === 'remove');
  assert.ok(removes.some((w) => verb(w)[1] === 'caveman'), `the caveman tool is removed\n${JSON.stringify(removes)}\n${r1.stdout}`);
  assert.equal(removes.some((w) => verb(w)[1] === 'caveman.extra'), false, `the custom skill stays\n${r1.stdout}`);
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(state.commands.some((c) => c.customSkill === 'caveman.extra'), true, 'its record stays too');
  assert.equal(state.options.customSkills.some((s) => s.skill === 'caveman.extra'), true, 'the declared skill stays');
});

// Lesson 4 of #730: a skill added between installs is recorded by --update even though no file action changed, so the
// doctor (which reads state.json, not the file) lists it.
test('#816 --update records a skill added to custom.json when nothing else changed', () => {
  const h = home();
  const stub = stubNpx(h);
  const run = (args) => spawnSync(process.execPath, [LEAN, '--home', h, ...args], { encoding: 'utf8', env: stub.env });
  // A stub `claude` answers `mcp get`, so the team server's add runs like a real install would.
  fs.mkdirSync(path.dirname(h), { recursive: true });
  const bin = trackTemp(path.join(path.dirname(h), `${path.basename(h)}-bin`));
  fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'claude.cmd' : 'claude'), process.platform === 'win32' ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // A real install with no skills: the state is never hand-seeded.
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp' }] });
  const r0 = run(['--yes', '--agents', 'claude', '--no-tools']);
  assert.equal(r0.status, 0, r0.stdout.slice(-1500) + r0.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(h, '.config', 'lean-agents', 'state.json'), 'utf8')).commands.some((c) => c.customSkill), false, 'no skill yet');
  writeJson(defaultFile(h), { servers: [{ name: 'team', command: 'team-mcp' }], skills: [SKILL] });
  const r1 = run(['--update', '--yes']);
  assert.equal(r1.status, 0, r1.stdout.slice(-1500) + r1.stderr);
  const state = JSON.parse(fs.readFileSync(path.join(h, '.config', 'lean-agents', 'state.json'), 'utf8'));
  assert.deepEqual(state.commands.filter((c) => c.customSkill).map((c) => c.customSkill), ['deploy-helper'], 'the step is recorded');
  assert.equal(state.commands.find((c) => c.customSkill)?.ok, true, 'and it ran');
  // The doctor reads the record, so the file is not needed for the row.
  fs.rmSync(defaultFile(h));
  const d = run(['--doctor', '--no-mcp']);
  const row = d.stdout.split('\n').find((l) => /^(ok|note|error)\s+custom skills\s/.test(l));
  assert.ok(row && /deploy-helper/.test(row), `the doctor lists the new skill\n${d.stdout}\n${d.stderr}`);
});
