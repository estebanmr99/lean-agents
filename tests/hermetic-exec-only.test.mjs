// #868: a test that spawns scripts/lean.mjs for real never reaches the host Node or npm. A spawn without --no-exec (or
// --dry-run) must build its env from hermeticEnv: a temp stub bin, a temp `node` link to this process, and a temp HOME,
// nvm, npm prefix and cache. It must not inherit process.env, and never the host PATH or the host Node folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPAWN = /\b(?:spawnSync|spawn|execFileSync|execFile|execSync)\s*\(/g;
const ENGINE = /lean\.mjs/;

// The text of a test file and the shared test helpers it imports, so a runner defined in a helper is read too.
function withHelpers(rel, seen = new Set()) {
  if (seen.has(rel)) return '';
  seen.add(rel);
  const text = fs.readFileSync(path.join(ROOT, 'tests', rel), 'utf8');
  return text + [...text.matchAll(/from\s+'\.\/(helpers\/[\w.-]+\.mjs)'/g)].map((m) => withHelpers(m[1], seen)).join('');
}

// The balanced brackets starting at `open` in `code`.
function balanced(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(' || code[i] === '[' || code[i] === '{') depth++;
    else if (code[i] === ')' || code[i] === ']' || code[i] === '}') {
      depth--;
      if (depth === 0) return code.slice(open, i + 1);
    }
  }
  return code.slice(open);
}

// Every `env` the statement of a spawn gives the child, as source text: the `{...}` object literal, the object a name
// holds (`env: E`), the name itself (`env: buildEnv()` / spread), or '' when the child inherits.
function envOf(statement, text) {
  const at = /(?:^|[^\w.])env:\s*/.exec(statement);
  if (!at) return '';
  const rest = statement.slice(at.index + at[0].length);
  if (rest.startsWith('{')) return balanced(rest, 0);
  const name = /^[\w.]+/.exec(rest)?.[0] ?? '';
  const decl = name && new RegExp(`const\\s+${name.replace(/\./g, '\\.')}\\s*=\\s*\\{`).exec(text);
  if (decl) return balanced(text.slice(decl.index + decl[0].length - 1), 0);
  return rest.split(/[,;}\n]/)[0].trim();
}

// Every spawn of the engine in `text`: its line, whether it can run external commands, and the env source.
function engineSpawns(text) {
  const out = [];
  for (const m of text.matchAll(SPAWN)) {
    // The engine path sits in the call, or in the args array built on the line just above it.
    const start = text.lastIndexOf('\n', m.index - 1) + 1;
    const open = m.index + m[0].length - 1;
    const end = open + balanced(text, open).length;
    if (!ENGINE.test(text.slice(start, end))) continue;
    const lineEnd = text.indexOf('\n', end);
    const statement = text.slice(start, lineEnd === -1 ? text.length : lineEnd);
    // A runner's `...args` carries the words of the file's named args arrays.
    const words = /\.\.\.\w+/.test(statement) ? [...text.matchAll(/'--\w[^']*'/g)].map((w) => w[0]).join(' ') : statement;
    out.push({
      line: text.slice(0, m.index).split('\n').length,
      exec: !/'--(?:no-exec|dry-run)'/.test(words),
      env: envOf(statement, text).replace(/\s+/g, ' ').trim(),
    });
  }
  return out;
}

const enumerate = (fn) => fs.readdirSync(path.join(ROOT, 'tests')).filter((n) => n.endsWith('.test.mjs')).flatMap((f) => fn(f).map((s) => ({ f, ...s })));
const report = (offenders, what) => offenders.map((s) => `${s.f}:${s.line} env: ${s.env || '(inherited)'} (${what})`);

test('#868: every exec test starts the engine from hermeticEnv', () => {
  const offenders = enumerate((f) => engineSpawns(withHelpers(f))).filter((s) => s.exec && !/hermeticEnv/.test(s.env));
  assert.deepEqual(report(offenders, 'runs commands'), [], `a spawn of scripts/lean.mjs without --no-exec runs external commands; give it env: { ...hermeticEnv(root), ... } (#868):\n${report(offenders, 'runs commands').join('\n')}`);
});

test('#868: a spawned engine never inherits the host env', () => {
  const offenders = enumerate((f) => engineSpawns(withHelpers(f))).filter((s) => /(?:^|[,{\s])\.\.\.(?:process\.env|env)\b/.test(s.env));
  assert.deepEqual(report(offenders, 'spreads'), [], `hermeticEnv holds only temp paths; an engine env never spreads process.env (#868):\n${report(offenders, 'spreads').join('\n')}`);
});

test('#868: no test hands a spawned engine the host PATH or host Node folder', () => {
  const offenders = enumerate((f) => engineSpawns(withHelpers(f))).flatMap((s) => [/process\.env\.PATH\b/, /dirname\(process\.execPath\)/].filter((re) => re.test(s.env)).map((re) => `${s.f}:${s.line} ${re}`));
  assert.deepEqual(offenders, [], `a spawned engine gets its PATH from hermeticEnv, never the host's (#868):\n${offenders.join('\n')}`);
});

test('#868: hermeticEnv keeps PATH, HOME, nvm and npm inside the temp root', { skip: process.platform === 'win32' ? 'paths are Windows-absolute' : false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-hermetic-'));
  try {
    const { hermeticEnv } = await import('./helpers/hermetic.mjs');
    const env = hermeticEnv(root);
    const entries = env.PATH.split(path.delimiter);
    // One folder on PATH first: the link lives there, beside HOME, never in the HOME a test diffs or empties.
    const bin = `${root}-hermetic`;
    assert.deepEqual(entries.slice(0, 1), [bin]);
    assert.ok(!entries.some((e) => e.toLowerCase() === path.dirname(process.execPath).toLowerCase()), 'no host Node folder on PATH');
    // The node on PATH is a link to this binary, so a test that runs it still gets this Node.
    assert.equal(fs.realpathSync(path.join(bin, 'bin', 'node')), fs.realpathSync(process.execPath));
    for (const key of ['HOME', 'USERPROFILE', 'TMPDIR', 'NVM_DIR', 'NPM_CONFIG_PREFIX', 'npm_config_prefix', 'npm_config_cache']) assert.ok(env[key].startsWith(root), `${key} outside the temp root: ${env[key]}`);
    // HOME is the temp root itself, and the helper wrote nothing into it.
    assert.equal(env.HOME, root);
    assert.deepEqual(fs.readdirSync(root), []);
    assert.ok(env.NPM_CONFIG_PREFIX.startsWith(bin), 'npm prefix beside HOME');
    assert.equal(env.npm_config_prefix, env.NPM_CONFIG_PREFIX);
    assert.equal(hermeticEnv(root, { npm_config_prefix: undefined }).npm_config_prefix, undefined, 'extra can drop a key');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
