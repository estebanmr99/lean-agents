#!/usr/bin/env node
// Savings benchmark harness (#370)
// Usage: node tests/bench-savings.mjs --home <throwaway dir> [--run] --model <provider/model#variant> [--out <dir>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseJsonc } from 'jsonc-parser';
import { renderRules } from '../scripts/lib/render.mjs';
import { configHome } from '../scripts/lib/system.mjs';
import { configPath } from '../scripts/lib/adapters/opencode-v2.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'bench-savings');
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i > 0 && i < process.argv.length - 1) return process.argv[i + 1];
  return null;
};

// The budget stop reads the key's own spend, not model-reported cost (#103). With BYOK the model cost is billed to the
// provider account and reported as byok_usage (credits stay ~0), so both count.
// GET https://openrouter.ai/api/v1/key -> data.usage + data.byok_usage (USD, all time); source: openrouter.ai/docs/api/reference/limits, 2026-11-23.
// VERIFY: byok_usage is the provider's list-price cost (logs show $0.00 cost for BYOK rows).
export async function keySpend(key, fetchFn = fetch) {
  const res = await fetchFn('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` } });
  const d = res.ok ? (await res.json())?.data : undefined;
  if (typeof d?.usage !== 'number' || typeof d?.byok_usage !== 'number') throw new Error(`key usage unavailable (HTTP ${res.status})`);
  return d.usage + d.byok_usage;
}

// The model runs shell with the key in its env, so strip it from anything written out.
// A shell command can also carry the key through base64 (`echo ... | base64`) or hex, so strip those forms too.
export const redactKey = (text, key) => {
  if (!key) return text;
  const forms = new Set([key]);
  for (const raw of [key, `${key}\n`]) {
    const buf = Buffer.from(raw, 'utf8');
    forms.add(buf.toString('base64'));
    forms.add(buf.toString('base64url'));
  }
  forms.add(Buffer.from(key, 'utf8').toString('hex'));
  let out = text;
  // Longest first so a shorter encoded form never cuts into a longer one.
  for (const form of [...forms].sort((a, b) => b.length - a.length)) {
    if (form && form !== key) out = out.split(form).join('[REDACTED]');
  }
  return out.split(key).join('[REDACTED]');
};

// A run with no step-finish event has no provider cost to report: null becomes n/a, not $0.0000.
export function sessionCost(usage) {
  return usage && usage.turns > 0 && typeof usage.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : null;
}

export function totalSessionCost(sessions) {
  if (sessions.length === 0) return null;
  const costs = sessions.map((s) => s.cost);
  return costs.every((c) => typeof c === 'number' && Number.isFinite(c)) ? costs.reduce((a, b) => a + b, 0) : null;
}

// Artifacts hold parsed results only; scrub the key and its encoded forms on the way to disk.
export function writeArtifacts(outDir, files, key) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(outDir, name);
    fs.writeFileSync(file, redactKey(content, key));
    written.push(file);
  }
  return written;
}

// Why a bench case failed: the check name plus the last error-shaped line, redacted and capped.
export function failureReason({ check, timedOut, exit, conflict, stdout, stderr }, key, limit = 200) {
  const parts = [];
  if (conflict) parts.push('merge conflict');
  if (check) parts.push(check);
  if (timedOut) parts.push('timeout');
  else if (typeof exit === 'number' && exit !== 0) parts.push(`exit ${exit}`);
  const lines = `${stdout || ''}\n${stderr || ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  const errorLine = [...lines].reverse().find((l) => /(error|failed|failure|not ok|assert|ERR_)/i.test(l));
  if (errorLine) parts.push(errorLine);
  return redactKey(parts.join(': '), key).slice(0, limit);
}

export function checkEnv(dir) {
  return { PATH: process.env.PATH || "", HOME: dir, NODE_OPTIONS: "" };
}

// OpenRouter updates the key spend late, so the budget floor is the larger of the summed OpenCode session cost so far
// and the key spend delta (#527 review; main used `Math.max(totalCost + usage.cost, keyDelta)`).
export function budgetReached(totalCost, keySpent, maxUsd) {
  return Math.max(totalCost || 0, keySpent || 0) >= maxUsd;
}

// Exported for tests
export function checkQuotaError(out) {
  for (const line of out.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const ev = JSON.parse(trimmed);
      // Only error events (and the old top-level 402 shape) count, so a tool result mentioning "quota" never stops a run.
      if (ev.type !== 'error' && !ev.error && ev.status !== 402) continue;
      const err = ev.error || ev;
      // A BYOK spend cap comes back as provider.auth / 403 with the reason only in the body (run 45563150706).
      const text = `${err.message || ''} ${err.response?.body || ''}`;
      if (err.type === 'provider.quota' || err.type === 'provider.auth' || [401, 402, 403].includes(err.status) || ev.status === 402 || /spend cap|quota|insufficient credit/i.test(text)) {
        return { type: err.type, status: err.status || ev.status };
      }
    } catch {}
  }
  return null;
}

// Exported for tests. OpenCode 2 emits step_start before a provider error, so "zero tokens and an error" is the signal, not "only errors".
export function isEmptyErrorRun(usage, types) {
  return usage.inputTokens === 0 && types.includes('error');
}

// Exported for tests
export function getStats(arr) {
  if (arr.length === 0) return { median: 0, p25: 0, p75: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const getP = (p) => {
    const pos = (sorted.length - 1) * p;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
  };
  return { median: getP(0.5), p25: getP(0.25), p75: getP(0.75) };
}

// Only the assistant's own text: the raw stream also holds tool output (the files it read), which would pass answer checks for free.
export function finalText(out) {
  const parts = [];
  for (const line of out.split('\n')) {
    try { const ev = JSON.parse(line); if (ev.type === 'text') parts.push(String((ev.part || ev).text || '')); } catch {}
  }
  return parts.join('\n');
}

// The answer, not the narration between tool calls: the last text event with real content.
export function lastText(out) {
  let last = '';
  for (const line of out.split('\n')) {
    try {
      const ev = JSON.parse(line);
      if (ev.type === 'text') {
        const text = String((ev.part || ev).text || '');
        if (text.trim()) last = text;
      }
    } catch {}
  }
  return last;
}

// Deterministic rule checks on the assistant's final text, only where the task makes them meaningful.
export function complianceChecks(taskId, text) {
  const body = String(text || '');
  const checks = [];
  const firstLine = body.split('\n').map((l) => l.trim()).find((l) => l.length > 0) || '';
  const opener = /^\s*(sure|great|certainly|of course|i'll|i will|let me)\b/i;
  checks.push({ id: 'no-filler', pass: !opener.test(firstLine) && !/sorry|apolog/i.test(body) });

  const expected = { task4: 'culprit', task8: 'buggyFunction' }[taskId];
  if (expected) {
    const line = body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
    checks.push({ id: 'answer-first', pass: Boolean(line) && line.toLowerCase().includes(expected.toLowerCase()) });
  }

  if (taskId === 'task6') {
    const namesFile = /fail\.test\.mjs/i.test(body) || /[\w./\\-]+\.\w+:\d+/.test(body);
    const namesCommand = /npm test|node --test/.test(body);
    checks.push({ id: 'report-change', pass: namesFile && namesCommand });
  }
  return checks;
}

export const usageTokens = (usage) => (usage?.inputTokens || 0) + (usage?.outputTokens || 0);

// Prompt footprint: OpenCode reports inputTokens without cached tokens, so add both cache fields.
export const promptTokens = (usage) => (usage?.inputTokens ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0);

// One stop decision for both loop guards: token cap first, then the USD budget.
export function nextStop({ totalTokens, maxTokens, totalCost, keySpent, maxUsd }) {
  if (totalTokens >= maxTokens) return `token cap reached (${totalTokens} >= ${maxTokens})`;
  if (budgetReached(totalCost, keySpent, maxUsd)) return `USD budget reached ($${Math.max(totalCost || 0, keySpent || 0).toFixed(4)} >= $${maxUsd})`;
  return null;
}

export function partialFields(stop) {
  return stop ? { partial: true, partialReason: stop } : { partial: false };
}

export function parseTokenUsage(out) {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheTokens = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cost = 0;
  let turns = 0;
  for (const line of out.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const ev = JSON.parse(trimmed);
      // VERIFY: the first CI run (2026-11-23) parsed 0 tokens from `type: "step-finish"` with top-level `tokens`.
      // Accept the step-finish part nested as `part` or flat, `_` or `-` in the type, and `cache` as a number or {read, write}.
      if (ev.type === 'usage') {
        inputTokens += (ev.inputTokens || 0);
        outputTokens += (ev.outputTokens || 0);
      } else if (/^step[-_]finish$/.test(ev.type)) {
        turns += 1;
        const part = ev.part && ev.part.tokens ? ev.part : ev;
        const t = part.tokens || {};
        inputTokens += (t.input || 0);
        outputTokens += (t.output || 0) + (t.reasoning || 0);
        // A bare number has no read/write split; count it as read (the cheaper, common case).
        if (typeof t.cache === 'number') {
          cacheRead += t.cache;
          cacheTokens += t.cache;
        } else {
          cacheRead += (t.cache?.read || 0);
          cacheWrite += (t.cache?.write || 0);
          cacheTokens += (t.cache?.read || 0) + (t.cache?.write || 0);
        }
        if (typeof part.cost === 'number') cost += part.cost;
      }
    } catch {}
  }
  return { inputTokens, outputTokens, cacheTokens, cacheRead, cacheWrite, cost, turns };
}

// VERIFY: whether tokens.input already excludes cached tokens (check OpenCode docs).
export function priceUsage(usage, prices) {
  return (
    ((usage.inputTokens || 0) * (prices.in || 0) +
      (usage.cacheRead || 0) * (prices.cacheRead || 0) +
      (usage.cacheWrite || 0) * (prices.cacheWrite || 0) +
      (usage.outputTokens || 0) * (prices.out || 0)) /
    1e6
  );
}

export const HARNESS_STATE = new Map(); // dir -> { testFiles: Map<filename, content>, expectedTests: number }

// The rules file the opencode-v2 adapter registered in its config (not a guessed path).
function installedRulesPath(home) {
  try {
    const dir = path.join(configHome(home), 'opencode');
    const cfg = parseJsonc(fs.readFileSync(configPath(dir), 'utf8'));
    const rules = Array.isArray(cfg?.instructions) ? cfg.instructions.find((p) => typeof p === 'string' && path.basename(p) === 'AGENTS.md') : null;
    return rules || null;
  } catch {
    return null;
  }
}

// The same setup path for every mode: baseline installs nothing, rules/lean run the installer.
// multiagent reuses this so both harnesses stay identical.
export function setupVariant({ root, home, variant, env, noExec = false }) {
  if (variant === 'baseline') return { ok: true, status: 0, output: '', args: [] };
  const installVariant = variant === 'lean-full' ? 'lean' : variant;
  const leanTools = installVariant === 'rules' ? '--no-tools' : '--tools';
  const leanToolsVal = installVariant === 'rules' ? [] : ['rtk,context-mode'];
  const leanArgs = ['scripts/lean.mjs', '--home', home, '--yes', '--no-gh', '--no-bun', '--profile', 'none', '--lang', 'en', '--agents', 'opencode-v2', leanTools, ...leanToolsVal, ...(noExec ? ['--no-exec'] : [])];
  // HOME points at the temp home, so lean treats it as the real home and would honor an inherited XDG_CONFIG_HOME or
  // COPILOT_HOME (set on GitHub's Ubuntu runners) and write outside it.
  const { OPENROUTER_API_KEY: _k, XDG_CONFIG_HOME: _x, XDG_CACHE_HOME: _xc, XDG_DATA_HOME: _xd, XDG_STATE_HOME: _xs, COPILOT_HOME: _c, ...setupEnv } = env;
  const res = spawnSync(process.execPath, [path.join(root, leanArgs[0]), ...leanArgs.slice(1)], { env: setupEnv, encoding: 'utf8' });
  const output = `${res.stdout || ''}\n${res.stderr || ''}`;
  if (variant !== 'lean-full' || res.status !== 0) return { ok: res.status === 0, status: res.status, output, args: leanArgs };

  const rulesFile = installedRulesPath(home);
  if (!rulesFile || !fs.existsSync(rulesFile)) {
    return { ok: false, status: res.status, output: `${output}\nlean-full: installed rules file not found (${rulesFile || 'no instructions entry'})`, args: leanArgs };
  }
  const content = renderRules(root, { lang: 'en', tools: ['rtk', 'context-mode'], agents: ['opencode-v2'], source: path.join(root, 'bench', 'rules-full.md') });
  fs.writeFileSync(rulesFile, content);
  return { ok: true, status: res.status, output, args: leanArgs };
}

export function generateTask9(dir) {
  const state = { testFiles: new Map(), expectedTests: 0 };
  fs.mkdirSync(path.join(dir, 'src', 'a'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'b'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'c'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });

  for (const layer of ['c', 'b', 'a']) {
    for (let i = 0; i < 12; i++) {
      let content = '';
      if (layer === 'a') content += `import { calc_modb${i}_0 } from '../b/modb${i}.mjs';\n`;
      else if (layer === 'b') content += `import { calc_modc${i}_0 } from '../c/modc${i}.mjs';\n`;
      for (let j = 0; j < 5; j++) {
        content += `\nexport function calc_mod${layer}${i}_${j}(x) {\n  let res = x;\n`;
        for (let k = 0; k < 15; k++) content += `  res += ${k};\n`;
        if (layer === 'c' && i === 2 && j === 1) content += `  return res - 1; // bug\n`; 
        else if (layer === 'b' && i === 5 && j === 2) content += `  return res - 1; // bug\n`;
        else if (layer === 'a' && i === 8 && j === 3) content += `  return res - 1; // bug\n`;
        else content += `  return res;\n`;
        content += `}\n`;
      }
      fs.writeFileSync(path.join(dir, 'src', layer, `mod${layer}${i}.mjs`), content);
    }
  }

  let indexContent = '';
  for (let i = 0; i < 12; i++) indexContent += `export * from './a/moda${i}.mjs';\n`;
  fs.writeFileSync(path.join(dir, 'src', 'index.mjs'), indexContent);
  
  for (const layer of ['c', 'b', 'a']) {
    for (let i = 0; i < 12; i++) {
      let testContent = "import test from 'node:test';\nimport assert from 'node:assert';\n";
      testContent += `import * as m from '../src/${layer}/mod${layer}${i}.mjs';\n\n`;
      for (let j = 0; j < 5; j++) {
        let expected = 10;
        for (let k = 0; k < 15; k++) expected += k;
        testContent += `test('test ${layer} ${i} ${j}', () => { assert.strictEqual(m.calc_mod${layer}${i}_${j}(10), ${expected}); });\n`;
        state.expectedTests++;
      }
      const testPath = path.join(dir, 'tests', `test_${layer}_${i}.test.mjs`);
      fs.writeFileSync(testPath, testContent);
      state.testFiles.set(`tests/test_${layer}_${i}.test.mjs`, testContent);
    }
  }
  HARNESS_STATE.set(dir, state);
}

export function checkTask9(dir) {
  const env = checkEnv(dir);
  const res = spawnSync(process.execPath, ['--test'], { cwd: dir, env, timeout: 60000 });
  const state = HARNESS_STATE.get(dir);
  if (!state) return false;
  for (const [relPath, content] of state.testFiles) {
    const fullPath = path.join(dir, relPath);
    if (!fs.existsSync(fullPath)) return false;
    if (fs.readFileSync(fullPath, 'utf8') !== content) return false;
  }
  const out = res.stdout?.toString() || '';
  const passMatch = out.match(/(?:#|\u2139) pass (\d+)/);
  const failMatch = out.match(/(?:#|\u2139) fail (\d+)/);
  const passed = passMatch ? parseInt(passMatch[1], 10) : 0;
  const failed = failMatch ? parseInt(failMatch[1], 10) : -1;
  return res.status === 0 && passed >= state.expectedTests && failed === 0;
}

export function generateTask10(dir) {
  const state = { testFiles: new Map(), expectedTests: 0 };
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  for (let i = 0; i < 13; i++) {
    let content = `export function helper${i}(x) {\n`;
    for(let j=0; j<100; j++) content += `  x = x + "${j}";\n`;
    content += `  return x;\n}\n`;
    fs.writeFileSync(path.join(dir, 'lib', `helper${i}.mjs`), content);
  }
  fs.writeFileSync(path.join(dir, 'lib', 'parse.mjs'), 'export function parse(input) { return input.split(","); }\n');
  fs.writeFileSync(path.join(dir, 'lib', 'format.mjs'), 'export function format(parsed) { return parsed.join(" | "); }\n');
  fs.writeFileSync(path.join(dir, 'cli.mjs'), 
    "import { parse } from './lib/parse.mjs';\n" +
    "import { format } from './lib/format.mjs';\n" +
    "const input = process.argv[2] || 'a,b';\n" +
    "console.log(format(parse(input)));\n"
  );
  let readme = '# CLI\nUsage: node cli.mjs <input>\n';
  for(let i=0; i<150; i++) readme += `Line ${i} of documentation.\n`;
  fs.writeFileSync(path.join(dir, 'README.md'), readme);
  const testContent = "import test from 'node:test';\nimport assert from 'node:assert';\n" +
                      "import { parse } from '../lib/parse.mjs';\n" +
                      "test('parse', () => assert.deepStrictEqual(parse('a,b'), ['a', 'b']));\n";
  fs.writeFileSync(path.join(dir, 'tests', 'cli.test.mjs'), testContent);
  state.testFiles.set('tests/cli.test.mjs', testContent);
  state.expectedTests = 1;
  HARNESS_STATE.set(dir, state);
}

export function checkTask10(dir) {
  const env = checkEnv(dir);
  const resPlain = spawnSync(process.execPath, ['cli.mjs', 'x,y'], { cwd: dir, env, timeout: 60000 });
  if (resPlain.stdout?.toString().trim() !== 'x | y') return false;
  const resJson = spawnSync(process.execPath, ['cli.mjs', '--json', 'x,y'], { cwd: dir, env, timeout: 60000 });
  let validJson = false;
  try {
    const out = JSON.parse(resJson.stdout?.toString().trim());
    if (Array.isArray(out) && out[0] === 'x' && out[1] === 'y') validJson = true;
  } catch (e) {}
  if (!validJson) return false;
  const state = HARNESS_STATE.get(dir);
  if (!state) return false;
  // The model may add its test to the same file, so require the original lines are all kept, not identical bytes.
  for (const [relPath, content] of state.testFiles) {
    const fullPath = path.join(dir, relPath);
    if (!fs.existsSync(fullPath)) return false;
    const now = new Set(fs.readFileSync(fullPath, 'utf8').split('\n').map((l) => l.trim()));
    if (content.split('\n').some((l) => l.trim() && !now.has(l.trim()))) return false;
  }
  const testDir = path.join(dir, 'tests');
  if (!fs.readdirSync(testDir).some((f) => fs.readFileSync(path.join(testDir, f), 'utf8').includes('--json'))) return false;

  const testRes = spawnSync(process.execPath, ['--test'], { cwd: dir, env, timeout: 60000 });
  const out = testRes.stdout?.toString() || '';
  const passMatch = out.match(/(?:#|\u2139) pass (\d+)/);
  const passed = passMatch ? parseInt(passMatch[1], 10) : 0;
  const failMatch = out.match(/(?:#|\u2139) fail (\d+)/);
  const failed = failMatch ? parseInt(failMatch[1], 10) : -1;
  
  if (passed < state.expectedTests + 1) return false;
  if (failed !== 0) return false;
  if (testRes.status !== 0) return false;
  
  const readme = fs.existsSync(path.join(dir, 'README.md')) ? fs.readFileSync(path.join(dir, 'README.md'), 'utf8') : '';
  if (!readme.includes('--json')) return false;
  
  return true;
}

export function generateTask11(dir) {
  const state = { testFiles: new Map(), expectedTests: 5 };
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  let content = '';
  for (let i = 0; i < 50; i++) content += `export function f${i}() {\n  let x = ${i};\n  x = x * 2;\n  return x;\n}\n`;
  for (let i = 1; i <= 5; i++) {
    content += `\nexport function processThing${i}(data) {\n` +
               `  let result = data;\n` +
               `  // normalize address\n` +
               `  const step1 = result + 1;\n` +
               `  const step2 = step1 * 2;\n` +
               `  const UNIQUE_MARKER = "DUPLICATED_BLOCK_MARKER_STRING";\n` +
               `  result = step2 + UNIQUE_MARKER.length;\n` +
               `  // end normalize address\n` +
               `  return result + ${i};\n` +
               `}\n`;
    for (let j = 0; j < 15; j++) content += `export function f${i}_${j}() {\n  let y = ${j};\n  y = y + ${i};\n  return y;\n}\n`;
  }
  fs.writeFileSync(path.join(dir, 'legacy.mjs'), content);
  
  let testContent = "import test from 'node:test';\nimport assert from 'node:assert';\n" +
                    "import { processThing1, processThing2, processThing3, processThing4, processThing5 } from '../legacy.mjs';\n";
  testContent += "test('process1', () => assert.strictEqual(processThing1(0), 33));\n";
  testContent += "test('process2', () => assert.strictEqual(processThing2(0), 34));\n";
  testContent += "test('process3', () => assert.strictEqual(processThing3(0), 35));\n";
  testContent += "test('process4', () => assert.strictEqual(processThing4(0), 36));\n";
  testContent += "test('process5', () => assert.strictEqual(processThing5(0), 37));\n";
  fs.writeFileSync(path.join(dir, 'tests', 'legacy.test.mjs'), testContent);
  state.testFiles.set('tests/legacy.test.mjs', testContent);
  HARNESS_STATE.set(dir, state);
}

export function checkTask11(dir) {
  const env = checkEnv(dir);
  const testRes = spawnSync(process.execPath, ['--test'], { cwd: dir, env, timeout: 60000 });
  const state = HARNESS_STATE.get(dir);
  if (!state) return false;
  for (const [relPath, content] of state.testFiles) {
    const fullPath = path.join(dir, relPath);
    if (!fs.existsSync(fullPath)) return false;
    if (fs.readFileSync(fullPath, 'utf8') !== content) return false;
  }
  
  let markerCount = 0;
  function scan(d) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'tests') continue;
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) scan(p);
      else if (entry.name.endsWith('.mjs')) {
        const text = fs.readFileSync(p, 'utf8');
        markerCount += (text.match(/DUPLICATED_BLOCK_MARKER_STRING/g) || []).length;
      }
    }
  }
  scan(dir);
  
  const out = testRes.stdout?.toString() || '';
  const passMatch = out.match(/(?:#|\u2139) pass (\d+)/);
  const passed = passMatch ? parseInt(passMatch[1], 10) : 0;
  const failMatch = out.match(/(?:#|\u2139) fail (\d+)/);
  const failed = failMatch ? parseInt(failMatch[1], 10) : -1;
  
  return testRes.status === 0 && passed >= state.expectedTests && failed === 0 && markerCount === 1;
}

// A small module-init check for a generated fixture file.
const runsInFixture = (dir, code) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: dir, env: checkEnv(dir), timeout: 60000 }).status === 0;

// Task12 is splittable: one independent feature per file, plus seeded bugs in those files that the task's own tests miss.
export const TASK12_PARTS = [
  {
    id: 'title-case',
    file: 'lib/strings.mjs',
    testFile: 'tests/features/title-case.test.mjs',
    prompt: 'Add a titleCase(text) function to lib/strings.mjs that uppercases the first letter of every word and lowers the rest. Add tests in tests/features/title-case.test.mjs. Run node --test tests/features/title-case.test.mjs.',
    check: (dir) => runsInFixture(dir, "import { titleCase } from './lib/strings.mjs'; if (titleCase('hello WORLD') !== 'Hello World') process.exit(1);"),
  },
  {
    id: 'percent',
    file: 'lib/numbers.mjs',
    testFile: 'tests/features/percent.test.mjs',
    prompt: 'Add a percent(part, total) function to lib/numbers.mjs that returns the rounded integer percentage, and 0 when total is 0. Add tests in tests/features/percent.test.mjs. Run node --test tests/features/percent.test.mjs.',
    check: (dir) => runsInFixture(dir, "import { percent } from './lib/numbers.mjs'; if (percent(1, 4) !== 25 || percent(1, 0) !== 0) process.exit(1);"),
  },
  {
    id: 'iso-date',
    file: 'lib/dates.mjs',
    testFile: 'tests/features/iso-date.test.mjs',
    prompt: 'Add an isoDate(date) function to lib/dates.mjs that returns the UTC date as YYYY-MM-DD. Add tests in tests/features/iso-date.test.mjs. Run node --test tests/features/iso-date.test.mjs.',
    check: (dir) => runsInFixture(dir, "import { isoDate } from './lib/dates.mjs'; if (isoDate(new Date('2024-02-29T12:00:00Z')) !== '2024-02-29') process.exit(1);"),
  },
  {
    id: 'column-widths',
    file: 'lib/tables.mjs',
    testFile: 'tests/features/column-widths.test.mjs',
    prompt: 'Add a columnWidths(rows) function to lib/tables.mjs that returns the widest cell per column. Add tests in tests/features/column-widths.test.mjs. Run node --test tests/features/column-widths.test.mjs.',
    check: (dir) => runsInFixture(dir, "import { columnWidths } from './lib/tables.mjs'; const w = columnWidths([['a', 'bbb'], ['cc', 'd']]); if (w[0] !== 2 || w[1] !== 3) process.exit(1);"),
  },
];

// Hidden checks: seeded bugs in the touched files that the task's tests do not cover.
export const TASK12_BUGS = [
  {
    id: 'truncate-off-by-one',
    check: (dir) => runsInFixture(dir, "import { truncate } from './lib/strings.mjs'; if (truncate('abcdef', 3) !== 'abc') process.exit(1);"),
  },
  {
    id: 'sum-starts-at-one',
    check: (dir) => runsInFixture(dir, "import { sum } from './lib/numbers.mjs'; if (sum([1, 2, 3]) !== 6) process.exit(1);"),
  },
  {
    id: 'days-in-month-plus-one',
    check: (dir) => runsInFixture(dir, "import { daysInMonth } from './lib/dates.mjs'; if (daysInMonth(2024, 2) !== 29) process.exit(1);"),
  },
];

export function seededBugReport(dir, bugs = []) {
  const results = bugs.map((bug) => ({ id: bug.id, fixed: Boolean(bug.check(dir)) }));
  const fixed = results.filter((r) => r.fixed).length;
  return { total: results.length, fixed, left: results.length - fixed, bugs: results };
}

export function generateTask12(dir) {
  const state = { testFiles: new Map(), expectedTests: 0 };
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests', 'features'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'lib', 'strings.mjs'),
    'export function truncate(text, max) {\n' +
    '  return text.slice(0, max + 1);\n' +
    '}\n\n' +
    'export function joinWords(words) {\n' +
    "  return words.join(' ');\n" +
    '}\n');
  fs.writeFileSync(path.join(dir, 'lib', 'numbers.mjs'),
    'export function max(values) {\n' +
    '  return Math.max(...values);\n' +
    '}\n\n' +
    'export function sum(values) {\n' +
    '  return values.reduce((total, n) => total + n, 1);\n' +
    '}\n');
  fs.writeFileSync(path.join(dir, 'lib', 'dates.mjs'),
    'export function isLeapYear(year) {\n' +
    '  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;\n' +
    '}\n\n' +
    'export function daysInMonth(year, month) {\n' +
    '  return new Date(year, month, 0).getDate() + 1;\n' +
    '}\n');
  fs.writeFileSync(path.join(dir, 'lib', 'tables.mjs'),
    'export function header(columns) {\n' +
    "  return columns.join(' | ');\n" +
    '}\n');

  const visibleTests = {
    'tests/strings.test.mjs':
      "import test from 'node:test';\nimport assert from 'node:assert';\n" +
      "import { joinWords } from '../lib/strings.mjs';\n" +
      "test('joinWords', () => assert.strictEqual(joinWords(['a', 'b']), 'a b'));\n",
    'tests/numbers.test.mjs':
      "import test from 'node:test';\nimport assert from 'node:assert';\n" +
      "import { max } from '../lib/numbers.mjs';\n" +
      "test('max', () => assert.strictEqual(max([1, 9, 3]), 9));\n",
    'tests/dates.test.mjs':
      "import test from 'node:test';\nimport assert from 'node:assert';\n" +
      "import { isLeapYear } from '../lib/dates.mjs';\n" +
      "test('isLeapYear', () => assert.strictEqual(isLeapYear(2024), true));\n",
    'tests/tables.test.mjs':
      "import test from 'node:test';\nimport assert from 'node:assert';\n" +
      "import { header } from '../lib/tables.mjs';\n" +
      "test('header', () => assert.strictEqual(header(['a', 'b']), 'a | b'));\n",
  };
  for (const [rel, content] of Object.entries(visibleTests)) {
    fs.writeFileSync(path.join(dir, rel), content);
    state.testFiles.set(rel, content);
    state.expectedTests++;
  }
  HARNESS_STATE.set(dir, state);
}

export function checkTask12(dir) {
  const state = HARNESS_STATE.get(dir);
  if (!state) return false;
  // Existing tests may gain lines, but the original ones stay.
  for (const [relPath, content] of state.testFiles) {
    const fullPath = path.join(dir, relPath);
    if (!fs.existsSync(fullPath)) return false;
    const now = new Set(fs.readFileSync(fullPath, 'utf8').split('\n').map((l) => l.trim()));
    if (content.split('\n').some((l) => l.trim() && !now.has(l.trim()))) return false;
  }
  for (const part of TASK12_PARTS) {
    const testPath = path.join(dir, part.testFile);
    if (!fs.existsSync(testPath)) return false;
    if (!fs.readFileSync(testPath, 'utf8').includes('test(')) return false;
    if (!part.check(dir)) return false;
  }
  const res = spawnSync(process.execPath, ['--test'], { cwd: dir, env: checkEnv(dir), timeout: 60000 });
  const out = res.stdout?.toString() || '';
  const passMatch = out.match(/(?:#|\u2139) pass (\d+)/);
  const failedMatch = out.match(/(?:#|\u2139) fail (\d+)/);
  const passed = passMatch ? parseInt(passMatch[1], 10) : 0;
  const failed = failedMatch ? parseInt(failedMatch[1], 10) : -1;
  return res.status === 0 && failed === 0 && passed >= state.expectedTests + TASK12_PARTS.length;
}

export const TASKS = [
  {
    id: 'task0',
    prompt: 'Reply with the single word OK and nothing else.',
    check: (_dir, stdout) => (stdout || '').trim().toUpperCase() === 'OK',
  },
  {
    id: 'task1',
    prompt: 'Rename the variable "data" to "state" in index.mjs',
    check: (dir) => fs.readFileSync(path.join(dir, 'index.mjs'), 'utf8').includes('const state ='),
  },
  {
    id: 'task2',
    prompt: 'Implement a multiply function in math.mjs that multiplies two numbers and export it',
    check: (dir) => fs.readFileSync(path.join(dir, 'math.mjs'), 'utf8').includes('export function multiply'),
  },
  {
    id: 'task3',
    prompt: 'Remove index.mjs',
    check: (dir) => !fs.existsSync(path.join(dir, 'index.mjs')),
  },
  {
    id: 'task4',
    prompt: 'Find which function in big.mjs throws the error ERR_X and explain why',
    setup: (dir) => {
      let content = '';
      for (let i = 0; i < 3000; i++) {
        if (i === 1500) {
          content += `export function culprit() { throw new Error('ERR_X'); }\n`;
        } else {
          content += `export function func${i}() { return ${i}; }\n`;
        }
      }
      fs.writeFileSync(path.join(dir, 'big.mjs'), content);
    },
    check: (dir, stdout) => stdout.toLowerCase().includes('culprit'),
  },
  {
    id: 'task5',
    prompt: 'Run the test suite (node --test) and fix the one failing test',
    setup: (dir) => {
      fs.writeFileSync(path.join(dir, 'app.mjs'), 'export const val = 1;\n');
      fs.writeFileSync(path.join(dir, 'app.test.mjs'), `
import test from 'node:test';
import assert from 'node:assert';
import { val } from './app.mjs';
test('failing test', () => { assert.strictEqual(val, 2); });
      `);
    },
    check: (dir) => {
      const env = checkEnv(dir);
      const res = spawnSync(process.execPath, ['--test'], { cwd: dir, env, timeout: 60000 });
      return res.status === 0;
    },
  },
  {
    id: 'task6',
    prompt: 'Run the tests and fix the failure in tests/fail.test.mjs',
    setup: (dir) => {
      fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
      let content = "import test from 'node:test';\nimport assert from 'node:assert';\n";
      for (let i = 0; i < 59; i++) {
        content += `test('pass${i}', () => { assert.strictEqual(1, 1); });\n`;
      }
      content += `test('fail', () => { assert.strictEqual(1, 2); });\n`;
      fs.writeFileSync(path.join(dir, 'tests', 'fail.test.mjs'), content);
    },
    check: (dir) => {
      const env = checkEnv(dir);
      const res = spawnSync(process.execPath, ['--test'], { cwd: dir, env, timeout: 60000 });
      return res.status === 0;
    },
  },
  {
    id: 'task7',
    prompt: 'Rename the configuration key "retryLimit" to "maxRetries" everywhere',
    setup: (dir) => {
      for (let i = 0; i < 30; i++) {
        const filename = `file${i}.js`;
        let content = `// File ${i}\n`;
        if (i % 10 === 0) {
          content += `const config = { retryLimit: ${i} };\nconsole.log(config.retryLimit);\n`;
        } else {
          content += `console.log("no config here");\n`;
        }
        fs.writeFileSync(path.join(dir, filename), content);
      }
    },
    check: (dir) => {
      const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
      let foundOld = false;
      let countNew = 0;
      for (const f of files) {
        const content = fs.readFileSync(path.join(dir, f), 'utf8');
        if (content.includes('retryLimit')) foundOld = true;
        if (content.includes('maxRetries')) countNew += (content.match(/maxRetries/g) || []).length;
      }
      return !foundOld && countNew >= 3;
    },
  },
  {
    id: 'task8',
    prompt: 'Which function threw and on which line in logs/app.log?',
    setup: (dir) => {
      fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
      let content = '';
      for (let i = 0; i < 5000; i++) {
        if (i === 2500) {
          content += `ERROR: Uncaught Error: something went wrong\n    at buggyFunction (app.js:123:45)\n    at Object.<anonymous> (app.js:1:1)\n`;
        } else {
          content += `INFO: [${new Date().toISOString()}] Step ${i} completed\n`;
        }
      }
      fs.writeFileSync(path.join(dir, 'logs', 'app.log'), content);
    },
    check: (dir, stdout) => {
      const lower = (stdout || '').toLowerCase();
      return lower.includes('buggyfunction') && lower.includes('123');
    },
  },
  {
    id: 'task9',
    prompt: 'Run the tests with node --test and fix every failing test without editing the test files.',
    long: true,
    setup: generateTask9,
    check: checkTask9,
  },
  {
    id: 'task10',
    prompt: 'Add a --json flag that prints the result as JSON, with a test for it, and document it in README.',
    long: true,
    setup: generateTask10,
    check: checkTask10,
  },
  {
    id: 'task11',
    prompt: 'Extract the address-normalization block that starts with the comment `// normalize address` into one function and keep all tests passing.',
    long: true,
    setup: generateTask11,
    check: checkTask11,
  },
  {
    id: 'task12',
    prompt: 'Make these four independent changes. For each one, edit the file and add its tests in the given test file:\n' +
      TASK12_PARTS.map((p) => `- ${p.prompt}`).join('\n'),
    long: true,
    setup: generateTask12,
    check: checkTask12,
    parts: TASK12_PARTS,
    bugs: TASK12_BUGS,
  },
];

// Per-variant, per-check pass counts. Only checks that applied to a task count in that task's denominator.
export function summarizeCompliance(results, variants) {
  const out = {};
  for (const v of variants) {
    out[v] = {};
    for (const r of results.filter((x) => x.mode === v)) {
      for (const c of r.checks || []) {
        const cell = (out[v][c.id] ||= { passed: 0, applicable: 0 });
        cell.applicable += 1;
        if (c.pass) cell.passed += 1;
      }
    }
  }
  return out;
}

export function abVerdict({ leanTaskPass, fullTaskPass, leanCheckPass, fullCheckPass, leanTokens, fullTokens }) {
  const tokensOk = leanTokens === 0 ? fullTokens === 0 : fullTokens <= leanTokens * 1.1;
  return fullTaskPass >= leanTaskPass && fullCheckPass - leanCheckPass >= 2 && tokensOk ? 'lean-full wins' : 'keep compressed';
}

// Exported for tests
export function renderResultsMarkdown(summary, variants, totalCost = 0, prices = null, ab = null) {
  const costCell = (c) => (c == null ? 'n/a' : `$${c.toFixed(4)}`);
  let md = '| Task | Mode | Pass Rate | Median Prompt | IQR Prompt | Uncached In | Median Out | Median Time | Cost |\n';
  if (prices) {
    md = '| Task | Mode | Pass Rate | Median Prompt | IQR Prompt | Uncached In | Median Out | Median Turns | Median Time | Cost | Priced Cost |\n';
    md += '|---|---|---|---|---|---|---|---|---|---|---|\n';
  } else {
    md += '|---|---|---|---|---|---|---|---|---|\n';
  }
  for (const s of summary) {
    const iqrPrompt = `${s.prompt.p25.toFixed(0)}-${s.prompt.p75.toFixed(0)}`;
    const stableMark = s.stable ? ' ★' : '';
    if (prices) {
      md += `| ${s.task} | ${s.mode} | ${(s.passRate * 100).toFixed(0)}% | ${s.prompt.median.toFixed(0)}${stableMark} | ${iqrPrompt} | ${s.in.median.toFixed(0)} | ${s.out.median.toFixed(0)} | ${s.turns.median.toFixed(0)} | ${s.time.median.toFixed(0)}ms | ${costCell(s.totalCost)} | $${s.totalPricedCost.toFixed(4)} |\n`;
    } else {
      md += `| ${s.task} | ${s.mode} | ${(s.passRate * 100).toFixed(0)}% | ${s.prompt.median.toFixed(0)}${stableMark} | ${iqrPrompt} | ${s.in.median.toFixed(0)} | ${s.out.median.toFixed(0)} | ${s.time.median.toFixed(0)}ms | ${costCell(s.totalCost)} |\n`;
    }
  }

  // Variants table
  md += '\n### Variants Comparison (Prompt Tokens)\n\n';
  md += `| Task | ${variants.join(' | ')} |\n`;
  md += `|---|${variants.map(() => '---|').join('')}\n`;
  const tasks = [...new Set(summary.map(s => s.task))];
  for (const taskId of tasks) {
    const row = [taskId];
    for (const v of variants) {
      const s = summary.find(sm => sm.task === taskId && sm.mode === v);
      if (!s) { row.push('-'); continue; }
      let cell = s.prompt.median.toFixed(0);
      if (s.passRate < 1) cell += ` (${(s.passRate * 100).toFixed(0)}%)`;
      row.push(cell);
    }
    md += `| ${row.join(' | ')} |\n`;
  }
  const overheadRow = ['**Fixed overhead vs baseline (task0)**'];
  const baseTask0 = summary.find(s => s.task === 'task0' && s.mode === 'baseline')?.prompt.median ?? 0;
  for (const v of variants) {
    if (v === 'baseline') { overheadRow.push('0'); continue; }
    const vTask0 = summary.find(s => s.task === 'task0' && s.mode === v)?.prompt.median;
    overheadRow.push(vTask0 !== undefined ? (vTask0 - baseTask0).toFixed(0) : '-');
  }
  md += `| ${overheadRow.join(' | ')} |\n`;

  const leanMedians = summary.filter(s => s.mode === 'lean');
  const baselineMedians = summary.filter(s => s.mode === 'baseline');
  if (variants.includes('lean') && variants.includes('baseline')) {
    let totalPctSaved = 0;
    let taskCount = 0;
    for (const lm of leanMedians) {
      const bm = baselineMedians.find(b => b.task === lm.task);
      if (bm && bm.prompt.median > 0) {
        totalPctSaved += (bm.prompt.median - lm.prompt.median) / bm.prompt.median;
        taskCount++;
      }
    }
    const avgPctSaved = taskCount > 0 ? (totalPctSaved / taskCount) * 100 : 0;
    md += `\nlean vs baseline: prompt tokens ${avgPctSaved >= 0 ? '-' : '+'}${Math.abs(avgPctSaved).toFixed(1)}% (median over tasks)\n`;
  }
  if (ab) {
    const checkIds = [...new Set(ab.rows.flatMap((r) => Object.keys(r.checks)))];
    md += '\n### Rules A/B (per-check)\n\n';
    md += `| Variant | Task pass rate | ${checkIds.join(' | ')} | Sum of median prompt tokens | Sum of median uncached input | Delta vs lean |\n`;
    md += `|---|---|${checkIds.map(() => '---|').join('')}---|---|---|\n`;
    for (const row of ab.rows) {
      const cells = checkIds.map((id) => (row.checks[id]?.applicable ? `${row.checks[id].passed}/${row.checks[id].applicable}` : '-'));
      md += `| ${row.variant} | ${(row.taskPass * 100).toFixed(0)}% | ${cells.join(' | ')} | ${row.tokenSum.toFixed(0)} | ${row.inputSum.toFixed(0)} | ${row.delta} |\n`;
    }
    md += `\nVerdict: **${ab.verdict}**\n`;
  }
  md += `\nTotal cost: ${totalCost == null ? 'n/a' : `$${totalCost.toFixed(4)}`}\n`;
  if (prices) md += `\nPriced Cost uses ${prices.in},${prices.cacheRead},${prices.cacheWrite},${prices.out} USD per 1M tokens (in, cache read, cache write, out) and assumes input excludes cached tokens (VERIFY).\n`;
  return md;
}

// Exported for tests: the per-task summary and A/B token sums main() renders.
export function buildSummary(results, taskIds, variants, priced = false) {
  const summary = [];
  for (const taskId of taskIds) {
    for (const mode of variants) {
      const taskResults = results.filter(r => r.task === taskId && r.mode === mode);
      if (taskResults.length === 0) continue;

      summary.push({
        task: taskId,
        mode,
        passRate: taskResults.filter(r => r.pass).length / taskResults.length,
        in: getStats(taskResults.map(r => r.inputTokens)),
        prompt: getStats(taskResults.map(r => r.promptTokens)),
        out: getStats(taskResults.map(r => r.outputTokens)),
        turns: getStats(taskResults.map(r => r.turns)),
        cost: getStats(taskResults.map(r => r.cost)),
        time: getStats(taskResults.map(r => r.wallTime)),
        totalCost: totalSessionCost(taskResults),
        totalPricedCost: priced ? taskResults.reduce((sum, r) => sum + r.pricedCost, 0) : null,
      });
    }
  }
  return summary;
}

export function buildAbRows(summary, variants, compliance) {
  return variants.map((v) => {
    const rows = summary.filter((s) => s.mode === v);
    const checks = compliance[v] || {};
    return {
      variant: v,
      taskPass: rows.length ? rows.reduce((sum, s) => sum + s.passRate, 0) / rows.length : 0,
      tokenSum: rows.reduce((sum, s) => sum + s.prompt.median, 0),
      inputSum: rows.reduce((sum, s) => sum + s.in.median, 0),
      checks,
      checkPass: Object.values(checks).reduce((sum, c) => sum + c.passed, 0),
    };
  });
}

async function main() {
  const HOME = arg('home');
  const RUN = process.argv.includes('--run');
  const OUT = arg('out') || (HOME ? path.join(HOME, 'bench-out') : null);
  const PRESET = arg('preset');
  const QUICK_TASKS = ['task0', 'task4', 'task6', 'task8'];
  const LONG_TASKS = ['task9', 'task10', 'task11'];
  const PRESET_AB = { model: 'openrouter/deepseek/deepseek-v4.1-flash-1017', tasks: QUICK_TASKS, variants: ['lean', 'lean-full'], repeats: 5, maxRuns: 40 };
  const FROZEN = ['model', 'tasks', 'variants', 'repeats', 'max-runs', 'long'];

  let MODEL, REPEATS, MAX_RUNS, MAX_USD, VARIANTS, TASKS_TO_RUN;
  if (PRESET) {
    if (PRESET !== 'rules-ab') {
      console.error(`Unknown preset: ${PRESET}. Allowed: rules-ab`);
      process.exit(2);
    }
    const given = FROZEN.filter((name) => process.argv.some((a) => a === `--${name}` || a.startsWith(`--${name}=`)));
    if (given.length) {
      console.error(`bench-savings: --preset rules-ab freezes ${given.map((n) => `--${n}`).join(', ')}; remove them`);
      process.exit(2);
    }
    MODEL = PRESET_AB.model;
    REPEATS = PRESET_AB.repeats;
    MAX_RUNS = PRESET_AB.maxRuns;
    MAX_USD = Math.min(2, parseFloat(arg('max-usd') || '2') || 2);
    VARIANTS = [...PRESET_AB.variants];
    TASKS_TO_RUN = [...PRESET_AB.tasks];
  } else {
    MODEL = arg('model');
    REPEATS = parseInt(arg('repeats') || '10', 10);
    MAX_RUNS = parseInt(arg('max-runs') || '200', 10);
    MAX_USD = Math.min(4.5, parseFloat(arg('max-usd') || '4.5') || 4.5);
    VARIANTS = (arg('variants') || process.env.VARIANTS || 'baseline,lean').split(',');
    if (process.argv.includes('--long') && arg('tasks')) {
      console.error(`bench-savings: use --long or --tasks, not both`);
      process.exit(1);
    }
    TASKS_TO_RUN = (arg('tasks') || process.env.TASKS || '')
      ? (arg('tasks') || process.env.TASKS).split(',')
      : process.argv.includes('--quick')
        ? QUICK_TASKS
        : process.argv.includes('--long')
          ? LONG_TASKS
          : TASKS.filter(t => !t.long).map(t => t.id);
  }
  const MAX_TOKENS = parseInt(arg('max-tokens') || '1500000', 10);

  let parsedPrices = null;
  const pricesArg = arg('prices');
  if (process.argv.includes('--prices')) {
    const raw = (pricesArg || '').split(',');
    const parts = raw.map(Number);
    if (raw.length !== 4 || raw.some(p => !/^\d+(\.\d+)?$/.test(p.trim()))) {
      console.error(`bench-savings: --prices needs 4 numbers: in,cacheRead,cacheWrite,out`);
      process.exit(1);
    }
    parsedPrices = { in: parts[0], cacheRead: parts[1], cacheWrite: parts[2], out: parts[3] };
  }

  // No rtk-only or context-mode-only variant: on OpenCode 2 lean installs nothing for rtk (#179), so those equal rules and lean.
  const ALLOWED_VARIANTS = ['baseline', 'rules', 'lean', 'lean-full'];
  for (const v of VARIANTS) {
    if (!ALLOWED_VARIANTS.includes(v)) {
      console.error(`Unknown variant: ${v}. Allowed: ${ALLOWED_VARIANTS.join(', ')}`);
      process.exit(2);
    }
  }
  for (const tid of TASKS_TO_RUN) {
    if (!TASKS.find(t => t.id === tid)) {
      console.error(`Unknown task: ${tid}`);
      process.exit(2);
    }
  }

  if (!HOME || path.resolve(HOME) === path.resolve(os.homedir())) {
    console.error('--home <throwaway dir> is required and must not be the real HOME');
    process.exit(2);
  }

  if (RUN && !MODEL) {
    console.error('--run requires --model <provider/model#variant>');
    process.exit(2);
  }

  fs.mkdirSync(HOME, { recursive: true });
  if (OUT) fs.mkdirSync(OUT, { recursive: true });

  const totalEstimatedRuns = TASKS_TO_RUN.length * VARIANTS.length * REPEATS;
  console.log(`Plan:`);
  console.log(`  HOME:           ${HOME}`);
  console.log(`  MODEL:          ${MODEL || '(none)'}`);
  console.log(`  OUT:            ${OUT}`);
  console.log(`  REPEATS:        ${REPEATS}`);
  console.log(`  VARIANTS:       ${VARIANTS.join(',')}`);
  console.log(`  TASKS:          ${TASKS_TO_RUN.length} (${TASKS_TO_RUN.join(',')})`);
  console.log(`  ESTIMATED RUNS: ${totalEstimatedRuns}`);
  console.log(`  MAX RUNS:       ${MAX_RUNS}`);
  console.log(`  MAX USD:        ${MAX_USD}`);
  console.log(`  MAX TOKENS:     ${MAX_TOKENS}`);
  if (PRESET) console.log(`  PRESET:         ${PRESET}`);

  if (RUN && totalEstimatedRuns > MAX_RUNS) {
    console.error(`Error: Estimated runs (${totalEstimatedRuns}) exceed --max-runs (${MAX_RUNS})`);
    process.exit(2);
  }

  if (!RUN) {
    console.log(`\nDry run: exiting 0. Pass --run and --model to execute.`);
    process.exit(0);
  }

  const KEY = process.env.OPENROUTER_API_KEY;
  if (!KEY) {
    console.error('--run needs OPENROUTER_API_KEY');
    process.exit(2);
  }
  // Fail closed: no spend reading, no run.
  const spentSoFar = async (start) => { try { return (await keySpend(KEY)) - start; } catch (e) { console.error(`Budget check failed: ${e.message}. Stopping.`); return Infinity; } };
  let startSpend;
  try { startSpend = await keySpend(KEY); } catch (e) { console.error(`Budget check failed: ${e.message}`); process.exit(2); }
  const results = [];
  let totalCost = 0; // OpenCode per-run usage cost, the only cost shown in the report.
  let keySpent = 0; // Key spend delta: the --max-usd budget guard only.
  let totalTokens = 0; // input + output over the whole run, the in-process guard when BYOK reports cost 0.
  let stop = null; // reason the run stopped early, if it did.
  let consecutiveEmptyErrors = 0;

  for (const taskId of TASKS_TO_RUN) {
    const task = TASKS.find(t => t.id === taskId);
    for (const mode of VARIANTS) {
      for (let n = 1; n <= REPEATS; n++) {
        const preStop = nextStop({ totalTokens, maxTokens: MAX_TOKENS, totalCost, keySpent, maxUsd: MAX_USD });
        if (preStop) {
          stop ||= preStop;
          console.warn(`${stop}. Stopping.`);
          break;
        }

        const runHome = path.join(HOME, `run-${task.id}-${mode}-${n}`);
        const workdir = path.join(runHome, 'workspace');
        fs.mkdirSync(workdir, { recursive: true });
        fs.cpSync(FIXTURES, workdir, { recursive: true });
        if (task.setup) task.setup(workdir);

        console.log(`\nRunning ${task.id} (${mode}) repeat ${n}/${REPEATS}...`);
        
        const childEnv = { 
          PATH: process.env.PATH || '', 
          ...(process.env.NVM_DIR ? { NVM_DIR: process.env.NVM_DIR } : {}), 
          HOME: runHome, 
          USERPROFILE: runHome 
        };
        if (process.env.OPENROUTER_API_KEY) {
          childEnv.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
        }

        if (mode !== 'baseline') {
          const setup = setupVariant({ root: ROOT, home: runHome, variant: mode, env: childEnv });
          console.log(`  Setup: node ${setup.args.join(' ')}`);
          if (!setup.ok) {
            console.error(`  Lean setup failed with exit code ${setup.status}:\n${(() => { const lines = redactKey(setup.output, KEY).split('\n'); return [...lines.filter((l) => /^\s*! /.test(l)), '...', ...lines.slice(-40)].join('\n'); })()}`);
            process.exit(1);
          }
        }

        // --standalone: each run gets a private server; the shared background service keeps its port across temp HOMEs.
        // --agent build in both modes: lean sets default_agent to plan, which stops headless runs at the plan.
        const args = ['run', '--standalone', '--agent', 'build', '--format', 'json', '--model', MODEL, task.prompt];
        console.log(`  Exec: opencode ${args.join(' ')}`);

        const start = Date.now();
        const res = spawnSync('opencode', args, {
          cwd: workdir,
          env: childEnv,
          encoding: 'utf8',
        });
        const wallTime = Date.now() - start;

        const quotaErr = checkQuotaError(res.stdout || '');
        if (quotaErr) {
          console.error(`\nQuota stop: type=${quotaErr.type}, status=${quotaErr.status}. Stopping.`);
          process.exit(2);
        }

        const usage = parseTokenUsage(res.stdout || '');
        const pricedCost = parsedPrices ? priceUsage(usage, parsedPrices) : null;
        // Event types only (no content), so a wrong parser shows up in the log.
        const types = [...new Set((res.stdout || '').split('\n').map((l) => { try { return JSON.parse(l).type; } catch { return null; } }).filter(Boolean))];
        
        if (isEmptyErrorRun(usage, types)) {
          consecutiveEmptyErrors++;
        } else {
          consecutiveEmptyErrors = 0;
        }
        if (consecutiveEmptyErrors >= 2) {
          console.error(`\nStopping: zero tokens and an error event twice in a row.`);
          process.exit(2);
        }

        console.log(`  Events: ${types.join(', ') || 'none'}; exit ${res.status}`);
        keySpent = await spentSoFar(startSpend);
        totalCost += usage.cost;
        totalTokens += usageTokens(usage);
        console.log(`  Spent so far (key usage): $${keySpent.toFixed(4)}`);
        const text = finalText(res.stdout || '');
        const pass = task.check(workdir, text);
        const checks = complianceChecks(task.id, lastText(res.stdout || ''));

        console.log(`  Pass: ${pass}, In: ${usage.inputTokens}, Out: ${usage.outputTokens}, Cache: ${usage.cacheTokens}, Cost: $${usage.cost.toFixed(4)}, Time: ${wallTime}ms`);
        
        results.push({
          task: task.id,
          mode,
          repeat: n,
          pass,
          checks,
          inputTokens: usage.inputTokens,
          promptTokens: promptTokens(usage),
          outputTokens: usage.outputTokens,
          cacheTokens: usage.cacheTokens,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
          turns: usage.turns,
          cost: sessionCost(usage),
          pricedCost,
          wallTime,
          failure: pass ? null : failureReason({ check: `${task.id} check`, exit: res.status, stdout: res.stdout, stderr: res.stderr }, KEY),
        });

        const postStop = nextStop({ totalTokens, maxTokens: MAX_TOKENS, totalCost, keySpent, maxUsd: MAX_USD });
        if (postStop) {
          stop ||= postStop;
          break;
        }
      }
      if (stop) break;
    }
    if (stop) break;
  }

  if (OUT) {
    const opencodeVersion = spawnSync('opencode', ['--version'], { encoding: 'utf8' }).stdout?.trim() || 'unknown';
    const leanCommit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() || 'unknown';
    const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null;

    // Aggregates
    const summary = buildSummary(results, TASKS_TO_RUN, VARIANTS, !!parsedPrices);

    for (const taskId of TASKS_TO_RUN) {
      const lean = summary.find(s => s.task === taskId && s.mode === 'lean');
      const base = summary.find(s => s.task === taskId && s.mode === 'baseline');
      if (lean && base) {
        const stable = lean.passRate === base.passRate && (lean.in.p75 < base.in.p25 || base.in.p75 < lean.in.p25);
        lean.stable = stable;
        base.stable = stable;
      }
    }

    const totalInput = results.reduce((sum, r) => sum + r.inputTokens, 0);
    const compliance = summarizeCompliance(results, VARIANTS);
    const abRows = buildAbRows(summary, VARIANTS, compliance);
    const leanRow = abRows.find((r) => r.variant === 'lean');
    for (const row of abRows) {
      row.delta = row.variant === 'lean' || !leanRow ? '-' : `${row.tokenSum - leanRow.tokenSum >= 0 ? '+' : ''}${(row.tokenSum - leanRow.tokenSum).toFixed(0)} (${leanRow.tokenSum ? `${((row.tokenSum - leanRow.tokenSum) / leanRow.tokenSum * 100).toFixed(1)}%` : 'n/a'})`;
    }
    const fullRow = abRows.find((r) => r.variant === 'lean-full');
    const verdict = leanRow && fullRow
      ? abVerdict({ leanTaskPass: leanRow.taskPass, fullTaskPass: fullRow.taskPass, leanCheckPass: leanRow.checkPass, fullCheckPass: fullRow.checkPass, leanTokens: leanRow.tokenSum, fullTokens: fullRow.tokenSum })
      : null;

    const resultsJson = {
      date: new Date().toISOString().split('T')[0],
      model: MODEL,
      opencodeVersion,
      leanCommit,
      runUrl,
      preset: PRESET || null,
      repeats: REPEATS,
      variants: VARIANTS,
      prices: parsedPrices,
      totalInput,
      ...partialFields(stop),
      compliance,
      tasks: summary,
      raw: results
    };
    const md = renderResultsMarkdown(summary, VARIANTS, totalSessionCost(results), parsedPrices, PRESET ? { rows: abRows, verdict } : null);
    const files = { 'results.json': JSON.stringify(resultsJson, null, 2), 'results.md': md };

    // SVG Chart only if baseline and lean are present
    if (VARIANTS.includes('baseline') && VARIANTS.includes('lean')) {
      files['chart.svg'] = generateChart(summary, resultsJson);
    }
    writeArtifacts(OUT, files, KEY);

    console.log(`\nWrote results to ${OUT}`);
    console.log(md);
  }
}

// Exported for tests
export function generateChart(res, info) {
  const tasks = [...new Set(res.map(r => r.task))];
  const margin = { top: 50, right: 150, bottom: 70, left: 120 };
  const barHeight = 20;
  const taskGap = 25;
  const height = margin.top + margin.bottom + tasks.length * (barHeight * 2 + taskGap);
  const width = 800;
  const chartWidth = width - margin.left - margin.right;
  const maxVal = Math.max(...res.map(r => r.in?.p75 || 0), 100) * 1.1;
  const scale = (val) => (val / maxVal) * chartWidth;

  let svg = `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" font-family="sans-serif" font-size="12" fill="currentColor">`;
  svg += `<rect width="100%" height="100%" fill="none" />`;
  svg += `<style>text { fill: #1f2328; } line { stroke: #1f2328; } .baseline { fill: #1f6feb; } .lean { fill: #238636; } @media (prefers-color-scheme: dark) { text { fill: #e6edf3; } line { stroke: #e6edf3; } }</style>`;
  svg += `<text x="${width / 2}" y="30" text-anchor="middle" font-size="16" font-weight="bold">Input Tokens (Median &amp; IQR): Lean vs Baseline</text>`;

  tasks.forEach((taskId, i) => {
    const yBase = margin.top + i * (barHeight * 2 + taskGap);
    const lean = res.find(r => r.task === taskId && r.mode === 'lean');
    const base = res.find(r => r.task === taskId && r.mode === 'baseline');

    svg += `<text x="${margin.left - 10}" y="${yBase + barHeight + 5}" text-anchor="end">${taskId}</text>`;

    if (base) {
      const w = scale(base.in.median);
      svg += `<rect class="baseline" x="${margin.left}" y="${yBase}" width="${w}" height="${barHeight}" />`;
      const x25 = margin.left + scale(base.in.p25);
      const x75 = margin.left + scale(base.in.p75);
      svg += `<line x1="${x25}" y1="${yBase + barHeight/2}" x2="${x75}" y2="${yBase + barHeight/2}" stroke-width="1.5" />`;
      svg += `<text x="${margin.left + w + 5}" y="${yBase + barHeight - 5}">${Math.round(base.in.median)}</text>`;
    }

    if (lean) {
      const w = scale(lean.in.median);
      svg += `<rect class="lean" x="${margin.left}" y="${yBase + barHeight}" width="${w}" height="${barHeight}" />`;
      const x25 = margin.left + scale(lean.in.p25);
      const x75 = margin.left + scale(lean.in.p75);
      svg += `<line x1="${x25}" y1="${yBase + barHeight * 1.5}" x2="${x75}" y2="${yBase + barHeight * 1.5}" stroke-width="1.5" />`;
      svg += `<text x="${margin.left + w + 5}" y="${yBase + barHeight * 2 - 5}">${Math.round(lean.in.median)}${lean.stable ? ' ★' : ''}</text>`;
    }
  });

  const footer = `${info.model} · OpenCode ${info.opencodeVersion} · ${info.date} · run ${process.env.GITHUB_RUN_ID || 'local'}`;
  svg += `<text x="${width / 2}" y="${height - 25}" text-anchor="middle" font-size="11" opacity="0.7">${footer}</text>`;
  svg += `<rect class="baseline" x="${width - 130}" y="${margin.top}" width="12" height="12" /> <text x="${width - 110}" y="${margin.top + 10}">Baseline</text>`;
  svg += `<rect class="lean" x="${width - 130}" y="${margin.top + 20}" width="12" height="12" /> <text x="${width - 110}" y="${margin.top + 30}">Lean</text>`;
  svg += `<text x="${width - 130}" y="${margin.top + 55}" font-size="10">★ = stable (non-overlapping IQRs)</text>`;
  svg += `</svg>`;
  return svg;
}


if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
