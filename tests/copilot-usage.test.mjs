// copilot-usage: --usage output, the OpenCode TUI plugin install/uninstall, and the plugin itself (fake gh, fake api).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(ROOT, 'scripts', 'lean.mjs');
const TUI_SOURCE = path.join(ROOT, 'core', 'copilot-usage-tui.js');
const isWin = process.platform === 'win32';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `lean-${p}-`));

const LIMITED = { quota_reset_date: '2026-12-01', quota_snapshots: { premium_interactions: { unlimited: false, entitlement: 25000, remaining: 15441, percent_remaining: 61.7 } } };
const UNLIMITED = { quota_snapshots: { premium_interactions: { unlimited: true } } };

// A `gh` on PATH that prints `json`, or fails when json is null. Returns the PATH value to use.
function fakeGh(json) {
  const dir = tmp('gh');
  const data = path.join(dir, 'out.json');
  if (json) fs.writeFileSync(data, JSON.stringify(json));
  if (isWin) fs.writeFileSync(path.join(dir, 'gh.cmd'), json ? `@type "${data}"\r\n` : '@exit /b 1\r\n');
  else {
    fs.writeFileSync(path.join(dir, 'gh'), json ? `#!/bin/sh\ncat '${data}'\n` : '#!/bin/sh\nexit 1\n');
    fs.chmodSync(path.join(dir, 'gh'), 0o755);
  }
  return dir + path.delimiter + process.env.PATH;
}

const usage = (json) => {
  const r = spawnSync(process.execPath, [ENGINE, '--home', tmp('home'), '--usage'], { encoding: 'utf8', env: hermeticEnv(tempRoot(), { PATH: fakeGh(json).split(path.delimiter)[0] }) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('--usage: limited, unlimited, failure (never zero)', () => {
  assert.equal(usage(LIMITED), '15441 of 25000 credits left (61%), about $154.41 of $250.00, resets 2026-12-01');
  assert.equal(usage(UNLIMITED), 'Unlimited premium requests');
  assert.equal(usage(null), 'unavailable');
});

const engine = (home, args) => {
  const r = spawnSync(process.execPath, [ENGINE, '--home', home, '--no-exec', '--yes', '--lang', 'en', '--profile', 'none', ...args], { encoding: 'utf8', env: hermeticEnv(tempRoot(), { XDG_CONFIG_HOME: '' }) });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout;
};

// 2.x discovers plugins/<dir>/tui.js on its own: the file is written and tui.json is left alone.
test('opencode-v2: plugin file only (no tui.json entry), undone by --uninstall', () => {
  const home = tmp('home');
  const dir = path.join(home, '.config', 'opencode');
  const args = ['--agents', 'opencode-v2', '--tools', 'copilot-usage', '--network', 'on'];
  engine(home, args);
  const file = path.join(dir, 'plugins', 'lean-copilot-usage', 'tui.js');
  assert.match(fs.readFileSync(file, 'utf8'), /^\/\/ managed by lean-agents\n/);
  assert.ok(!fs.existsSync(path.join(dir, 'tui.json')));
  engine(home, ['--uninstall']);
  assert.ok(!fs.existsSync(file));
});

// #871: outbound covers sharing/feedback/providers, not a read of api.github.com with the user's own gh login.
const stateToolList = (home) => {
  const s = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
  return s.options.tools;
};

test('--outbound off keeps a requested copilot-usage, notes it, and --update still lists it (#871)', () => {
  const home = tmp('home');
  const plugin = path.join(home, '.config', 'opencode', 'plugins', 'lean-copilot-usage');
  const note = /copilot-usage calls api\.github\.com with your gh login; --outbound off does not block it\./;
  const out = engine(home, ['--agents', 'opencode-v2', '--tools', 'copilot-usage', '--outbound', 'off']);
  assert.match(out, note);
  assert.doesNotMatch(out, /copilot-usage skipped/);
  assert.match(out, /tools: .*\bcopilot-usage\b/);
  assert.ok(stateToolList(home).includes('copilot-usage'), 'still saved for --update');
  assert.ok(fs.existsSync(path.join(plugin, 'tui.js')));

  const up = engine(home, ['--update']);
  assert.match(up, note);
  assert.match(up, /tools: .*\bcopilot-usage\b/);
  assert.ok(stateToolList(home).includes('copilot-usage'));

  const removed = engine(home, ['--remove-tools', 'copilot-usage']);
  assert.match(removed, /Removed: copilot-usage\./);
  assert.ok(!stateToolList(home).includes('copilot-usage'));
  assert.ok(!fs.existsSync(plugin));

  engine(home, ['--uninstall']);
  assert.ok(!fs.existsSync(path.join(home, '.config', 'lean-agents', 'state.json')));
});

test('--network on with copilot-usage prints no outbound note', () => {
  const home = tmp('home');
  const out = engine(home, ['--agents', 'opencode-v2', '--tools', 'copilot-usage', '--network', 'on']);
  assert.doesNotMatch(out, /--outbound off does not block it/);
  assert.match(out, /tools: .*\bcopilot-usage\b/);
});

// A tui.js copy next to a fake @opentui/solid, so the plugin's own import resolves.
async function loadPlugin() {
  const dir = tmp('plugin');
  const mod = path.join(dir, 'node_modules', '@opentui', 'solid');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'package.json'), '{"name":"@opentui/solid","type":"module","main":"index.js"}');
  fs.writeFileSync(path.join(mod, 'index.js'), 'export const createElement = (type) => ({ type, props: {}, kids: [] });\nexport const setProp = (n, k, v) => { n.props[k] = v; };\nexport const insert = (p, c) => { p.kids.push(c); };\n');
  fs.copyFileSync(TUI_SOURCE, path.join(dir, 'tui.js'));
  return (await import(pathToFileURL(path.join(dir, 'tui.js')).href)).default;
}

function fakeApi() {
  const calls = { toast: [], command: [], render: 0, slots: [] };
  const api = {
    theme: { current: { text: 'T', textMuted: 'M', success: 'S', warning: 'W', error: 'E', borderSubtle: 'B' } },
    slots: { register: (s) => calls.slots.push(s) },
    renderer: { requestRender: () => { calls.render++; } },
    ui: { toast: (t) => calls.toast.push(t) },
    event: { on: () => () => {} },
    lifecycle: { onDispose: () => {} },
  };
  api.command = { register: (f) => { calls.command.push(f()); return () => {}; } };
  // The plugin must never reach a model or a session.
  for (const name of ['client', 'session', 'sdk']) Object.defineProperty(api, name, { get() { throw new Error(`plugin touched api.${name}`); } });
  return { api, calls };
}

const texts = (box) => box.kids.flatMap((row) => (row.props.visible === false ? [] : row.kids.filter((t) => t.props.visible !== false).map((t) => t.props.content)));
// Polls: a spawned gh takes longer under a loaded CI runner.
async function until(ok) {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 100));
}

test('tui.js: limited credits paint into the mounted nodes after data arrives; no model request', async () => {
  const old = process.env.PATH;
  try {
    const plugin = await loadPlugin();
    process.env.PATH = fakeGh(LIMITED);
    const { api, calls } = fakeApi();
    await plugin.tui(api);
    const box = calls.slots[0].slots.sidebar_content();
    assert.ok(texts(box).includes('loading...'));
    await until(() => !texts(box).includes('loading...'));
    const t = texts(box).join('|');
    assert.match(t, /61\.7% left/);
    assert.ok(t.includes('15,441'));
    assert.ok(calls.render >= 1);
    assert.equal(calls.command[0][0].slash.name, 'copilot-usage');
    assert.equal(calls.toast.length, 0); // 61% left: no startup toast while the sidebar is mounted
    await calls.command[0][0].onSelect({ clear() {} });
    assert.match(calls.toast[0].message, /Left 15,441 \(\$154\.41\)/);
  } finally { process.env.PATH = old; }
});

test('tui.js: unlimited and gh failure (unavailable, not zero)', async () => {
  const old = process.env.PATH;
  try {
    const plugin = await loadPlugin();
    process.env.PATH = fakeGh(UNLIMITED);
    let { api, calls } = fakeApi();
    await plugin.tui(api);
    let box = calls.slots[0].slots.sidebar_content();
    await until(() => !texts(box).includes('loading...'));
    assert.deepEqual(texts(box), ['Unlimited premium requests']);
    process.env.PATH = fakeGh(null);
    ({ api, calls } = fakeApi());
    await plugin.tui(api);
    box = calls.slots[0].slots.sidebar_content();
    await until(() => !texts(box).includes('loading...'));
    assert.deepEqual(texts(box), ['unavailable (gh api failed)']);
    await calls.command[0][0].onSelect();
    assert.match(calls.toast[0].message, /Unavailable/);
  } finally { process.env.PATH = old; }
});

test('tui.js on 2.x: setup registers the sidebar slot and the /copilot-usage layer, and toasts through ui.toast.show', async () => {
  const old = process.env.PATH;
  try {
    const plugin = await loadPlugin();
    process.env.PATH = fakeGh(LIMITED);
    const calls = { slots: [], layers: [], toasts: [] };
    const tok = (name) => ({ name });
    const context = {
      theme: { text: { base: tok('T'), muted: tok('M') }, border: { base: tok('B') } },
      ui: { slot: (s) => calls.slots.push(s), toast: { show: (t) => calls.toasts.push(t) } },
      keymap: { layer: (f) => calls.layers.push(f()) },
      data: { on: () => () => {} },
    };
    for (const name of ['client', 'app']) Object.defineProperty(context, name, { get() { throw new Error(`plugin touched context.${name}`); } });
    await plugin.setup(context);
    assert.equal(calls.slots[0].append, 'sidebar.content');
    const box = calls.slots[0].render({ sessionID: 's' });
    await until(() => !texts(box).includes('loading...'));
    assert.ok(texts(box).join('|').includes('15,441'));
    const cmd = calls.layers[0].commands[0];
    assert.equal(cmd.slash.name, 'copilot-usage');
    assert.equal(cmd.palette, true);
    await cmd.run();
    assert.match(calls.toasts[0].message, /Left 15,441 \(\$154\.41\)/);
  } finally { process.env.PATH = old; }
});

test('tui.js on 2.x: a finished turn refreshes the meter only after 5 minutes; cleanup unsubscribes', async () => {
  const old = process.env.PATH;
  const realNow = Date.now;
  try {
    const plugin = await loadPlugin();
    process.env.PATH = fakeGh(LIMITED);
    const data = path.join(process.env.PATH.split(path.delimiter)[0], 'out.json');
    const tok = (name) => ({ name });
    const slots = [];
    const handlers = {};
    let unsubscribed = 0;
    const context = {
      theme: { text: { base: tok('T'), muted: tok('M') }, border: { base: tok('B') } },
      ui: { slot: (s) => slots.push(s), toast: { show() {} } },
      keymap: { layer() {} },
      data: { on: (name, fn) => { handlers[name] = fn; return () => { unsubscribed++; }; } },
    };
    Object.defineProperty(context, 'client', { get() { throw new Error('plugin touched context.client'); } });
    const cleanup = await plugin.setup(context);
    const box = slots[0].render({ sessionID: 's' });
    await until(() => !texts(box).includes('loading...'));
    assert.match(texts(box).join('|'), /61\.7% left/);
    // The quota drops to 20% left; the turn-finished signal is the only trigger.
    fs.writeFileSync(data, JSON.stringify({ ...LIMITED, quota_snapshots: { premium_interactions: { unlimited: false, entitlement: 25000, remaining: 5000, percent_remaining: 20 } } }));
    handlers['session.execution.succeeded']();
    await new Promise((r) => setTimeout(r, 1500));
    assert.match(texts(box).join('|'), /61\.7% left/); // under 5 minutes: no new gh call
    const start = realNow();
    Date.now = () => start + 5 * 60 * 1000 + 1000;
    handlers['session.execution.succeeded']();
    await until(() => /20\.0% left/.test(texts(box).join('|')));
    assert.match(texts(box).join('|'), /20\.0% left/);
    cleanup();
    assert.equal(unsubscribed, 1);
  } finally { Date.now = realNow; process.env.PATH = old; }
});

test('tui.js on 2.x: turn events during the first fetch start no second gh call (#235)', async () => {
  const old = process.env.PATH;
  try {
    const plugin = await loadPlugin();
    const dir = tmp('gh');
    const data = path.join(dir, 'out.json');
    const count = path.join(dir, 'count.txt');
    fs.writeFileSync(data, JSON.stringify(LIMITED));
    if (isWin) fs.writeFileSync(path.join(dir, 'gh.cmd'), `@echo x>>"${count}"\r\n@type "${data}"\r\n`);
    else { fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh\necho x >> '${count}'\ncat '${data}'\n`); fs.chmodSync(path.join(dir, 'gh'), 0o755); }
    process.env.PATH = dir + path.delimiter + old;
    const slots = [];
    const handlers = {};
    const tok = (name) => ({ name });
    const context = {
      theme: { text: { base: tok('T'), muted: tok('M') }, border: { base: tok('B') } },
      ui: { slot: (s) => slots.push(s), toast: { show() {} } },
      keymap: { layer() {} },
      data: { on: (name, fn) => { handlers[name] = fn; return () => {}; } },
    };
    await plugin.setup(context);
    handlers['session.execution.succeeded']();
    handlers['session.execution.succeeded']();
    const box = slots[0].render({ sessionID: 's' });
    await until(() => !texts(box).includes('loading...'));
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(fs.readFileSync(count, 'utf8').trim().split(/\r?\n/).length, 1);
  } finally { process.env.PATH = old; }
});

test('tui.js: unusable numbers show unavailable, an out-of-range percent is clamped', async () => {
  const old = process.env.PATH;
  const quota = (p) => ({ quota_reset_date: '2026-12-01', quota_snapshots: { premium_interactions: { unlimited: false, entitlement: 100, remaining: 50, ...p } } });
  try {
    const plugin = await loadPlugin();
    for (const [data, want] of [[quota({ percent_remaining: 'x' }), /unavailable/], [quota({ percent_remaining: 250 }), /100\.0% left/]]) {
      process.env.PATH = fakeGh(data);
      const { api, calls } = fakeApi();
      await plugin.tui(api);
      const box = calls.slots[0].slots.sidebar_content();
      await until(() => !texts(box).includes('loading...'));
      assert.match(texts(box).join('|'), want);
    }
  } finally { process.env.PATH = old; }
});

test('tui.js: percent left shows exactly one decimal and never rounds up (#190)', async () => {
  const old = process.env.PATH;
  const quota = (pct) => ({ quota_reset_date: '2026-12-01', quota_snapshots: { premium_interactions: { unlimited: false, entitlement: 100, remaining: 50, percent_remaining: pct } } });
  try {
    const plugin = await loadPlugin();
    for (const [pct, want] of [[42.37, /42\.3% left/], [100, /100\.0% left/]]) {
      process.env.PATH = fakeGh(quota(pct));
      const { api, calls } = fakeApi();
      await plugin.tui(api);
      const box = calls.slots[0].slots.sidebar_content();
      await until(() => !texts(box).includes('loading...'));
      assert.match(texts(box).join('|'), want);
    }
    // 9.95 truncates to 9.9 and still counts as below 10 for the error level (startup toast).
    process.env.PATH = fakeGh(quota(9.95));
    const { api, calls } = fakeApi();
    await plugin.tui(api);
    const box = calls.slots[0].slots.sidebar_content();
    await until(() => !texts(box).includes('loading...'));
    await until(() => calls.toast.length > 0);
    assert.match(texts(box).join('|'), /9\.9% left/);
    assert.equal(calls.toast[0].variant, 'error');
  } finally { process.env.PATH = old; }
});

test('--usage under --outbound off prints a skip note and makes no call', () => {
  const r = spawnSync(process.execPath, [ENGINE, '--home', tmp('home'), '--usage', '--outbound', 'off'], { encoding: 'utf8', env: hermeticEnv(tempRoot(), { PATH: fakeGh(LIMITED).split(path.delimiter)[0] }) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /usage skipped/);
  assert.ok(!/credits left/.test(r.stdout));
});

// Claude Code gets no copilot-usage file or edit (#593); --update retires what 1.3.0 wrote.
const settingsOf = (home) => path.join(home, '.claude', 'settings.json');
const script = (home) => path.join(home, '.claude', 'lean-copilot-usage-statusline.mjs');
const stateOf = (home) => path.join(home, '.config', 'lean-agents', 'state.json');
const bothArgs = ['--agents', 'claude,opencode-v2', '--tools', 'copilot-usage', '--network', 'on'];

test('claude + opencode-v2 + copilot-usage: no Claude statusline file, no statusLine edit', () => {
  const home = tmp('home');
  engine(home, bothArgs);
  assert.ok(!fs.existsSync(script(home)));
  assert.ok(!('statusLine' in JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'))));
});

// A 1.3.0-like state: the marked script and its state record (plus our statusLine edit) added to a fresh install.
function as130(home, text = '// managed by lean-agents\nconsole.log("x");\n') {
  engine(home, bothArgs);
  fs.writeFileSync(script(home), text);
  const st = JSON.parse(fs.readFileSync(stateOf(home), 'utf8'));
  const value = { type: 'command', command: 'node x' };
  const sf = settingsOf(home);
  const cfg = JSON.parse(fs.readFileSync(sf, 'utf8'));
  cfg.statusLine = value;
  fs.writeFileSync(sf, JSON.stringify(cfg, null, 2));
  const entry = st.files.find((f) => f.path === sf);
  entry.applied.push({ path: ['statusLine'], value, mode: 'setIfAbsent', keepIfChanged: true });
  entry.hash = crypto.createHash('sha256').update(fs.readFileSync(sf, 'utf8')).digest('hex');
  st.files.push({ path: script(home), kind: 'file', created: true, backup: null, hash: crypto.createHash('sha256').update(text).digest('hex') });
  fs.writeFileSync(stateOf(home), JSON.stringify(st));
  return st;
}

test('--update removes the managed 1.3.0 statusline file and its record; uninstall stays clean', () => {
  const home = tmp('home');
  as130(home);
  engine(home, ['--update']);
  assert.ok(!fs.existsSync(script(home)));
  assert.ok(!JSON.parse(fs.readFileSync(stateOf(home), 'utf8')).files.some((f) => f.path === script(home)));
  engine(home, ['--uninstall']);
  assert.ok(!fs.existsSync(script(home)));
});

test('--update keeps an unmarked user file with that name, and uninstall leaves it', () => {
  const home = tmp('home');
  as130(home, 'console.log("mine");\n');
  engine(home, ['--update']);
  assert.equal(fs.readFileSync(script(home), 'utf8'), 'console.log("mine");\n');
  assert.ok(!JSON.parse(fs.readFileSync(stateOf(home), 'utf8')).files.some((f) => f.path === script(home)));
  engine(home, ['--uninstall']);
  assert.ok(fs.existsSync(script(home)));
});

// The reviewer's repro: settings.json also has a pending change, so the plan is `modify` and must not write our statusLine back.
function pendingOther(home) {
  const sf = settingsOf(home);
  const cfg = JSON.parse(fs.readFileSync(sf, 'utf8'));
  const key = Object.keys(cfg).find((k) => k !== 'statusLine' && !/^(\$schema)$/.test(k));
  delete cfg[key];
  fs.writeFileSync(sf, JSON.stringify(cfg, null, 2));
}
const hasRecord = (home) => JSON.parse(fs.readFileSync(stateOf(home), 'utf8')).files.some((f) => f.applied?.some((a) => a.path.join('.') === 'statusLine'));

test('--update with another pending settings.json change still takes our statusLine back; uninstall stays clean', () => {
  const home = tmp('home');
  as130(home);
  pendingOther(home);
  engine(home, ['--update']);
  assert.ok(!('statusLine' in JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'))));
  assert.ok(!hasRecord(home));
  engine(home, ['--uninstall']);
  if (fs.existsSync(settingsOf(home))) assert.ok(!('statusLine' in JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'))));
});

test('--update leaves a user statusLine alone, with or without another pending change', () => {
  const home = tmp('home');
  as130(home);
  const cfg = JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'));
  cfg.statusLine = { type: 'command', command: 'mine' };
  fs.writeFileSync(settingsOf(home), JSON.stringify(cfg, null, 2));
  pendingOther(home);
  const cfg2 = JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'));
  cfg2.statusLine = { type: 'command', command: 'mine' };
  fs.writeFileSync(settingsOf(home), JSON.stringify(cfg2, null, 2));
  engine(home, ['--update']);
  assert.equal(JSON.parse(fs.readFileSync(settingsOf(home), 'utf8')).statusLine.command, 'mine');
  engine(home, ['--uninstall']);
  assert.equal(JSON.parse(fs.readFileSync(settingsOf(home), 'utf8')).statusLine.command, 'mine');
});

// #622
test('--update keeps a marked script the user edited and says so; the dry run does not list it as removed', () => {
  const home = tmp('home');
  as130(home);
  assert.match(engine(home, ['--update', '--dry-run']), /^ {2}- .*lean-copilot-usage-statusline/m, 'control: an unedited one is listed');
  const mine = '// managed by lean-agents\nconsole.log("my change");\n';
  fs.writeFileSync(script(home), mine);
  assert.doesNotMatch(engine(home, ['--update', '--dry-run']), /^ {2}- .*lean-copilot-usage-statusline/m);
  assert.match(engine(home, ['--update']), /kept .*lean-copilot-usage-statusline\.mjs \(you edited it\)/);
  assert.equal(fs.readFileSync(script(home), 'utf8'), mine);
  engine(home, ['--uninstall']);
  assert.equal(fs.readFileSync(script(home), 'utf8'), mine);
});

test('--update does not fail when a folder sits where the script was', () => {
  const home = tmp('home');
  as130(home);
  fs.rmSync(script(home));
  fs.mkdirSync(script(home));
  assert.match(engine(home, ['--update']), /kept .*lean-copilot-usage-statusline\.mjs \(not a regular file\)/);
  assert.ok(fs.statSync(script(home)).isDirectory());
});

test('--update does not write through a symlinked settings.json; it reports it and keeps the record', (t) => {
  const home = tmp('home');
  as130(home);
  const real = path.join(home, 'dotfiles-settings.json');
  fs.renameSync(settingsOf(home), real);
  try { fs.symlinkSync(real, settingsOf(home)); } catch (e) {
    if (e.code !== 'EPERM') throw e;
    return t.skip('symlink creation needs developer mode on Windows');
  }
  const before = fs.readFileSync(real, 'utf8');
  assert.match(engine(home, ['--update']), /kept .*settings\.json \(symlink to /);
  assert.equal(fs.readFileSync(real, 'utf8'), before);
  assert.ok(fs.lstatSync(settingsOf(home)).isSymbolicLink());
  assert.ok(hasRecord(home));
});

test('--update on a settings.json the user edited takes back only our statusLine', () => {
  const home = tmp('home');
  as130(home);
  const cfg = JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'));
  cfg.myOwnKey = 'keep';
  fs.writeFileSync(settingsOf(home), JSON.stringify(cfg, null, 2));
  engine(home, ['--update']);
  const after = JSON.parse(fs.readFileSync(settingsOf(home), 'utf8'));
  assert.ok(!('statusLine' in after));
  assert.equal(after.myOwnKey, 'keep');
  engine(home, ['--uninstall']);
  assert.equal(JSON.parse(fs.readFileSync(settingsOf(home), 'utf8')).myOwnKey, 'keep');
});

test('--update and its dry run keep a retired script they cannot read', (t) => {
  if (process.platform === 'win32') return t.skip('chmod does not deny reading on Windows');
  if (process.getuid() === 0) return t.skip('root ignores file permissions');
  const home = tmp('home');
  as130(home);
  fs.chmodSync(script(home), 0o000);
  try {
    assert.doesNotMatch(engine(home, ['--update', '--dry-run']), /^ {2}- .*lean-copilot-usage-statusline/m);
    assert.match(engine(home, ['--update']), /kept .*lean-copilot-usage-statusline\.mjs \(cannot be read: EACCES\)/);
    assert.ok(fs.existsSync(script(home)));
  } finally { fs.chmodSync(script(home), 0o600); }
});
