import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findPipes, findSameBlockRuns, findMissingPackageManagerCache, findMatrixJobNames } from '../scripts/lint-workflows.mjs';
import { sha256 } from '../scripts/lib/verify-sha256.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lint = (...files) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lint-workflows.mjs'), ...files], { cwd: ROOT, encoding: 'utf8' });

test('lint-workflows: the fixture with curl | bash, curl | sh and irm | iex fails', () => {
  assert.equal(findPipes(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'curl-pipe.yml'), 'utf8')).length, 3);
  const r = lint('tests/fixtures/curl-pipe.yml');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /3 piped download/);
});

test('lint-workflows: the real workflows and actions pass', () => {
  const r = lint();
  assert.equal(r.status, 0, r.stdout);
});

test('lint-workflows: no check name keeps a matrix expression, so a skipped job reads well (#805)', () => {
  // GitHub cannot expand a matrix for a job whose `if:` is false: the check name shows the expression itself.
  // `${{` is built from char codes so the template strings below cannot nest.
  const open = String.fromCharCode(36, 123, 123), close = String.fromCharCode(125, 125);
  const expr = (body) => `${open} ${body} ${close}`;
  const job = (name, cond) => `jobs:\n  part:\n    name: ${name}\n    strategy:\n      matrix:\n        group: [a, b]\n    if: ${expr(cond)}\n`;
  // Every `if:` can be false, and a job with no `if:` can still be cancelled: a matrix name is never safe.
  for (const cond of ['always()', "github.event_name != 'pull_request'", "always() || github.base_ref == 'main'"]) {
    assert.equal(findMatrixJobNames(job(`part (${expr('matrix.group')})`, cond)).length, 1, cond);
  }
  assert.equal(findMatrixJobNames(`jobs:\n  part:\n    name: part (${expr('matrix.os')})\n`).length, 1);
  // The exemption is the exact required check, not every name that starts with `test`: a renamed test job is caught.
  assert.equal(findMatrixJobNames(`jobs:\n  test:\n    name: test (${expr('matrix.os')}) [x]\n`).length, 1);
  // A step name is not a check name.
  assert.deepEqual(findMatrixJobNames(`jobs:\n  part:\n    name: part\n    steps:\n      - name: run ${expr('matrix.group')}\n        run: echo\n`), []);
  // The real workflows: only `test (...)` (the required check) keeps the matrix value.
  assert.deepEqual(findMatrixJobNames(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')), []);
  assert.deepEqual(findMatrixJobNames(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'assets.yml'), 'utf8')), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-lint-'));
  const file = path.join(dir, 'matrix-name.yml');
  fs.writeFileSync(file, job(`part (${expr('matrix.group')})`, "github.event_name != 'pull_request'"));
  try {
    const r = lint(file);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /job name with a matrix expression, unreadable when the job is skipped, line 3: name: part/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lint-workflows: the line number is the file line, and every matrix form in a job name is caught (#805)', () => {
  const open = String.fromCharCode(36, 123, 123), close = String.fromCharCode(125, 125);
  const expr = (body) => `${open} ${body} ${close}`;
  const name = expr('matrix.group');
  // A line above `jobs:` moves the reported line; the fix must report the file line, not the line after `jobs:`.
  assert.deepEqual(findMatrixJobNames(`name: CI\non: push\njobs:\n  part:\n    name: part (${name})\n`), [`5: name: part (${name})`]);
  // `jobs:` on line 1: the name is on line 3.
  assert.deepEqual(findMatrixJobNames(`jobs:\n  part:\n    name: part (${name})\n`), [`3: name: part (${name})`]);
  // Any `matrix.` in the expression counts: no space, and a nested format() call.
  for (const form of [expr('matrix.group'), `${open}matrix.group${close}`, expr("format('{0}', matrix.group)"), expr("format('{0} ({1})', 'part', matrix.group)")]) {
    assert.equal(findMatrixJobNames(`jobs:\n  part:\n    name: part ${form}\n`).length, 1, form);
  }
  // A job key with trailing spaces or a comment, and a CRLF file, are all read.
  for (const key of [String.raw`  part:` + '  ', '  part: # why']) {
    assert.deepEqual(findMatrixJobNames(`jobs:\n${key}\n    name: part ${name}\n`), [`3: name: part ${name}`], key);
  }
  assert.deepEqual(findMatrixJobNames(`jobs:\r\n  part:\r\n    name: part ${name}\r\n`), [`3: name: part ${name}`]);
});

test('lint-workflows: the lint job validates changes/ fragments with changelog --check (#813)', () => {
  const doc = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const lint = doc.match(/^ {2}lint:\n([\s\S]*?)(?=^ {2}\S)/m)?.[1] ?? '';
  assert.match(lint, /^\s*(-\s*)?run: node scripts\/changelog\.mjs --check$/m);
});

test('lint-workflows: a setup-node step without package-manager-cache: false fails', () => {
  const r = lint('tests/fixtures/setup-node-cache.yml');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /package-manager-cache/);
  assert.match(r.stdout, /setup-node-cache\.yml.*line 7/);
});

test('lint-workflows: a quoted package-manager-cache is accepted', () => {
  for (const value of ['"false"', "'false'"]) {
    assert.deepEqual(findMissingPackageManagerCache(`jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@1\n        with:\n          package-manager-cache: ${value}\n`), []);
  }
  assert.equal(findMissingPackageManagerCache('jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@1\n        with:\n          package-manager-cache: "true"\n').length, 1);
  assert.equal(findMissingPackageManagerCache('jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@1\n        with:\n          package-manager-cache: false # why\n').length, 0);
});

test('lint-workflows: id: and if: between uses: and with: do not end the step', () => {
  const step = (...keys) => `jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@1\n${keys.map((l) => `        ${l}`).join('\n')}`;
  for (const withKeys of [['id: node', 'if: always()', 'with:', '  package-manager-cache: false'], ['', '  # why', 'with:', '  package-manager-cache: "false"']]) {
    assert.equal(findMissingPackageManagerCache(step(...withKeys)).length, 0, withKeys.join('/'));
  }
  assert.equal(findMissingPackageManagerCache(step('id: node', 'with:', '  cache: npm')).length, 1);
  // A later step that names the key is not this step's `with:`.
  assert.equal(findMissingPackageManagerCache(`${step('with:', '  cache: npm')}\n      - run: echo\n          package-manager-cache: false`).length, 1);
});

test('lint-workflows: a download to a file that the same run block executes fails', () => {
  // A temp copy whose path has no `-o` in it: the CLI prints the file path, which must not look like a curl write.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-lint-'));
  const file = path.join(dir, 'fixture.yml');
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'download-then-run.yml'), file);
  try {
    const r = lint(file);
    assert.equal(r.status, 1);
    const lines = r.stdout.split('\n').filter((l) => /::download run in the same run block, line/.test(l));
    // curl -o -> bash, wget -O -> sh, chmod -> ./x.sh (same | block), curl+chmod+run in one line,
    // iwr -> iex, Invoke-RestMethod -> -File: 6 lines execute the file they downloaded.
    // Running a different file than the one downloaded is not this rule.
    assert.equal(lines.length, 6, r.stdout);
    // The three piped lines at the top still fail.
    assert.match(r.stdout, /3 piped download/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lint-workflows #759: every runnable file on a line is checked, piped or backgrounded', () => {
  // The downloaded file is x.sh; the line runs it after a pipe, `&`, or as the `bash`/`bash -s` argument.
  const runs = (...body) => findSameBlockRuns(`jobs:\n  a:\n    steps:\n      - run: |\n${body.map((l) => `          ${l}`).join('\n')}`).length;
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'yes | bash x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'bash a.sh & ./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', './a.sh | ./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'echo y | bash -s -- x.sh'), 1);
  // An `&` inside a URL query is not an operator, so the URL is never read as a runnable file.
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'curl -fsSL "https://example.com/dl?a=1&b=x.sh"'), 0);
});

test('lint-workflows #759: an operator with no spaces around a URL still splits the line', () => {
  // The URL does not swallow `&&`, `;` or `|`: a downloaded x.sh run right after it is caught, spaces or not.
  const runs = (...body) => findSameBlockRuns(`jobs:\n  a:\n    steps:\n      - run: |\n${body.map((l) => `          ${l}`).join('\n')}`).length;
  assert.equal(runs('curl -fsSL -o x.sh https://e.com/x.sh&&./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://e.com/x.sh;./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://e.com/x.sh|bash x.sh'), 1);
  // An unquoted `&` backgrounds the command even inside a URL: everything after it is a new command.
  assert.equal(runs('curl -fsSL -o x.sh https://e.com/dl?a=1&./x.sh'), 1);
  // An apostrophe inside a word (`it's`) does not open a quote, so the `;` after it still splits.
  assert.equal(runs('curl -fsSL -o x.sh https://e.com/x.sh', "echo it's; ./x.sh"), 1);
});

test('lint-workflows: a sibling env: after with: ends the setup-node with: block', () => {
  // #759: `env:` is a step key, so a key below it is not setup-node's `with:`.
  const step = 'jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@1\n        with:\n          node-version: 22\n        env:\n          package-manager-cache: false\n';
  assert.equal(findMissingPackageManagerCache(step).length, 1);
});

test('ci-downloads.json users include shell scripts under tests/, not test files or fixtures', () => {
  // #759: `usedEntryText` walked only .github and scripts, so a `tests/*.sh` user (the real-*.sh scripts) was missed.
  const ROOT2 = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-used-'));
  try {
    const files = {
      'tests/real-check.sh': 'bash scripts/ci-download.sh only-in-sh x.tgz\n',
      'tests/only-in-test.test.mjs': "ci-downloads['only-in-test']\n",
      'tests/fixtures/only-in-fixture.yml': '- run: ci-download.sh only-in-fixture x\n',
      'scripts/node_modules/only-in-modules.mjs': "'only-in-modules'\n",
    };
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(ROOT2, rel)), { recursive: true });
      fs.writeFileSync(path.join(ROOT2, rel), body);
    }
    const text = usedEntryText(ROOT2);
    assert.deepEqual(['only-in-sh', 'only-in-test', 'only-in-fixture', 'only-in-modules'].filter((k) => !entryNamed(text, k)), ['only-in-test', 'only-in-fixture', 'only-in-modules']);
  } finally {
    fs.rmSync(ROOT2, { recursive: true, force: true });
  }
});

test('lint-workflows: every && segment of a run block is checked, not only the first command', () => {
  const runs = (...body) => findSameBlockRuns(`jobs:\n  a:\n    steps:\n      - run: |\n${body.map((l) => `          ${l}`).join('\n')}`).length;
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh && ./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'chmod +x x.sh && ./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'chmod +x x.sh'), 0);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'echo x.sh && ls x.sh'), 0);
});

test('lint-workflows: a run: block under - name: is read, with any block scalar and || between commands', () => {
  const runs = (...body) => findSameBlockRuns(`jobs:\n  a:\n    steps:\n      - name: fetch\n        run: |\n${body.map((l) => `          ${l}`).join('\n')}`).length;
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', './x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'echo hi || ./x.sh'), 1);
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', 'true && false; ./x.sh'), 1);
  for (const style of ['|-', '|+', '>']) {
    const text = `jobs:\n  a:\n    steps:\n      - name: fetch\n        run: ${style}\n          curl -fsSL -o x.sh https://example.com/x.sh\n          ./x.sh\n`;
    assert.equal(findSameBlockRuns(text).length, 1, style);
  }
  // A sibling step right after the block is not its body.
  assert.equal(runs('curl -fsSL -o x.sh https://example.com/x.sh', '      - run: ./x.sh'), 0);
});

test('lint-workflows: PowerShell -Command with iwr/irm to a file then iex fails', () => {
  assert.equal(findSameBlockRuns('jobs:\n  a:\n    steps:\n      - run: pwsh -Command "iwr https://x/y.ps1 -OutFile y.ps1; iex y.ps1"').length, 1);
  assert.equal(findSameBlockRuns('jobs:\n  a:\n    steps:\n      - run: pwsh -Command "iwr https://x/y.ps1 -OutFile y.ps1; Write-Host y.ps1"').length, 0);
});

test('lint-workflows: a download run through a flag-carrying interpreter, source, . or a redirect is caught', () => {
  const runs = (...body) => findSameBlockRuns(`jobs:\n  a:\n    steps:\n      - run: |\n${body.map((l) => `          ${l}`).join('\n')}`).length;
  const fetched = 'curl -fsSL -o x.sh https://example.com/x.sh';
  assert.equal(runs(fetched, 'bash -e x.sh'), 1);
  assert.equal(runs(fetched, 'sh -eu x.sh'), 1);
  assert.equal(runs(fetched, 'source x.sh'), 1);
  assert.equal(runs(fetched, '. ./x.sh'), 1);
  assert.equal(runs('iwr https://example.com/x.ps1 -OutFile x.ps1', 'pwsh -NoProfile -File x.ps1'), 1);
  assert.equal(runs('iwr https://example.com/x.ps1 -OutFile x.ps1', 'powershell -ExecutionPolicy Bypass -File x.ps1'), 1);
  // A shell redirect names the written file; `2>/dev/null` is not one.
  assert.equal(runs('curl -fsSL https://example.com/x.sh > x.sh', 'bash x.sh'), 1);
  assert.equal(runs('wget -q https://example.com/x.sh > x.sh', 'bash x.sh'), 1);
  assert.equal(runs('curl -fsSL https://example.com/x.sh 2>/dev/null', 'bash x.sh'), 0);
  // A quoted uses: value is still the setup-node action.
  assert.deepEqual(findMissingPackageManagerCache('jobs:\n  a:\n    steps:\n      - uses: "actions/setup-node@v6"\n'), ['4: - uses: "actions/setup-node@v6"']);
});

test('ci-downloads.json entries have the core/pins.json version when they map to one', () => {
  const dl = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'ci-downloads.json'), 'utf8'));
  const pins = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'pins.json'), 'utf8')).pins;
  // ci-downloads name -> the pin it copies. rtk pins no sha256 of its own: its entries are the only hash.
  // Each entry's URL carries the pin's version: rtk v1.2.0 (the pin already starts with `v`).
  const map = {
    'rtk-windows-x64': { pin: 'rtk', sha: null, asset: 'rtk-x86_64-pc-windows-msvc.zip' },
    'rtk-macos-arm64': { pin: 'rtk', sha: null, asset: 'rtk-aarch64-apple-darwin.tar.gz' },
  };
  for (const [name, { pin, sha, asset }] of Object.entries(map)) {
    const p = pins[pin];
    const what = `ci-downloads.json ${name}`;
    if (sha) assert.equal(dl[name].sha256, p.sha256[sha], `${what} sha256`);
    assert.equal(dl[name].version, p.version, `${what} version`);
    assert.ok(dl[name].url.includes(`/${p.version}/`), `${what} url has ${p.version}`);
    assert.ok(dl[name].url.includes(asset), `${what} url has ${asset}`);
  }
});

// Users of a ci-downloads entry: the workflows and the engine. A test (it names entries to check them), a fixture
// tree (a deliberate bad example) and node_modules do not count, and a shell script does. `.github`, `scripts` and
// `tests` are walked, so a `tests/*.sh` user is not called dead.
export function usedEntryText(root) {
  const used = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'fixtures') walk(p); }
      else if (/\.(ya?ml|mjs|ps1|sh)$/.test(e.name) && !/\.test\.mjs$/.test(e.name)) used.push(fs.readFileSync(p, 'utf8'));
    }
  };
  // workflows, scripts and tests (the real-*.sh scripts) read them; fixtures and node_modules do not count.
  for (const d of ['.github', 'scripts', 'tests']) walk(path.join(root, d));
  return used.join('\n');
}
const entryNamed = (text, name) => new RegExp(`(^|[\\s"'/_-])${name}($|[\\s"'])`, 'm').test(text);

test('ci-downloads.json: every entry is used by a workflow or script', () => {
  const dl = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'ci-downloads.json'), 'utf8'));
  const text = usedEntryText(ROOT);
  const unused = Object.keys(dl).filter((k) => k !== 'note' && !entryNamed(text, k));
  assert.deepEqual(unused, [], `unused ci-downloads.json entries: ${unused.join(', ')}`);
});

test('ci-downloads.json usage: test files and fixtures do not count as users, shell scripts do', () => {
  const ROOT2 = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-used-'));
  try {
    const files = {
      'scripts/real.sh': 'bash scripts/ci-download.sh only-in-sh x.tgz\n',
      'scripts/only-in-mjs.mjs': "'only-in-mjs'\n",
      'scripts/only-in-test.test.mjs': "ci-downloads['only-in-test']\n",
      'scripts/fixtures/only-in-fixture.yml': '- run: ci-download.sh only-in-fixture x\n',
      'scripts/node_modules/only-in-modules.mjs': "'only-in-modules'\n",
    };
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(ROOT2, rel)), { recursive: true });
      fs.writeFileSync(path.join(ROOT2, rel), body);
    }
    // The real walk enters .github, scripts and tests; inside those, a fixture tree and node_modules do not count.
    const text = usedEntryText(ROOT2);
    assert.deepEqual(['only-in-sh', 'only-in-mjs', 'only-in-test', 'only-in-fixture', 'only-in-modules'].filter((k) => !entryNamed(text, k)), ['only-in-test', 'only-in-fixture', 'only-in-modules']);
  } finally {
    fs.rmSync(ROOT2, { recursive: true, force: true });
  }
});

test('ci-download.sh: a matching SHA256 passes, a mismatch fails and deletes the file', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-dl-'));
  const src = path.join(dir, 'src.txt');
  fs.writeFileSync(src, 'hello');
  const good = sha256(src);
  const table = path.join(dir, 'downloads.json');
  const run = (sha) => {
    fs.writeFileSync(table, JSON.stringify({ x: { url: `file://${src}`, sha256: sha } }));
    const dest = path.join(dir, 'out.txt');
    const r = spawnSync('bash', [path.join(ROOT, 'scripts', 'ci-download.sh'), 'x', dest], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CI_DOWNLOADS: table, CI_LATEST: '' } });
    return { r, dest };
  };
  const ok = run(good);
  assert.equal(ok.r.status, 0, ok.r.stderr);
  assert.ok(fs.existsSync(ok.dest));
  fs.rmSync(ok.dest);
  const bad = run('0'.repeat(64));
  assert.equal(bad.r.status, 1);
  assert.match(bad.r.stderr, /does not match the pinned/);
  assert.ok(!fs.existsSync(bad.dest));
});
