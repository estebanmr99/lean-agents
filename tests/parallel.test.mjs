// Tests for the parallel sessions helper in throwaway git repos. No agent binary and no real HOME are used.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadWorkers, parseTask, tierOf, tierModel, buildWorkerCommand, instruction, start, status, merge, clean, leftovers, setSpawnDeps, deliveryCheck } from '../scripts/lib/parallel.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-par-')));
const sh = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const noWin = { skip: process.platform === 'win32' && 'stub agent is a shebang script' };

function repo() {
  const dir = path.join(tmp(), 'proj');
  fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  sh(dir, 'config', 'user.name', 'Test');
  sh(dir, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(dir, 'README.md'), 'hi\n');
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-qm', 'init');
  return dir;
}

// Tests never wait for real: the delivery check's sleep is a no-op unless a test counts it.
const noWait = { sleep: () => {} };

// Stub agent: reads the prompt file it is given, commits <task>.txt and reports done.
function stub(root) {
  const file = path.join(root, 'stub.mjs');
  fs.writeFileSync(file, `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const prompt = fs.readFileSync(process.argv[2], 'utf8');
const statusFile = prompt.match(/writing one line to (\\S+):/)[1];
const name = path.basename(path.dirname(process.argv[2]));
fs.writeFileSync(name + '.txt', name + '\\n');
for (const a of [['add', '.'], ['-c', 'user.name=Stub', '-c', 'user.email=stub@example.com', 'commit', '-qm', name]]) spawnSync('git', a);
fs.writeFileSync(statusFile, 'done\\n');
`);
  fs.chmodSync(file, 0o755);
  return file;
}

function tasks(dir, check) {
  return ['one', 'two'].map((n) => {
    const f = path.join(path.dirname(dir), `${n}.md`);
    fs.writeFileSync(f, `---\nrole: ${n === 'one' ? 'explore' : 'build'}\n${check ? `check: ${check}\n` : ''}---\nDo ${n}.\n`);
    return f;
  });
}


const waitDone = async (dir, n) => {
  for (let i = 0; i < 100 && status(dir).filter((w) => w.status === 'done').length < n; i++) await new Promise((r) => setTimeout(r, 100));
};

test('default tiers by role, override, and profile mapping', () => {
  assert.equal(tierOf({ name: 'a', role: 'plan' }), 'strong');
  assert.equal(tierOf({ name: 'a', role: 'build' }), 'balanced');
  assert.equal(tierOf({ name: 'a', role: 'research' }), 'cheap');
  assert.equal(tierOf({ name: 'a', role: 'build', tier: 'cheap' }), 'cheap');
  assert.equal(tierOf({ name: 'a', role: 'build' }, 'strong'), 'strong');
  assert.throws(() => tierOf({ name: 'a', role: 'build', tier: 'huge' }), /unknown tier/);
  assert.deepEqual(['cheap', 'balanced', 'strong'].map((t) => tierModel('claude', t)), ['haiku', 'sonnet', 'opus']);
  assert.equal(tierModel('opencode', 'cheap', 'opencode-go'), 'opencode-go/glm-5.3-flash');
});

test('worker commands are argv arrays with the model flag per agent', () => {
  const a = { name: 't', model: 'haiku', promptFile: '/p/task.md', base: 'main' };
  const claude = buildWorkerCommand({ ...a, agent: 'claude' });
  // origin/main pinned `--permission-mode plan`; the worker now gets acceptEdits so it can edit and commit (#759).
  assert.deepEqual(claude.slice(0, 6), ['claude', '--bg', '-n', 't', '--model', 'haiku']);
  assert.deepEqual(claude.slice(6), ['--permission-mode', 'acceptEdits', 'Read /p/task.md and follow it.']);
  assert.ok(claude.join(' ').includes('--model haiku'));
  assert.equal(claude.at(-1), 'Read /p/task.md and follow it.');
  const oc = buildWorkerCommand({ ...a, agent: 'opencode', model: 'p/m' });
  assert.ok(oc.join(' ').includes('-m p/m') && oc.join(' ').includes('-f /p/task.md'));
  const orca = buildWorkerCommand({ ...a, agent: 'orca' });
  assert.ok(orca.join(' ').includes('--model haiku') && orca.includes('--base-branch') && orca.includes('--json'));
});

// #756: Orca launches any installed harness; the name is the id `orca agent installed` prints.
test('#756: the Orca worker argv is built per agent, with the model flag only where Orca takes one', () => {
  const a = { name: 't', model: 'haiku', promptFile: '/p/task.md', base: 'main' };
  const first = ['orca', 'worktree', 'create', '--name', 't', '--agent'];
  const tail = ['--prompt', 'Read /p/task.md and follow it.', '--surface', 'terminal', '--base-branch', 'main', '--json'];
  assert.deepEqual(buildWorkerCommand({ ...a, agent: 'orca' }), [...first, 'claude', '--model', 'haiku', ...tail]);
  assert.deepEqual(buildWorkerCommand({ ...a, agent: 'orca', harness: 'opencode' }), [...first, 'opencode2', ...tail]);
  assert.deepEqual(buildWorkerCommand({ ...a, agent: 'orca', harness: 'antigravity' }), [...first, 'antigravity', ...tail]);
  assert.deepEqual(buildWorkerCommand({ ...a, agent: 'orca', harness: 'claude' }), buildWorkerCommand({ ...a, agent: 'orca' }));
  assert.throws(() => buildWorkerCommand({ ...a, agent: 'orca', harness: 'copilot' }), /unknown Orca agent "copilot" \(use claude, opencode or antigravity\)/);
});

// #759: the worker must be able to edit and commit, so no plan mode and no bypass flag.
test('#759: the Claude worker edits without plan mode (acceptEdits, not bypassPermissions)', () => {
  const a = { name: 't', model: 'haiku', promptFile: '/p/task.md', base: 'main' };
  const claude = buildWorkerCommand({ ...a, agent: 'claude' });
  assert.deepEqual(claude, ['claude', '--bg', '-n', 't', '--model', 'haiku', '--permission-mode', 'acceptEdits', 'Read /p/task.md and follow it.']);
  assert.ok(!claude.join(' ').includes('bypassPermissions') && !claude.join(' ').includes('plan'));
  const orca = buildWorkerCommand({ ...a, agent: 'orca' });
  assert.ok(!orca.join(' ').includes('permission-mode'), 'Orca picks its own permission mode');
});

// #756 fix round: an empty or unknown --orca-agent is an error, before any git or Orca call and before any file write.
test('#756: an empty or unknown --orca-agent fails before a git call or a file write', () => {
  const dir = repo();
  const before = sh(dir, 'status', '--porcelain');
  const calls = [];
  const run = (argv) => {
    calls.push(argv);
    if (argv[0] === 'git') return spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
    return { status: 0, stdout: '{}', stderr: '' };
  };
  setSpawnDeps({ run, ...noWait, find: (bin) => (['orca', 'git'].includes(bin) ? bin : null) });
  try {
    const [one] = tasks(dir);
    assert.throws(() => start(dir, [one], { agent: 'orca', orcaAgent: '' }), /--orca-agent needs a value \(claude, opencode or antigravity\)/);
    assert.throws(() => start(dir, [one], { agent: 'orca', orcaAgent: 'copilot' }), /unknown Orca agent "copilot"/);
    assert.deepEqual(calls, [], 'no git or Orca call');
    assert.equal(sh(dir, 'status', '--porcelain'), before, 'no file written');
    assert.equal(fs.existsSync(path.join(dir, '.git', 'lean-agents')), false, 'no state dir written');
    assert.equal(fs.existsSync(`${dir}.lean`), false, 'no worktree');
  } finally {
    setSpawnDeps();
  }
});

// #756 fix round: only Claude has a model flag through Orca; the others record no model, so nothing is printed.
test('#756: a harness without a model flag records model null', () => {
  const dir = repo();
  const tasksDir = path.dirname(dir);
  const [one] = tasks(dir);
  const calls = [];
  const run = (argv) => {
    calls.push(argv);
    if (argv[0] === 'git') return spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
    if (argv[0] === 'orca' && argv[1] === 'terminal') return { status: 0, stdout: JSON.stringify({ result: { terminal: { tail: [] } } }), stderr: '' };
    return { status: 0, stdout: '{}', stderr: '' };
  };
  setSpawnDeps({ run, ...noWait, find: (bin) => (['orca', 'git'].includes(bin) ? bin : null) });
  try {
    for (const harness of ['opencode', 'antigravity']) {
      const name = `${harness}-task`;
      sh(dir, 'worktree', 'add', '-q', '-b', `lean/${name}`, path.join(`${dir}.lean`, name));
      fs.writeFileSync(path.join(tasksDir, `${name}.md`), 'Do it.\n');
      const [w] = start(dir, [path.join(tasksDir, `${name}.md`)], { agent: 'orca', orcaAgent: harness });
      assert.equal(w.model, null, `${harness} has no model flag`);
      assert.ok(!calls.filter((c) => c[1] === 'worktree' && c[2] === 'create').at(-1).includes('--model'));
    }
  } finally {
    setSpawnDeps();
  }
});

test('task file parsing rejects unsafe names', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'Bad Name.md'), 'x');
  assert.throws(() => parseTask(path.join(d, 'Bad Name.md')), /lowercase/);
});

test('start, status, ordered merge with rebase, clean', noWin, async () => {
  const dir = repo();
  const agent = stub(path.dirname(dir));
  const [one, two] = tasks(dir, 'git status');
  const workers = start(dir, [one, two], { agent: 'custom', cmd: agent, profile: 'claude-subscription' });
  assert.deepEqual(workers.map((w) => [w.name, w.tier, w.model]), [['one', 'cheap', 'haiku'], ['two', 'balanced', 'sonnet']]);
  assert.ok(workers.every((w) => fs.existsSync(w.dir)));
  await waitDone(dir, 2);
  assert.deepEqual(status(dir).map((w) => w.status), ['done', 'done']);
  assert.deepEqual(leftovers(dir), ['one', 'two']);

  assert.throws(() => merge(dir, 'two'), /merge "one" first/);
  assert.deepEqual(merge(dir, 'one'), ['two']);
  assert.deepEqual(merge(dir, 'two'), []);
  assert.ok(fs.existsSync(path.join(dir, 'one.txt')) && fs.existsSync(path.join(dir, 'two.txt')));
  // the second worker was rebased onto the first merge before it was merged
  assert.equal(sh(dir, 'rev-list', '--count', '--merges', 'main'), '2');

  assert.deepEqual(clean(dir).removed, ['one', 'two']);
  assert.equal(sh(dir, 'branch', '--list', 'lean/*'), '');
  assert.equal(sh(dir, 'worktree', 'list').split('\n').length, 1);
  assert.deepEqual(leftovers(dir), []);
});

test('merge refuses unfinished workers; clean keeps unmerged ones', noWin, () => {
  const dir = repo();
  const [one] = tasks(dir);
  start(dir, [one], { agent: 'print' });
  assert.throws(() => merge(dir, 'one'), /not done/);
  assert.deepEqual(clean(dir), { removed: [], kept: ['one'] });
  assert.ok(fs.existsSync(`${dir}.lean/one`));
});

// #756: a start under Orca records the harness; the delivery check warns (never throws) when no terminal shows the prompt.
test('#756: the Orca worker agent defaults to claude, --orca-agent picks another, a failed delivery check only warns', () => {
  const dir = repo();
  const tasksDir = path.dirname(dir);
  const [one] = tasks(dir);
  let echo = true; // the terminal shows the prompt while true
  const prompts = []; // the --prompt text of each launch, in order
  const calls = [];
  const run = (argv) => {
    calls.push(argv);
    if (argv[0] === 'git') return spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
    if (argv[0] === 'orca' && argv[1] === 'worktree') {
      prompts.push(argv[argv.indexOf('--prompt') + 1]); // what start() really sent
      return { status: 0, stdout: '{}', stderr: '' };
    }
    if (argv[0] === 'orca' && argv[1] === 'terminal') {
      // as a terminal shows it: no quotes, wrapped
      const shown = prompts.map((i) => i.replace(/"/g, '').replace(' ', '\r\n'));
      return { status: 0, stdout: JSON.stringify({ result: { terminal: { tail: echo ? shown : [] } } }), stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  setSpawnDeps({ run, ...noWait, find: (bin) => (['orca', 'git'].includes(bin) ? bin : null) });
  try {
    // An unknown harness is refused before any worktree, git or Orca call.
    assert.throws(() => start(dir, [one], { agent: 'orca', orcaAgent: 'copilot' }), /unknown Orca agent "copilot" \(use claude, opencode or antigravity\)/);
    assert.deepEqual(calls.filter((c) => c[0] === 'orca'), [], 'no Orca call before the harness is checked');
    sh(dir, 'worktree', 'add', '-q', '-b', 'lean/one', path.join(`${dir}.lean`, 'one'));
    sh(path.join(`${dir}.lean`, 'one'), 'commit', '-q', '--allow-empty', '-m', 'worker');
    sh(dir, 'worktree', 'add', '-q', '-b', 'lean/two', path.join(`${dir}.lean`, 'two'));
    const created = [];
    const [w] = start(dir, [one], { agent: 'orca', profile: 'claude-subscription' });
    assert.equal(w.harness, 'claude');
    assert.equal(w.warning, undefined);
    const create = calls.find((c) => c[1] === 'worktree' && c[2] === 'create');
    created.push(create);
    assert.deepEqual(create.slice(0, 7), ['orca', 'worktree', 'create', '--name', 'one', '--agent', 'claude']);
    const read = calls.find((c) => c[1] === 'terminal');
    assert.deepEqual(read.slice(0, 3), ['orca', 'terminal', 'read']);
    assert.equal(read[read.indexOf('--worktree') + 1], `path:${w.dir}`);

    echo = false; // the worker terminal never shows the prompt
    fs.writeFileSync(path.join(tasksDir, 'two.md'), 'Do two.\n');
    const [two] = start(dir, [path.join(tasksDir, 'two.md')], { agent: 'orca', orcaAgent: 'opencode' });
    created.push(calls.filter((c) => c[1] === 'worktree' && c[2] === 'create').at(-1));
    assert.equal(two.harness, 'opencode');
    assert.match(two.warning, /^delivery check failed/);
    assert.deepEqual(created.at(-1).slice(0, 7), ['orca', 'worktree', 'create', '--name', 'two', '--agent', 'opencode2']);
    // After the agent id: no --model (OpenCode takes it from config), then the same flags as claude.
    const afterAgent = (argv) => argv.slice(argv.indexOf('--agent') + 2);
    assert.deepEqual(afterAgent(created.at(-1))[0], '--prompt', 'OpenCode gets no --model');
    assert.deepEqual(afterAgent(created.at(-1)).slice(2), afterAgent(created[0]).slice(4));
    assert.match(prompts[1], /two[/\\]task\.md and follow it\.$/, 'the second launch reads its own prompt');
  } finally {
    setSpawnDeps();
  }
});

// #756: --orca-agent is read before the task files, needs a value, and warns when Orca is not the agent.
test('#756: the CLI takes --orca-agent anywhere, needs a value, and warns without --agent orca', () => {
  const cli = fileURLToPath(new URL('../scripts/parallel.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  const needsValue = /--orca-agent needs a value \(claude, opencode or antigravity\)/;

  // A plain `start` with no task file only prints the usage; an absent flag is not a bad flag.
  const plain = run('start');
  assert.equal(plain.status, 1);
  assert.match(plain.stdout, /^usage: parallel\.mjs/, 'start alone prints the usage');
  assert.doesNotMatch(plain.stderr, /orca-agent/);

  for (const args of [['start', '--orca-agent'], ['start', '--orca-agent', '--agent', 'orca'], ['start', 'x.md', '--orca-agent', '--agent', 'orca']]) {
    const r = run(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, needsValue, args.join(' '));
  }
  for (const args of [['start', '--orca-agent', 'copilot', '--agent', 'orca', 'x.md'], ['start', '--agent', 'orca', '--orca-agent', 'copilot']]) {
    const r = run(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /unknown Orca agent "copilot" \(use claude, opencode or antigravity\)/, args.join(' '));
  }
  const warned = run('start', '--agent', 'claude', '--orca-agent', 'antigravity');
  assert.match(warned.stderr, /--orca-agent only applies to --agent orca \(or auto\); ignored/);

  // A flag never swallows the next flag: `--tier --orca-agent` keeps --orca-agent.
  const tierNoValue = run('start', '--tier', '--orca-agent');
  assert.match(tierNoValue.stderr, needsValue, '--tier did not take --orca-agent as its value');
  const survives = run('start', 'x.md', '--tier', '--orca-agent', 'copilot');
  assert.match(survives.stderr, /unknown Orca agent "copilot"/, '--orca-agent survives --tier');
});

// #756 fix round 2: an early read error is a miss, not the end; the last error is reported only after the last read.
test('#756: a transient read error does not stop the check, a lasting one is reported', () => {
  const dir = repo();
  const tasksDir = path.dirname(dir);
  const [one] = tasks(dir);
  let readsLeft = 1; // failing reads before the prompt shows up
  const calls = [];
  const sleeps = [];
  const run = (argv) => {
    calls.push(argv);
    if (argv[0] === 'git') return spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
    if (argv[0] === 'orca' && argv[1] === 'worktree') return { status: 0, stdout: '{}', stderr: '' };
    if (argv[0] === 'orca' && argv[1] === 'terminal') {
      if (readsLeft-- > 0) return { status: 3, stdout: '', stderr: 'runtime starting' };
      // The prompt the launch really sent: the path start() wrote, not one rebuilt by hand (Windows differs).
      const create = calls.filter((c) => c[1] === 'worktree' && c[2] === 'create').at(-1);
      return { status: 0, stdout: JSON.stringify({ result: { terminal: { tail: [create[create.indexOf('--prompt') + 1]] } } }), stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  setSpawnDeps({ run, find: (bin) => (['orca', 'git'].includes(bin) ? bin : null), sleep: (ms) => sleeps.push(ms) });
  try {
    sh(dir, 'worktree', 'add', '-q', '-b', 'lean/job', path.join(`${dir}.lean`, 'job'));
    fs.writeFileSync(path.join(tasksDir, 'job.md'), 'Do it.\n');
    const [w] = start(dir, [path.join(tasksDir, 'job.md')], { agent: 'orca' });
    assert.equal(w.warning, undefined, 'prompt found after the error');
    assert.deepEqual(sleeps, [2000], 'one wait, then it stops retrying');

    readsLeft = 99;
    fs.writeFileSync(path.join(tasksDir, 'dead.md'), 'Do it too.\n');
    sh(dir, 'worktree', 'add', '-q', '-b', 'lean/dead', path.join(`${dir}.lean`, 'dead'));
    const [dead] = start(dir, [path.join(tasksDir, 'dead.md')], { agent: 'orca' });
    assert.equal(dead.warning, 'delivery check failed: orca terminal read: runtime starting');
    assert.equal(readsLeft, 96, 'three reads before the error is reported');
  } finally {
    setSpawnDeps();
  }
});

// A read with no terminal tail counts as a miss, not a crash.
test('#756: a missing result.terminal.tail is a miss, not a crash', () => {
  const dir = repo();
  const tasksDir = path.dirname(dir);
  const [one] = tasks(dir);
  const run = (argv) => {
    if (argv[0] === 'git') return spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
    if (argv[0] === 'orca' && argv[1] === 'worktree') return { status: 0, stdout: '{}', stderr: '' };
    if (argv[0] === 'orca' && argv[1] === 'terminal') return { status: 0, stdout: '{"result":{}}', stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  setSpawnDeps({ run, ...noWait, find: (bin) => (['orca', 'git'].includes(bin) ? bin : null) });
  try {
    sh(dir, 'worktree', 'add', '-q', '-b', 'lean/no-tail', path.join(`${dir}.lean`, 'no-tail'));
    fs.writeFileSync(path.join(tasksDir, 'no-tail.md'), 'Do it.\n');
    const [w] = start(dir, [path.join(tasksDir, 'no-tail.md')], { agent: 'orca' });
    assert.equal(w.warning, 'delivery check failed: orca terminal read returned no terminal tail');
  } finally {
    setSpawnDeps();
  }
});

// #756 fix round 4: a clean read that does not match means the terminal answered; an older error is not the outcome.
test('#756: an error, then two clean reads without the prompt, warns that no prompt was shown', () => {
  let n = 0;
  const run = () => {
    n++;
    if (n === 1) return { status: 3, stdout: '', stderr: 'runtime starting' };
    return { status: 0, stdout: JSON.stringify({ result: { terminal: { tail: ['$ '] } } }), stderr: '' };
  };
  setSpawnDeps({ run, find: () => null, ...noWait });
  try {
    assert.match(deliveryCheck('/tmp/win', instruction('/tmp/task.md')), /^delivery check failed: no terminal in \/tmp\/win shows the prompt/);
  } finally {
    setSpawnDeps();
  }
});

// #756 fix round 3: on Windows a prompt path has backslashes and a drive letter; a terminal renders it
// as `c:/temp/proj`, lower-case, and wraps it, so the delivery check must not compare paths byte for byte.
test('#756: a Windows prompt path matches the path a terminal renders', () => {
  const prompt = 'Read C:\\Temp\\proj\\job\\task.md and follow it.';
  const shown = prompt.replaceAll('\\', '/').toLowerCase().replaceAll(' ', '\r\n');
  const run = () => ({ status: 0, stdout: JSON.stringify({ result: { terminal: { tail: [shown] } } }), stderr: '' });
  setSpawnDeps({ run, find: () => null, ...noWait });
  try {
    assert.equal(deliveryCheck('C:\\Temp\\proj\\job', prompt), null);
  } finally {
    setSpawnDeps();
  }
});

test('loadWorkers refuses a hand-edited worker name that could escape the state dir', () => {
  const dir = tmp();
  const write = (workers) => fs.writeFileSync(path.join(dir, 'workers.json'), JSON.stringify({ base: 'main', workers }));
  assert.deepEqual(loadWorkers(dir), { base: null, workers: [] }, 'no file: empty');
  write([{ name: 'good-1' }]);
  assert.equal(loadWorkers(dir).workers.length, 1);
  for (const name of ['..', '../x', 'a/b', 'Bad', '-x', '', 7]) {
    write([{ name }]);
    assert.throws(() => loadWorkers(dir), /not a valid worker list/, String(name));
  }
});
