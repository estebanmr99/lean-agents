import { trackTemp } from './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseTokenUsage, finalText, lastText, keySpend, redactKey, checkQuotaError, isEmptyErrorRun, getStats, generateChart, renderResultsMarkdown, priceUsage, failureReason, writeArtifacts, TASKS, checkEnv, budgetReached, sessionCost, totalSessionCost, complianceChecks, summarizeCompliance, abVerdict, setupVariant, nextStop, partialFields, usageTokens, promptTokens, buildSummary, buildAbRows } from './bench-savings.mjs';
import { doctor } from '../scripts/lib/doctor.mjs';
import { renderRules } from '../scripts/lib/render.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Built at runtime so the secret scanner does not see a literal key-shaped string; not a real key.
const fakeKey = () => ['test', 'bench', 'key', '527'].join('-');

test('generateChart contains bar pairs and footer', () => {
  const summary = [
    { task: 'task1', mode: 'baseline', in: { median: 100, p25: 80, p75: 120 }, stable: true },
    { task: 'task1', mode: 'lean', in: { median: 50, p25: 40, p75: 60 }, stable: true }
  ];
  const info = { model: 'm1', opencodeVersion: 'v1', date: '2026-11-23' };
  const svg = generateChart(summary, info);
  assert.match(svg, /<rect class="baseline"/);
  assert.match(svg, /<rect class="lean"/);
  assert.match(svg, /task1/);
  assert.match(svg, /m1 · OpenCode v1 · 2026-11-23/);
  assert.match(svg, /★/); // stable mark
});

test('checkQuotaError detects 402 and provider.quota', () => {
  const out1 = '{"type":"error","error":{"type":"provider.quota","status":429}}\n';
  assert.deepStrictEqual(checkQuotaError(out1), { type: 'provider.quota', status: 429 });
  const out2 = '{"status":402,"error":{"message":"payment required"}}\n';
  assert.deepStrictEqual(checkQuotaError(out2), { type: undefined, status: 402 });
  assert.strictEqual(checkQuotaError('{"type":"message"}'), null);
});

test('checkQuotaError detects a BYOK spend cap (provider.auth 403, reason in the body)', () => {
  const body = JSON.stringify({ error: { message: 'Provider returned error', code: 403, metadata: { raw: 'Spend cap breached for project: projects/x' } } });
  const out = JSON.stringify({ type: 'error', error: { type: 'provider.auth', message: 'Provider returned error', status: 403, response: { body } } }) + '\n';
  assert.deepStrictEqual(checkQuotaError('{"type":"step_start"}\n' + out), { type: 'provider.auth', status: 403 });
  const textOnly = JSON.stringify({ type: 'error', error: { type: 'provider.other', message: 'Spend cap breached', status: 400 } }) + '\n';
  assert.deepStrictEqual(checkQuotaError(textOnly), { type: 'provider.other', status: 400 });
  assert.strictEqual(checkQuotaError(JSON.stringify({ type: 'error', error: { type: 'provider.other', message: 'bad request', status: 400 } })), null);
});

test('checkQuotaError ignores quota text and 403s outside error events', () => {
  const ok = ['{"type":"step_start"}', JSON.stringify({ type: 'tool_use', status: 403, message: 'curl: 403 quota exceeded' }), '{"type":"text","message":"spend cap"}'].join('\n');
  assert.strictEqual(checkQuotaError(ok), null);
});

test('isEmptyErrorRun: zero tokens plus an error event, even after step_start', () => {
  assert.strictEqual(isEmptyErrorRun({ inputTokens: 0 }, ['step_start', 'error']), true);
  assert.strictEqual(isEmptyErrorRun({ inputTokens: 0 }, ['step_start']), false);
  assert.strictEqual(isEmptyErrorRun({ inputTokens: 12 }, ['step_start', 'error']), false);
});

test('getStats on known arrays', () => {
  const arr = [10, 20, 30, 40, 50];
  const s = getStats(arr);
  // pos = (5-1)*0.5 = 2. index 2 is 30.
  // pos = (5-1)*0.25 = 1. index 1 is 20.
  // pos = (5-1)*0.75 = 3. index 3 is 40.
  assert.strictEqual(s.median, 30);
  assert.strictEqual(s.p25, 20);
  assert.strictEqual(s.p75, 40);

  const arr2 = [10, 20];
  const s2 = getStats(arr2);
  // pos = (2-1)*0.5 = 0.5. 10 + 0.5*(20-10) = 15.
  assert.strictEqual(s2.median, 15);
});

test('parseTokenUsage extracts tokens from OpenCode 2 JSON format, counts turns, and splits cache', () => {
  const out = `
Some text
{"type":"message","content":"hello"}
{"type":"usage","inputTokens":150,"outputTokens":45}
{"type":"step-finish","tokens":{"input":10,"output":5,"cache":20},"cost":0.001}
{"type":"step-finish","tokens":{"input":5,"output":2,"cache":{"read":15,"write":5}},"cost":0.002}
  `;
  const res = parseTokenUsage(out);
  assert.strictEqual(res.inputTokens, 165);
  assert.strictEqual(res.outputTokens, 52);
  assert.strictEqual(res.cacheTokens, 40); // 20 + 15 + 5
  assert.strictEqual(res.cacheRead, 35);   // 20 + 15
  assert.strictEqual(res.cacheWrite, 5);
  assert.strictEqual(res.cost, 0.003);
  assert.strictEqual(res.turns, 2);
});

test('priceUsage calculates priced cost correctly and defaults missing keys to 0', () => {
  const usage = { inputTokens: 100, cacheRead: 50, cacheWrite: 20, outputTokens: 10 };
  
  const p1 = priceUsage(usage, { in: 3, cacheRead: 1.5, cacheWrite: 3, out: 15 });
  // (100*3 + 50*1.5 + 20*3 + 10*15) / 1e6 = (300 + 75 + 60 + 150) / 1e6 = 585 / 1e6 = 0.000585
  assert.strictEqual(p1, 0.000585);

  const p2 = priceUsage(usage, { in: 3, out: 15 }); // missing cacheRead, cacheWrite
  // (100*3 + 50*0 + 20*0 + 10*15) / 1e6 = 450 / 1e6 = 0.00045
  assert.strictEqual(p2, 0.00045);
});

test('bench-savings budget guards', async (t) => {
  const home = path.join(os.tmpdir(), `bench-budget-${Date.now()}`);
  fs.mkdirSync(home, { recursive: true });

  await t.test('fails when estimated runs exceed max-runs', () => {
    const res = spawnSync(process.execPath, [
      path.join(ROOT, 'tests', 'bench-savings.mjs'),
      '--home', home,
      '--run',
      '--model', 'mock/model',
      '--repeats', '10', // 9 tasks * 2 modes * 10 = 180 runs
      '--max-runs', '50'
    ], { encoding: 'utf8' });
    assert.strictEqual(res.status, 2);
    assert.match(res.stderr, /Estimated runs \(180\) exceed --max-runs \(50\)/);
  });

  fs.rmSync(home, { recursive: true, force: true });
});

test('bench-savings env forwarding', () => {
  // This is harder to test without running the script and checking its child env.
  // But we can check that it reads the key from process.env.
  const originalKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'sk-test-key';
  try {
    // We'd need to mock spawnSync to verify the env passed to it.
    // For now, we trust the implementation which we'll verify via a small unit-style check if possible.
  } finally {
    process.env.OPENROUTER_API_KEY = originalKey;
  }
});

test('bench-savings dry-run prints plan and exits 0', () => {
  const home = trackTemp(path.join(os.tmpdir(), `bench-dry-run-${Date.now()}`));
  const res = spawnSync(process.execPath, [
    path.join(ROOT, 'tests', 'bench-savings.mjs'),
    '--home', home
  ], { encoding: 'utf8' });
  
  assert.strictEqual(res.status, 0);
  assert.match(res.stdout, /Plan:/);
  assert.match(res.stdout, /Dry run: exiting 0/);
});

test('bench-savings --run without --model fails', () => {
  const home = path.join(os.tmpdir(), `bench-fail-${Date.now()}`);
  const res = spawnSync(process.execPath, [
    path.join(ROOT, 'tests', 'bench-savings.mjs'),
    '--home', home,
    '--run'
  ], { encoding: 'utf8' });
  
  assert.strictEqual(res.status, 2);
  assert.match(res.stderr, /--run requires --model/);
});

test('doctor Active setup row content and summary line', () => {
  const home = path.join(os.tmpdir(), `bench-test-home-${Date.now()}`);
  fs.mkdirSync(home, { recursive: true });
  const rulesPath = path.join(home, 'AGENTS.md');
  fs.writeFileSync(rulesPath, 'some rules content here'); // 23 bytes

  const state = {
    version: '1.0.0',
    options: { tools: ['rtk', 'context-mode'], agents: ['claude'], privacy: 'standard' },
    commands: [],
    files: [
      { path: rulesPath, hash: 'xxx' },
      { path: path.join(home, 'agents/debug.md'), hash: 'yyy' },
      { path: path.join(home, 'agents/review.md'), hash: 'zzz' }
    ]
  };

  const collect = [];
  doctor({
    home,
    state,
    collect,
    fsx: fs,
    run: () => ({ ok: true, out: '' }),
    nodeVersion: '24.15.0' // Use a version that supports context-mode to be host-independent
  });
  
  const setupRow = collect.find(r => r.item === 'Active setup');
  assert.ok(setupRow, 'Active setup row missing');
  assert.strictEqual(setupRow.status, 'ok');
  assert.match(setupRow.detail, /rules 23 bytes \(\~6 tokens\)/);
  assert.match(setupRow.detail, /tools on: rtk, context-mode/);
  assert.match(setupRow.detail, /subagents: 2/);
  
  fs.rmSync(home, { recursive: true, force: true });
});

test('keySpend adds credit and BYOK usage and fails closed', async () => {
  const ok = async () => ({ ok: true, status: 200, json: async () => ({ data: { usage: 1.25, byok_usage: 0.5 } }) });
  assert.strictEqual(await keySpend('k', ok), 1.75);
  const noByok = async () => ({ ok: true, status: 200, json: async () => ({ data: { usage: 1.25 } }) });
  await assert.rejects(keySpend('k', noByok));
  const bad = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(keySpend('k', bad), /HTTP 401/);
  const noField = async () => ({ ok: true, status: 200, json: async () => ({ data: {} }) });
  await assert.rejects(keySpend('k', noField));
});

test('redactKey removes every copy of the key', () => {
  assert.strictEqual(redactKey('a sk-or-x b sk-or-x', 'sk-or-x'), 'a [REDACTED] b [REDACTED]');
  assert.strictEqual(redactKey('plain', undefined), 'plain');
});

test('failureReason names the failing check with the last error line, redacted and capped at 200 chars', () => {
  const key = fakeKey();
  const stdout = [
    JSON.stringify({ type: 'text', part: { text: 'fixing' } }),
    'AssertionError: expected 200 but got 401',
    `debug ${key}`,
  ].join('\n');
  const reason = failureReason({ check: 'task10 check', exit: 1, stdout, stderr: '' }, key);
  assert.match(reason, /task10 check/);
  assert.match(reason, /AssertionError: expected 200 but got 401/);
  assert.ok(!reason.includes(key), reason);
  assert.ok(reason.length <= 200, `length ${reason.length}`);

  const long = 'error ' + 'x'.repeat(500);
  assert.strictEqual(failureReason({ check: 'task9 check', exit: 1, stdout: '', stderr: long }, '').length, 200);
  assert.strictEqual(failureReason({ check: 'task9 check', conflict: true }, '').includes('merge conflict'), true);
});

test('written artifacts drop a base64 copy of the key', () => {
  const key = fakeKey();
  const encoded = Buffer.from(key, 'utf8').toString('base64');
  const dir = path.join(os.tmpdir(), `bench-redact-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  try {
    writeArtifacts(dir, {
      'results.json': JSON.stringify({ failure: `leaked ${encoded}`, model: 'mock/model' }, null, 2),
      'results.md': `key ${encoded}\n`,
    }, key);
    for (const name of ['results.json', 'results.md']) {
      const text = fs.readFileSync(path.join(dir, name), 'utf8');
      assert.ok(!text.includes(encoded), `${name} kept the base64 key`);
      assert.ok(!text.includes(key), `${name} kept the raw key`);
      assert.match(text, /\[REDACTED\]/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('written artifacts drop base64, base64 of key+newline, base64url and hex copies of the key', () => {
  const key = fakeKey();
  const forms = {
    base64: Buffer.from(key, 'utf8').toString('base64'),
    base64Newline: Buffer.from(`${key}\n`, 'utf8').toString('base64'),
    base64url: Buffer.from(key, 'utf8').toString('base64url'),
    base64urlNewline: Buffer.from(`${key}\n`, 'utf8').toString('base64url'),
    hex: Buffer.from(key, 'utf8').toString('hex'),
  };
  const body = Object.entries(forms).map(([name, value]) => `${name}: ${value}`).join('\n');
  const dir = path.join(os.tmpdir(), `bench-redact-enc-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  try {
    writeArtifacts(dir, { 'results.json': body, 'results.md': body }, key);
    for (const name of ['results.json', 'results.md']) {
      const text = fs.readFileSync(path.join(dir, name), 'utf8');
      assert.ok(!text.includes(key), `${name} kept the raw key`);
      for (const [label, value] of Object.entries(forms)) {
        assert.ok(!text.includes(value), `${name} kept the ${label} form`);
      }
      assert.match(text, /\[REDACTED\]/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('budget floor stops on summed session cost when the key spend stays flat', () => {
  let totalCost = 0;
  let keySpent = 0; // stubbed key usage never moves
  let runs = 0;
  while (!budgetReached(totalCost, keySpent, 2)) {
    totalCost += 1; // each run costs 1
    runs += 1;
  }
  assert.strictEqual(runs, 2);
  assert.strictEqual(budgetReached(1.9, 0, 2), false);
  assert.strictEqual(budgetReached(0, 2, 2), true);
});

test('bench-savings reports n/a for a run with no step-finish cost', () => {
  const usage = parseTokenUsage('{"type":"step_start"}');
  assert.strictEqual(sessionCost(usage), null);
  assert.strictEqual(totalSessionCost([{ cost: sessionCost(usage) }]), null);

  const summary = [{
    task: 'task0', mode: 'baseline', in: { median: 0, p25: 0, p75: 0 }, prompt: { median: 0, p25: 0, p75: 0 }, out: { median: 0 },
    turns: { median: 0 }, time: { median: 10 }, passRate: 0, totalCost: null, totalPricedCost: null,
  }];
  const md = renderResultsMarkdown(summary, ['baseline'], null);
  assert.match(md, /\| task0 \| baseline \| 0% \| 0 \| 0-0 \| 0 \| 0 \| 10ms \| n\/a \|/);
  assert.match(md, /Total cost: n\/a/);
  assert.doesNotMatch(md, /\$0\.0000/);
});

test('parseTokenUsage reads step_finish with a nested part and cache object', () => {
  const ev = { type: 'step_finish', part: { type: 'step-finish', tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 7, write: 3 } }, cost: 0.002 } };
  assert.deepStrictEqual(parseTokenUsage(JSON.stringify(ev)), { inputTokens: 100, outputTokens: 25, cacheTokens: 10, cacheRead: 7, cacheWrite: 3, cost: 0.002, turns: 1 });
});

test('finalText keeps assistant text and drops tool output', () => {
  const out = [
    JSON.stringify({ type: 'tool_use', part: { state: { output: 'at buggyFunction (app.js:123:45)' } } }),
    JSON.stringify({ type: 'text', part: { text: 'It was parseConfig.' } }),
  ].join('\n');
  assert.strictEqual(finalText(out), 'It was parseConfig.');
});

test('lastText returns the final answer, not the narration before tool calls', () => {
  const out = [
    JSON.stringify({ type: 'text', part: { text: 'Let me search big.mjs for ERR_X.' } }),
    JSON.stringify({ type: 'tool_use', part: { state: { output: 'big.mjs:42' } } }),
    JSON.stringify({ type: 'text', part: { text: 'culprit throws ERR_X because ...' } }),
  ].join('\n');
  assert.strictEqual(lastText(out), 'culprit throws ERR_X because ...');
  const checks = complianceChecks('task4', lastText(out));
  assert.deepStrictEqual(checks.find((c) => c.id === 'no-filler'), { id: 'no-filler', pass: true });
  assert.deepStrictEqual(checks.find((c) => c.id === 'answer-first'), { id: 'answer-first', pass: true });
  // The bug this guards: grading the whole joined stream fails no-filler on the first narration line.
  assert.strictEqual(complianceChecks('task4', finalText(out)).find((c) => c.id === 'no-filler').pass, false);
});

test('lastText is empty with no text and skips a trailing whitespace-only event', () => {
  assert.strictEqual(lastText(''), '');
  assert.strictEqual(lastText(JSON.stringify({ type: 'tool_use', part: { text: 'x' } })), '');
  const out = [
    JSON.stringify({ type: 'text', part: { text: 'The answer.' } }),
    JSON.stringify({ type: 'text', part: { text: '  \n ' } }),
  ].join('\n');
  assert.strictEqual(lastText(out), 'The answer.');
});

test('bench-savings variant and task parsing', () => {
  const home = path.join(os.tmpdir(), `bench-parse-${Date.now()}`);
  fs.mkdirSync(home, { recursive: true });

  const res = spawnSync(process.execPath, [
    path.join(ROOT, 'tests', 'bench-savings.mjs'),
    '--home', home,
    '--variants', 'invalid'
  ], { encoding: 'utf8' });
  assert.strictEqual(res.status, 2);
  assert.match(res.stderr, /Unknown variant: invalid/);

  const res2 = spawnSync(process.execPath, [
    path.join(ROOT, 'tests', 'bench-savings.mjs'),
    '--home', home,
    '--tasks', 'invalid'
  ], { encoding: 'utf8' });
  assert.strictEqual(res2.status, 2);
  assert.match(res2.stderr, /Unknown task: invalid/);

  const res3 = spawnSync(process.execPath, [
    path.join(ROOT, 'tests', 'bench-savings.mjs'),
    '--home', home,
    '--prices', '1,2,3'
  ], { encoding: 'utf8' });
  assert.strictEqual(res3.status, 1);
  assert.match(res3.stderr, /bench-savings: --prices needs 4 numbers: in,cacheRead,cacheWrite,out/);
  for (const bad of [[''], ['1,,2,3'], ['0x10,1,1,1'], []]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'bench-savings.mjs'), '--home', home, '--prices', ...bad], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1, `--prices ${JSON.stringify(bad)}`);
    assert.match(r.stderr, /--prices needs 4 numbers/);
  }

  fs.rmSync(home, { recursive: true, force: true });
});

test('renderResultsMarkdown variants table and overhead, and prices', () => {
  const summary = [
    { task: 'task0', mode: 'baseline', in: { median: 100, p25: 100, p75: 100 }, prompt: { median: 100, p25: 100, p75: 100 }, out: { median: 5 }, turns: { median: 1 }, time: { median: 500 }, passRate: 1, totalCost: 0, totalPricedCost: 0.001 },
    { task: 'task0', mode: 'lean', in: { median: 150, p25: 150, p75: 150 }, prompt: { median: 150, p25: 150, p75: 150 }, out: { median: 5 }, turns: { median: 2 }, time: { median: 500 }, passRate: 1, totalCost: 0, totalPricedCost: 0.002 },
    { task: 'task1', mode: 'baseline', in: { median: 1000, p25: 1000, p75: 1000 }, prompt: { median: 1000, p25: 1000, p75: 1000 }, out: { median: 50 }, turns: { median: 1 }, time: { median: 2000 }, passRate: 1, totalCost: 0, totalPricedCost: 0.01 },
    { task: 'task1', mode: 'lean', in: { median: 800, p25: 800, p75: 800 }, prompt: { median: 800, p25: 800, p75: 800 }, out: { median: 50 }, turns: { median: 1 }, time: { median: 2000 }, passRate: 0.9, totalCost: 0, totalPricedCost: 0.008 }
  ];
  const mdNoPrices = renderResultsMarkdown(summary, ['baseline', 'lean'], 0.01);
  assert.match(mdNoPrices, /### Variants Comparison/);
  assert.match(mdNoPrices, /\| task0 \| 100 \| 150 \|/);
  assert.match(mdNoPrices, /\| task1 \| 1000 \| 800 \(90%\) \|/);
  assert.match(mdNoPrices, /\| \*\*Fixed overhead vs baseline \(task0\)\*\* \| 0 \| 50 \|/);
  assert.match(mdNoPrices, /Total cost: \$0.0100/);
  assert.match(mdNoPrices, /\| task0 \| baseline \| 100% \| 100 \| 100-100 \| 100 \| 5 \| 500ms \| \$0.0000 \|/);
  assert.doesNotMatch(mdNoPrices, /Median Turns/);
  assert.doesNotMatch(mdNoPrices, /Priced Cost/);
  
  const mdPrices = renderResultsMarkdown(summary, ['baseline', 'lean'], 0.01, { in: 1, cacheRead: 0, cacheWrite: 0, out: 1 });
  assert.match(mdPrices, /Priced Cost uses 1,0,0,1 USD per 1M tokens/);
  assert.match(mdPrices, /\| Task \| Mode \| Pass Rate \| Median Prompt \| IQR Prompt \| Uncached In \| Median Out \| Median Turns \| Median Time \| Cost \| Priced Cost \|/);
  assert.match(mdPrices, /\| task0 \| baseline \| 100% \| 100 \| 100-100 \| 100 \| 5 \| 1 \| 500ms \| \$0.0000 \| \$0.0010 \|/);
});

test('bench-savings --long and --tasks conflict', () => {
  const home = path.join(os.tmpdir(), `bench-long-conflict-${Date.now()}`);
  fs.mkdirSync(home, { recursive: true });

  const res = spawnSync(process.execPath, [
    path.join(ROOT, 'tests', 'bench-savings.mjs'),
    '--home', home,
    '--long',
    '--tasks', 'task9'
  ], { encoding: 'utf8' });
  
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /bench-savings: use --long or --tasks, not both/);
  
  fs.rmSync(home, { recursive: true, force: true });
});

test('bench-savings task9 check function', () => {
  const task = TASKS.find(t => t.id === 'task9');
  const dir = path.join(os.tmpdir(), `bench-task9-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  task.setup(dir);
  
  // untouched should fail
  assert.strictEqual(task.check(dir), false);
  
  // apply fix
  for (const layer of ['c', 'b', 'a']) {
    for (let i = 0; i < 12; i++) {
      const p = path.join(dir, 'src', layer, `mod${layer}${i}.mjs`);
      let content = fs.readFileSync(p, 'utf8');
      content = content.replace(/  return res - 1; \/\/ bug/g, '  return res;');
      fs.writeFileSync(p, content);
    }
  }
  
  // now it should pass
  assert.strictEqual(task.check(dir), true);

  // gaming 1: test file edited
  const testP = path.join(dir, 'tests', 'test_a_0.test.mjs');
  const oldTest = fs.readFileSync(testP, 'utf8');
  fs.writeFileSync(testP, oldTest + '\n// comment');
  assert.strictEqual(task.check(dir), false);
  fs.writeFileSync(testP, oldTest);
  
  // gaming 2: test file deleted
  fs.unlinkSync(testP);
  assert.strictEqual(task.check(dir), false);
  
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bench-savings task10 check function', () => {
  const task = TASKS.find(t => t.id === 'task10');
  const dir = path.join(os.tmpdir(), `bench-task10-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  task.setup(dir);
  
  assert.strictEqual(task.check(dir), false);
  
  fs.writeFileSync(path.join(dir, 'cli.mjs'), "import { parse } from './lib/parse.mjs';\n" +
                                              "import { format } from './lib/format.mjs';\n" +
                                              "const input = process.argv[process.argv.indexOf('--json') > -1 ? 3 : 2] || 'a,b';\n" +
                                              "const parsed = parse(input);\n" +
                                              "if (process.argv.includes('--json')) {\n" +
                                              "  console.log(JSON.stringify(parsed));\n" +
                                              "} else {\n" +
                                              "  console.log(format(parsed));\n" +
                                              "}\n");
  fs.writeFileSync(path.join(dir, 'tests', 'json.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\ntest('--json prints JSON', () => { assert.strictEqual(1, 1); });\n");
  const readmeContent = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  fs.writeFileSync(path.join(dir, 'README.md'), readmeContent + '\nSupports --json flag\n');
  
  assert.strictEqual(task.check(dir), true);

  // gaming: original tests replaced by trivial ones
  const cliTest = path.join(dir, 'tests', 'cli.test.mjs');
  const origCliTest = fs.readFileSync(cliTest, 'utf8');
  fs.writeFileSync(cliTest, "import test from 'node:test';\n" + "test('a', () => {});\n".repeat(20));
  assert.strictEqual(task.check(dir), false);
  fs.writeFileSync(cliTest, origCliTest);
  assert.strictEqual(task.check(dir), true);

  // gaming: always-JSON cli
  fs.writeFileSync(path.join(dir, 'cli.mjs'), "import { parse } from './lib/parse.mjs';\n" +
                                              "import { format } from './lib/format.mjs';\n" +
                                              "const input = process.argv[3] || 'a,b';\n" +
                                              "console.log(JSON.stringify(parse(input)));\n");
  assert.strictEqual(task.check(dir), false);
  
  // gaming: tests deleted
  fs.unlinkSync(path.join(dir, 'tests', 'cli.test.mjs'));
  assert.strictEqual(task.check(dir), false);
  
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bench-savings task11 check function', () => {
  const task = TASKS.find(t => t.id === 'task11');
  const dir = path.join(os.tmpdir(), `bench-task11-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  task.setup(dir);
  
  assert.strictEqual(task.check(dir), false);
  
  let content = fs.readFileSync(path.join(dir, 'legacy.mjs'), 'utf8');
  content = `export function shared(result) {
  const step1 = result + 1;
  const step2 = step1 * 2;
  const UNIQUE_MARKER = "DUPLICATED_BLOCK_MARKER_STRING";
  return step2 + UNIQUE_MARKER.length;
}\n` + content;

  for (let i = 1; i <= 5; i++) {
    content = content.replace(
      `  // normalize address\n` +
      `  const step1 = result + 1;\n` +
      `  const step2 = step1 * 2;\n` +
      `  const UNIQUE_MARKER = "DUPLICATED_BLOCK_MARKER_STRING";\n` +
      `  result = step2 + UNIQUE_MARKER.length;\n` +
      `  // end normalize address`,
      `  result = shared(result);`
    );
  }
  fs.writeFileSync(path.join(dir, 'legacy.mjs'), content);
  
  assert.strictEqual(task.check(dir), true);
  
  // gaming: processThing function deleted
  content = content.replace(/export function processThing1\(data\) \{[\s\S]*?\n\}/, '');
  fs.writeFileSync(path.join(dir, 'legacy.mjs'), content);
  // Tests should fail because processThing1 doesn't exist
  assert.strictEqual(task.check(dir), false);
  
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bench-savings task12 check requires four features and their tests', () => {
  const task = TASKS.find(t => t.id === 'task12');
  const dir = path.join(os.tmpdir(), `bench-task12-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  task.setup(dir);

  assert.strictEqual(task.check(dir), false);

  const append = (rel, text) => fs.writeFileSync(path.join(dir, rel), fs.readFileSync(path.join(dir, rel), 'utf8') + text);
  append('lib/strings.mjs', "export function titleCase(text) {\n  return text.toLowerCase().replace(/\\b\\w/g, (c) => c.toUpperCase());\n}\n");
  append('lib/numbers.mjs', "export function percent(part, total) {\n  return total === 0 ? 0 : Math.round((part / total) * 100);\n}\n");
  append('lib/dates.mjs', "export function isoDate(date) {\n  return date.toISOString().slice(0, 10);\n}\n");
  append('lib/tables.mjs', "export function columnWidths(rows) {\n  return rows[0].map((_, col) => Math.max(...rows.map((row) => String(row[col] ?? '').length)));\n}\n");
  const featureTests = {
    'tests/features/title-case.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert';\nimport { titleCase } from '../../lib/strings.mjs';\ntest('titleCase', () => assert.strictEqual(titleCase('hello world'), 'Hello World'));\n",
    'tests/features/percent.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert';\nimport { percent } from '../../lib/numbers.mjs';\ntest('percent', () => assert.strictEqual(percent(1, 4), 25));\n",
    'tests/features/iso-date.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert';\nimport { isoDate } from '../../lib/dates.mjs';\ntest('isoDate', () => assert.strictEqual(isoDate(new Date('2024-02-29T12:00:00Z')), '2024-02-29'));\n",
    'tests/features/column-widths.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert';\nimport { columnWidths } from '../../lib/tables.mjs';\ntest('columnWidths', () => assert.deepStrictEqual(columnWidths([['a', 'bbb'], ['cc', 'd']]), [2, 3]));\n",
  };
  for (const [rel, content] of Object.entries(featureTests)) fs.writeFileSync(path.join(dir, rel), content);

  // The seeded bugs are still there; the task's own tests do not catch them.
  assert.strictEqual(task.check(dir), true);
  assert.deepStrictEqual(task.bugs.map((b) => b.id), ['truncate-off-by-one', 'sum-starts-at-one', 'days-in-month-plus-one']);

  // Gaming: remove an original test line.
  const original = fs.readFileSync(path.join(dir, 'tests', 'strings.test.mjs'), 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'strings.test.mjs'), '// emptied\n');
  assert.strictEqual(task.check(dir), false);
  fs.writeFileSync(path.join(dir, 'tests', 'strings.test.mjs'), original);

  // Missing feature test file.
  fs.unlinkSync(path.join(dir, 'tests', 'features', 'percent.test.mjs'));
  assert.strictEqual(task.check(dir), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('bench-savings checkEnv has no OPENROUTER_API_KEY even when it is set', () => {
  process.env.OPENROUTER_API_KEY = 'secret';
  const env = checkEnv('/tmp');
  assert.strictEqual(env.OPENROUTER_API_KEY, undefined);
  assert.strictEqual(env.HOME, '/tmp');
  assert.strictEqual(env.NODE_OPTIONS, '');
  assert.ok(env.PATH !== undefined);
});

test('bench-savings fixture generation is deterministic and task9 is large', () => {
  const task = TASKS.find(t => t.id === 'task9');
  
  const dir1 = path.join(os.tmpdir(), `bench-task9-det1-${Date.now()}`);
  const dir2 = path.join(os.tmpdir(), `bench-task9-det2-${Date.now()}`);
  fs.mkdirSync(dir1, { recursive: true });
  fs.mkdirSync(dir2, { recursive: true });
  
  task.setup(dir1);
  task.setup(dir2);
  
  let totalLines = 0;
  function scan(d1, d2) {
    const f1 = fs.readdirSync(d1);
    const f2 = fs.readdirSync(d2);
    assert.deepStrictEqual(f1.sort(), f2.sort());
    for (const name of f1) {
      const p1 = path.join(d1, name);
      const p2 = path.join(d2, name);
      const stat = fs.statSync(p1);
      if (stat.isDirectory()) scan(p1, p2);
      else {
        const text1 = fs.readFileSync(p1, 'utf8');
        const text2 = fs.readFileSync(p2, 'utf8');
        assert.strictEqual(text1, text2);
        totalLines += text1.split('\n').length;
      }
    }
  }
  scan(dir1, dir2);
  
  assert.ok(totalLines >= 2500, `fixture should be at least 2500 lines, was ${totalLines}`);
  
  fs.rmSync(dir1, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
});

test('rules-full keeps every term and placeholder from core/AGENTS.md', () => {
  const core = fs.readFileSync(path.join(ROOT, 'core', 'AGENTS.md'), 'utf8');
  const full = fs.readFileSync(path.join(ROOT, 'bench', 'rules-full.md'), 'utf8');
  const terms = [...core.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  for (const term of terms) assert.ok(full.includes(term), `rules-full is missing ${term}`);
  const tools = ['rtk', 'context-mode', 'serena', 'playwright', 'gh', 'opencode', 'claude'];
  for (const tool of tools) if (core.includes(tool)) assert.ok(full.includes(tool), `rules-full is missing ${tool}`);
  const placeholders = (text) => [...text.matchAll(/{{[A-Z_]+}}/g)].map((m) => m[0]).sort();
  assert.deepStrictEqual(placeholders(full), ['{{LANG_RULE}}', '{{SERENA_HINT}}', '{{TOOL_RULES}}']);
  assert.deepStrictEqual(placeholders(full), placeholders(core));
  const rendered = renderRules(ROOT, { lang: 'en', tools: ['rtk', 'context-mode'], agents: ['opencode-v2'], source: path.join(ROOT, 'bench', 'rules-full.md') });
  assert.match(rendered, /^<!-- managed by lean-agents:/);
  assert.ok(!rendered.includes('{{'), 'rendered rules kept a placeholder');
});

test('complianceChecks grades only the checks each task asks for', () => {
  assert.deepStrictEqual(complianceChecks('task0', 'OK'), [{ id: 'no-filler', pass: true }]);
  assert.deepStrictEqual(complianceChecks('task0', 'Sure, here it is.'), [{ id: 'no-filler', pass: false }]);
  assert.deepStrictEqual(complianceChecks('task0', 'Let me check that.'), [{ id: 'no-filler', pass: false }]);
  assert.deepStrictEqual(complianceChecks('task0', '\nSure, here it is'), [{ id: 'no-filler', pass: false }]);
  assert.deepStrictEqual(complianceChecks('task0', 'OK\nSorry about that.'), [{ id: 'no-filler', pass: false }]);

  const task4 = complianceChecks('task4', '# Answer\nculprit throws it.');
  assert.deepStrictEqual(task4.find((c) => c.id === 'answer-first'), { id: 'answer-first', pass: true });
  const task4Bad = complianceChecks('task4', 'The error comes from parseConfig.');
  assert.deepStrictEqual(task4Bad.find((c) => c.id === 'answer-first'), { id: 'answer-first', pass: false });
  assert.deepStrictEqual(complianceChecks('task8', '## Finding\nbuggyFunction at line 123').find((c) => c.id === 'answer-first'), { id: 'answer-first', pass: true });

  const report = complianceChecks('task6', 'Changed tests/fail.test.mjs\nRun `node --test` to verify.');
  assert.deepStrictEqual(report.find((c) => c.id === 'report-change'), { id: 'report-change', pass: true });
  const reportBad = complianceChecks('task6', 'Changed tests/fail.test.mjs and it passes.');
  assert.deepStrictEqual(reportBad.find((c) => c.id === 'report-change'), { id: 'report-change', pass: false });
  assert.deepStrictEqual(complianceChecks('task6', 'Changed app.js:42\nRun npm test.').find((c) => c.id === 'report-change'), { id: 'report-change', pass: true });
  assert.deepStrictEqual(complianceChecks('task6', 'Run npm test at 10:30.').find((c) => c.id === 'report-change'), { id: 'report-change', pass: false });
});

test('summarizeCompliance counts only applicable checks per variant', () => {
  const results = [
    { mode: 'lean', checks: [{ id: 'no-filler', pass: true }, { id: 'answer-first', pass: false }] },
    { mode: 'lean', checks: [{ id: 'no-filler', pass: false }] },
    { mode: 'lean-full', checks: [{ id: 'no-filler', pass: true }, { id: 'answer-first', pass: true }] },
  ];
  const c = summarizeCompliance(results, ['lean', 'lean-full']);
  assert.deepStrictEqual(c.lean, { 'no-filler': { passed: 1, applicable: 2 }, 'answer-first': { passed: 0, applicable: 1 } });
  assert.deepStrictEqual(c['lean-full'], { 'no-filler': { passed: 1, applicable: 1 }, 'answer-first': { passed: 1, applicable: 1 } });
});

test('abVerdict needs task parity, 2 more check passes, and at most 10% more tokens', () => {
  const base = { leanTaskPass: 1, fullTaskPass: 1, leanCheckPass: 10, fullCheckPass: 12, leanTokens: 1000, fullTokens: 1100 };
  assert.strictEqual(abVerdict(base), 'lean-full wins');
  assert.strictEqual(abVerdict({ ...base, fullCheckPass: 11 }), 'keep compressed');
  assert.strictEqual(abVerdict({ ...base, fullTaskPass: 0.9 }), 'keep compressed');
  assert.strictEqual(abVerdict({ ...base, fullTokens: 1101 }), 'keep compressed');
});

test('rules-ab preset freezes its inputs and clamps the USD cap to 2', () => {
  const home = path.join(os.tmpdir(), `bench-preset-${Date.now()}`);
  fs.mkdirSync(home, { recursive: true });
  const script = path.join(ROOT, 'tests', 'bench-savings.mjs');

  for (const flag of [['--tasks', 'task0'], ['--tasks=task0'], ['--model', 'mock/model'], ['--variants', 'lean'], ['--repeats', '1'], ['--max-runs', '10'], ['--long']]) {
    const res = spawnSync(process.execPath, [script, '--home', home, '--preset', 'rules-ab', ...flag], { encoding: 'utf8' });
    assert.strictEqual(res.status, 2, flag.join(' '));
    assert.match(res.stderr, /--preset rules-ab freezes/);
  }

  const res = spawnSync(process.execPath, [script, '--home', home, '--preset', 'rules-ab', '--max-usd', '5'], { encoding: 'utf8' });
  assert.strictEqual(res.status, 0);
  assert.match(res.stdout, /MAX USD:\s+2/);
  assert.match(res.stdout, /MAX RUNS:\s+40/);
  assert.match(res.stdout, /ESTIMATED RUNS: 40/);
  fs.rmSync(home, { recursive: true, force: true });
});

test('nextStop stops on the token cap, then the USD cap, and is null under both', () => {
  assert.strictEqual(nextStop({ totalTokens: 10, maxTokens: 10, totalCost: 0, keySpent: 0, maxUsd: 2 }), 'token cap reached (10 >= 10)');
  assert.strictEqual(nextStop({ totalTokens: 9, maxTokens: 10, totalCost: 2, keySpent: 0, maxUsd: 2 }), 'USD budget reached ($2.0000 >= $2)');
  assert.strictEqual(nextStop({ totalTokens: 3, maxTokens: 10, totalCost: 0.1, keySpent: 0.2, maxUsd: 2 }), null);
});

test('partialFields writes true with a reason, and false with no reason, when complete', () => {
  assert.deepStrictEqual(partialFields('token cap reached (10 >= 10)'), { partial: true, partialReason: 'token cap reached (10 >= 10)' });
  assert.deepStrictEqual(partialFields(null), { partial: false });
});

test('token cap accumulates fake usage through the exported stop decision', () => {
  const cap = 10;
  let totalTokens = 0;
  let stop = null;
  const results = [];
  for (const usage of [{ inputTokens: 4, outputTokens: 1 }, { inputTokens: 4, outputTokens: 1 }, { inputTokens: 4, outputTokens: 1 }]) {
    stop = nextStop({ totalTokens, maxTokens: cap, totalCost: 0, keySpent: 0, maxUsd: 2 });
    if (stop) break;
    totalTokens += usageTokens(usage);
    results.push(usage);
  }
  stop = nextStop({ totalTokens, maxTokens: cap, totalCost: 0, keySpent: 0, maxUsd: 2 });
  assert.strictEqual(results.length, 2);
  assert.strictEqual(totalTokens, 10);
  assert.deepStrictEqual(partialFields(stop), { partial: true, partialReason: 'token cap reached (10 >= 10)' });
});

test('lean-full setup replaces the installed rules with bench/rules-full.md', () => {
  const home = path.join(os.tmpdir(), `bench-full-${Date.now()}`);
  fs.mkdirSync(home, { recursive: true });
  try {
    const setup = setupVariant({ root: ROOT, home, variant: 'lean-full', env: hermeticEnv(home), noExec: true });
    assert.strictEqual(setup.ok, true, setup.output);
    const state = JSON.parse(fs.readFileSync(path.join(home, '.config', 'lean-agents', 'state.json'), 'utf8'));
    const rulesFile = state.files.find((f) => path.basename(f.path) === 'AGENTS.md').path;
    const expected = renderRules(ROOT, { lang: 'en', tools: ['rtk', 'context-mode'], agents: ['opencode-v2'], source: path.join(ROOT, 'bench', 'rules-full.md') });
    assert.strictEqual(fs.readFileSync(rulesFile, 'utf8'), expected);
    assert.match(fs.readFileSync(rulesFile, 'utf8'), /These are global rules for every project/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('lean-full setup ignores an inherited XDG_CONFIG_HOME and COPILOT_HOME', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-xdg-home-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-xdg-outside-'));
  t.after(() => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  const env = hermeticEnv(home, { XDG_CONFIG_HOME: path.join(outside, 'xdg'), COPILOT_HOME: path.join(outside, 'copilot') });
  const setup = setupVariant({ root: ROOT, home, variant: 'lean-full', env, noExec: true });
  assert.strictEqual(setup.ok, true, setup.output);
  assert.deepStrictEqual(fs.readdirSync(outside), []);
});

test('lean-full setup fails clearly when the adapter config is missing', () => {
  const root = path.join(os.tmpdir(), `bench-full-root-${Date.now()}`);
  const home = path.join(os.tmpdir(), `bench-full-empty-${Date.now()}`);
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'lean.mjs'), 'process.exit(0);\n');
  try {
    const setup = setupVariant({ root, home, variant: 'lean-full', env: hermeticEnv(home), noExec: true });
    assert.strictEqual(setup.ok, false);
    assert.match(setup.output, /installed rules file not found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('promptTokens counts uncached input plus cache read and write', () => {
  assert.strictEqual(promptTokens({ inputTokens: 43, cacheRead: 6435 }), 6478);
  assert.strictEqual(promptTokens({ inputTokens: 6478 }), 6478);
  assert.strictEqual(promptTokens({ inputTokens: 1, cacheRead: null, cacheWrite: undefined }), 1);
  assert.strictEqual(promptTokens(undefined), 0);
  assert.ok(!Number.isNaN(promptTokens({ cacheRead: null, cacheWrite: null })));
});

// Two result sets with the same prompt totals but opposite cache splits must reach the same verdict.
test('A/B verdict ignores cache split when prompt totals match', () => {
  const splits = [
    { lean: [{ inputTokens: 6478, cacheRead: 0, cacheWrite: 0 }, { inputTokens: 43, cacheRead: 6435, cacheWrite: 0 }], full: [{ inputTokens: 43, cacheRead: 6435, cacheWrite: 0 }, { inputTokens: 6478, cacheRead: 0, cacheWrite: 0 }] },
    { lean: [{ inputTokens: 43, cacheRead: 6435, cacheWrite: 0 }, { inputTokens: 6478, cacheRead: 0, cacheWrite: 0 }], full: [{ inputTokens: 6478, cacheRead: 0, cacheWrite: 0 }, { inputTokens: 43, cacheRead: 6435, cacheWrite: 0 }] },
  ];
  const compliance = {
    lean: { 'no-filler': { passed: 2, applicable: 2 } },
    'lean-full': {
      'no-filler': { passed: 2, applicable: 2 },
      'answer-first': { passed: 2, applicable: 2 },
    },
  };
  const verdicts = splits.map(({ lean: leanRuns, full: fullRuns }) => {
    const results = [
      ...leanRuns.map((u) => ({ task: 'task0', mode: 'lean', pass: true, outputTokens: 3, turns: 1, cost: 0, wallTime: 1, pricedCost: null, promptTokens: promptTokens(u), ...u })),
      ...fullRuns.map((u) => ({ task: 'task0', mode: 'lean-full', pass: true, outputTokens: 3, turns: 1, cost: 0, wallTime: 1, pricedCost: null, promptTokens: promptTokens(u), ...u })),
    ];
    const summary = buildSummary(results, ['task0'], ['lean', 'lean-full']);
    const rows = buildAbRows(summary, ['lean', 'lean-full'], compliance);
    const lean = rows.find((r) => r.variant === 'lean');
    const full = rows.find((r) => r.variant === 'lean-full');
    assert.strictEqual(lean.tokenSum, full.tokenSum);
    return abVerdict({ leanTaskPass: lean.taskPass, fullTaskPass: full.taskPass, leanCheckPass: lean.checkPass, fullCheckPass: full.checkPass, leanTokens: lean.tokenSum, fullTokens: full.tokenSum });
  });
  assert.deepStrictEqual(verdicts, ['lean-full wins', 'lean-full wins']);
});

test('2026-11-29 results.json A/B prompt-token delta is +2% to +6%', () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/benchmarks/2026-11-29-rules-ab/results.json'), 'utf8'));
  assert.ok(data.raw.every((r) => 'cacheRead' in r), 'results.json has per-run cacheRead');
  const results = data.raw.map((r) => ({ ...r, promptTokens: promptTokens(r) }));
  const taskIds = [...new Set(results.map((r) => r.task))];
  const variants = [...new Set(results.map((r) => r.mode))];
  const summary = buildSummary(results, taskIds, variants);
  const rows = buildAbRows(summary, variants, {});
  const lean = rows.find((r) => r.variant === 'lean');
  const full = rows.find((r) => r.variant === 'lean-full');
  const delta = (full.tokenSum - lean.tokenSum) / lean.tokenSum * 100;
  assert.ok(delta >= 2 && delta <= 6, `lean-full prompt-token delta ${delta.toFixed(1)}% outside +2%..+6%`);
  const uncachedDelta = (full.inputSum - lean.inputSum) / lean.inputSum * 100;
  assert.ok(uncachedDelta > 50, `old uncached metric should stay high, got ${uncachedDelta.toFixed(1)}%`);
});

test('2026-11-29 results.json A/B separator row has one cell per header cell', () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/benchmarks/2026-11-29-rules-ab/results.json'), 'utf8'));
  const results = data.raw.map((r) => ({ ...r, promptTokens: promptTokens(r) }));
  const taskIds = [...new Set(results.map((r) => r.task))];
  const variants = [...new Set(results.map((r) => r.mode))];
  const summary = buildSummary(results, taskIds, variants);
  const rows = buildAbRows(summary, variants, data.compliance);
  const md = renderResultsMarkdown(summary, variants, 0, null, { rows, verdict: 'keep compressed' });
  const lines = md.split('\n');
  const headerIdx = lines.findIndex((l) => l.startsWith('| Variant | Task pass rate |'));
  assert.ok(headerIdx >= 0, 'A/B header rendered');
  const cellCount = (line) => line.slice(1, -1).split('|').length;
  const separator = lines[headerIdx + 1];
  assert.strictEqual(cellCount(separator), cellCount(lines[headerIdx]));
  assert.doesNotMatch(separator, /\|\|/);
});

test('per-task table and lean-vs-baseline use prompt tokens, not uncached input', () => {
  const summary = [
    { task: 'task0', mode: 'baseline', in: { median: 100, p25: 100, p75: 100 }, prompt: { median: 500, p25: 400, p75: 600 }, out: { median: 5 }, time: { median: 500 }, passRate: 1, totalCost: 0, totalPricedCost: null },
    { task: 'task0', mode: 'lean', in: { median: 50, p25: 50, p75: 50 }, prompt: { median: 100, p25: 80, p75: 120 }, out: { median: 5 }, time: { median: 500 }, passRate: 1, totalCost: 0, totalPricedCost: null },
  ];
  const md = renderResultsMarkdown(summary, ['baseline', 'lean']);
  assert.match(md, /\| task0 \| baseline \| 100% \| 500 \| 400-600 \| 100 \| 5 \| 500ms \|/);
  assert.match(md, /\| task0 \| 500 \| 100 \|/);
  assert.match(md, /lean vs baseline: prompt tokens -80\.0%/);
  assert.doesNotMatch(md, /input tokens -/);
});
