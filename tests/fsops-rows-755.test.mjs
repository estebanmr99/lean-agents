// #755 / #759 rows: reproduce-then-fix regression tests. Each test drives the real adapter + fsops plan/apply/undo
// against a temp HOME, so it fails on the unmodified code and passes after the fix.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'jsonc-parser';
import { plan, apply, undo, retireOwned, sha, OWNED_MARK } from '../scripts/lib/fsops.mjs';
import { opencodeV2Adapter } from '../scripts/lib/adapters/opencode-v2.mjs';
import { loadCore } from '../scripts/lib/render.mjs';
import { preset } from '../scripts/lib/network.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (p = 'rows755-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const opts = (extra = {}) => ({ tools: [], network: preset('on'), terminals: [], platform: 'win32', env: {}, shell: 'default', ...extra });

// #755 item 1: a hand-added Windows-backslash instructions entry that duplicates the rules path is deduped on --update.
// --uninstall must not write that duplicate back: it was never lean's, and it is the same file lean already owns.
test('#755: uninstall does not restore a hand-added backslash duplicate of the rules path', () => {
  const home = tmp();
  try {
    const dir = path.join(home, '.config', 'opencode');
    fs.mkdirSync(dir, { recursive: true });
    const cfgFile = path.join(dir, 'opencode.jsonc');
    const slashRules = 'D:/Data/dev/.config/lean-agents/AGENTS.md';
    const backslashRules = 'd:\\Data\\dev\\.config\\lean-agents\\AGENTS.md';
    fs.writeFileSync(cfgFile, JSON.stringify({ instructions: ['mine.md', backslashRules] }, null, 2));

    const { actions } = opencodeV2Adapter({
      home, core: loadCore(ROOT), profile: null, opts: opts(), rulesPath: slashRules,
    });
    const entries = apply(plan(actions, [home]), path.join(home, 'bk'), home, [home]);
    // --update dedups in place: one entry, lean's canonical value.
    assert.deepEqual(parse(fs.readFileSync(cfgFile, 'utf8')).instructions, ['mine.md', slashRules]);

    // The user keeps editing config after install (adds an unrelated entry), so undo reverts lean's keys instead of
    // restoring the whole-file backup. lean's entry goes; the duplicate it replaced must NOT come back.
    const edited = fs.readFileSync(cfgFile, 'utf8').replace(/"instructions":\s*\[/, '"instructions": [\n    "extra.md",');
    fs.writeFileSync(cfgFile, edited);

    undo(entries, [home]);
    const after = parse(fs.readFileSync(cfgFile, 'utf8'));
    assert.deepEqual(after.instructions, ['extra.md', 'mine.md'], `uninstall wrote a dropped entry back: ${JSON.stringify(after.instructions)}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// #759 P2 fsops.mjs:538/555: a retired tool's statusLine edit is ours only while the value is still the one we wrote.
// A value the user changed after install must survive --remove-tools / retirement.
test('#759: retireOwned keeps a statusLine the user changed', () => {
  const home = tmp();
  try {
    const settings = path.join(home, 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({ statusLine: { type: 'command', command: 'user-changed' }, keep: 1 }, null, 2));
    const entries = [
      { path: path.join(home, 'retired-tool.md'), kind: 'file', hash: sha('x'), created: true },
      { path: settings, kind: 'json', hash: sha('old'), applied: [{ path: ['statusLine'], value: { type: 'command', command: 'lean-statusline' }, mode: 'set' }] },
    ];
    retireOwned(entries, ['retired-tool.md']);
    assert.deepEqual(parse(fs.readFileSync(settings, 'utf8')).statusLine, { type: 'command', command: 'user-changed' });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// #759 P2 fsops.mjs:491: a `file` action (owned files like the always-on flag) must not be created world-readable.
test('#759: a file action is created owner-only (0o600)', { skip: process.platform === 'win32' }, () => {
  const home = tmp();
  try {
    const file = path.join(home, '.i-have-adhd-always');
    apply(plan([{ kind: 'file', path: file, content: `# ${OWNED_MARK}\n` }], [home]), path.join(home, 'bk'), home, [home]);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, `got ${(fs.statSync(file).mode & 0o777).toString(8)}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// #759 P3 fsops.mjs:638: an untouched owned file whose backup was deleted is not a user edit.
test('#759: undo does not claim "you edited it" when the backup is gone', () => {
  const home = tmp();
  try {
    const file = path.join(home, 'owned.md');
    fs.writeFileSync(file, `# ${OWNED_MARK}\nhello\n`);
    const entries = [{ kind: 'file', path: file, hash: sha(fs.readFileSync(file, 'utf8')), backup: path.join(home, 'bk', 'owned.md'), created: false }];
    const report = undo(entries, [home]);
    assert.doesNotMatch(report[0][0], /you edited it/, `report claimed a user edit: ${JSON.stringify(report)}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
