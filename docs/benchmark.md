# Savings Benchmark

The savings benchmark measures input/output tokens and wall-clock speed for **OpenCode 2** running the same model in a bare environment (`baseline`) vs with `lean-agents` installed (`lean`: rules + RTK + Context Mode).

## Published numbers

Measured on **2026-11-28** in GitHub Actions (`macos-latest`, [run #46174104167](https://github.com/estebanmr99/lean-agents/actions/runs/46174104167)) on commit `7824080`, using **OpenCode v2.2.7**, model `openrouter/deepseek/deepseek-v4.1-flash-1017`, 3 repeats per task/variant. Raw data: [results.json](benchmarks/2026-11-28-v2/results.json) · [results.md](benchmarks/2026-11-28-v2/results.md).

![Savings benchmark chart](benchmarks/2026-11-28-v2/chart.svg)

| Task | What it tests | Pass rate | Baseline (median in) | Lean (median in) | Delta |
| --- | --- | --- | ---: | ---: | ---: |
| `task0` ★ | Single-word reply (`OK`) | 100% / 100% | 5,911 | 7,267 | +1,356 (+22.9%) |
| `task4` ★ | Find function throwing `ERR_X` in a 3,000-line file | 100% / 100% | 7,354 | 8,517 | +1,163 (+15.8%) |
| `task6` ★ | Run 60 tests and fix 1 failure | 100% / 100% | 8,796 | 10,254 | +1,458 (+16.6%) |
| `task8` ★ | Find crashing function and line in a 5,000-line log | 100% / 100% | 32,436 | 9,221 | **-23,215 (-71.6%)** |
| **Sum across 4 tasks** | | **100%** | **54,497** | **35,259** | **-19,238 (-35.3%)** |

**Honest takeaway:**
- **Fixed overhead:** `lean-agents` rules + Context Mode tool schemas add **1,356 input tokens** per session (`task0`).
- **Tiny tasks (`task4`, `task6`):** On short tasks whose raw output is already small, that fixed schema overhead outweighs compression (+16% input tokens, though `task4` finished in fewer turns: 3 vs 4).
- **Large-output tasks (`task8`):** When output is large (a 5,000-line log), Context Mode keeps it out of the context window, cutting input tokens by **71.6%** (saving 23,215 tokens on one task — paying back the fixed overhead 17× over) and cutting total input tokens across the 4-task suite by **35.3%**.
- **Recounted with prompt tokens (#675):** the numbers above use uncached input. Counting prompt tokens (input + cache read + cache write) from the same `results.json`: suite **-34.0%** (189,390 → 125,057), `task8` -69.3%, `task6` +15.1%, `task0` +1,356 (+22.9%), and `task4` flips to **-13.0%**. The headline holds.

## Token metric

Prompt tokens = `inputTokens + cacheRead + cacheWrite` (uncached input plus cache read and cache write). It measures prompt footprint, not cost: cached tokens are cheaper but still occupy the prompt. Results generated before 2026-11-29 compared uncached `inputTokens` only.

## Recommended 4-task suite (`--quick`)

| Task | What it tests | Why `lean` helps |
| --- | --- | --- |
| `task0` | Single-word reply (`OK`) | Measures fixed system/rules/tool overhead |
| `task4` | Find which function throws `ERR_X` in a 3,000-line file | Rules + Context Mode avoid dumping the whole file into context |
| `task6` | Run 60 tests and fix the 1 failure | RTK compresses passing test noise before it reaches the model |
| `task8` | Identify crashing function and line in a 5,000-line log | Context Mode indexes/searches logs outside the context window |

Additional tasks (`task1`–`task3`, `task5`, `task7`, `--long` for `task9`–`task11`) remain available in `tests/bench-savings.mjs`.

## Rules A/B (`--preset rules-ab`)

Compares the compressed installed rules (`lean`) against a plain-English rendering of the same rules (`lean-full`) on the same tools and tasks.

```bash
# Preview the frozen plan (40 runs), no API key needed
node tests/bench-savings.mjs --home "$(mktemp -d)" --preset rules-ab

# Real run; the preset model is openrouter/deepseek/deepseek-v4.1-flash-1017
OPENROUTER_API_KEY=<your-key> node tests/bench-savings.mjs \
  --home "$(mktemp -d)" --run --preset rules-ab --out "$(mktemp -d)"
```

Caps are built in: 40 runs, USD 2 (a lower `--max-usd` still applies), and 1,500,000 input+output tokens (`--max-tokens`). A stop writes `partial: true` with `partialReason` in `results.json`; a completed run writes `partial: false`. The run reports per-check pass rates (`no-filler`, `answer-first`, `report-change`) per variant, the summed per-task median input tokens, and a verdict computed by code: `lean-full wins` only when it matches or beats `lean`'s task pass rate, wins at least 2 more checks in total, and uses no more than 10% extra input tokens; otherwise `keep compressed`.

### Result (2026-11-29): keep the compressed rules

Measured in GitHub Actions ([run #46220576246](https://github.com/estebanmr99/lean-agents/actions/runs/46220576246)) on commit `4861965`, OpenCode v2.2.7, `openrouter/deepseek/deepseek-v4.1-flash-1017`, 5 repeats x 4 tasks x 2 variants (40 runs, complete, about 194k tokens). Raw data: [results.json](benchmarks/2026-11-29-rules-ab/results.json) · [results.md](benchmarks/2026-11-29-rules-ab/results.md).

| Variant | Task pass rate | no-filler | answer-first | report-change | Prompt tokens (sum of per-task medians, input + cache read) |
| --- | --- | --- | --- | --- | ---: |
| `lean` (compressed, installed) | 100% | 20/20 | 10/10 | 5/5 | 123,859 |
| `lean-full` (plain English) | 100% | 20/20 | 10/10 | 5/5 | 128,395 (+3.7%) |

- **Compliance:** identical. The plain-English rules did not make the model follow the rules better on any check.
- **Cost:** the plain-English rules add about 200 prompt tokens per session (single-turn `task0`: 7,467 vs 7,267 in every fully counted run) and 3.7% across the suite (8.6% in an earlier run of the same preset).
- **Decision:** `core/AGENTS.md` stays compressed (#659).
- **Why prompt tokens:** the provider caches prompts, so `inputTokens` alone counts only the uncached part and swings with cache hits (for example 43 vs 6,478 on `task0`). The `results.md` tables now report prompt tokens, which read +3.7% for `lean-full` in this run; uncached `inputTokens` (kept as a secondary column) reads +73%, so it is not a fair comparison.
- **First run discarded:** an earlier run ([#46218348389](https://github.com/estebanmr99/lean-agents/actions/runs/46218348389)) graded the checks on the agent's narration between tool calls instead of its answer, so its compliance numbers were wrong (fixed in #673).

### Reproduced (2026-11-29, run #46301489958)

Measured in GitHub Actions ([run #46301489958](https://github.com/estebanmr99/lean-agents/actions/runs/46301489958)) on commit `c222e16`, OpenCode v2.2.7, `openrouter/deepseek/deepseek-v4.1-flash-1017`, 5 repeats x 4 tasks x 2 variants (40 runs, complete, 427,539 total input tokens). Raw data: [results.json](benchmarks/2026-11-29-rules-ab-r2/results.json) · [results.md](benchmarks/2026-11-29-rules-ab-r2/results.md).

| Variant | Task pass rate | no-filler | answer-first | report-change | Prompt tokens (sum of per-task medians, input + cache read) |
| --- | --- | --- | --- | --- | ---: |
| `lean` (compressed, installed) | 100% | 20/20 | 10/10 | 5/5 | 139,595 |
| `lean-full` (plain English) | 100% | 20/20 | 10/10 | 5/5 | 141,095 (+1.1%) |

- **Verdict:** code-computed `keep compressed` — matches run #46220576246.
- **Reproducibility:** the `lean-full` prompt-token delta read +3.7% in run #46220576246 and +1.1% here (spread 2.6 points); the keep-compressed verdict reproduced.

## What "stable" means

A task is marked **stable** (★) when:
1. Both `baseline` and `lean` achieve the same pass rate across repeats.
2. Their input-token interquartile ranges (p25–p75) do not overlap.

## How to run locally (throwaway HOME)

> **Warning:** `--run` makes real LLM API calls against OpenRouter and spends budget (capped by `--max-usd`).

Preview the plan without spending credits:

```bash
node tests/bench-savings.mjs --home "$(mktemp -d)" --quick --repeats 3
```

Run the real 4-task benchmark with OpenRouter + DeepSeek:

```bash
OPENROUTER_API_KEY=<your-key> node tests/bench-savings.mjs \
  --home "$(mktemp -d)" \
  --run \
  --quick \
  --repeats 3 \
  --max-usd 1.0 \
  --model openrouter/deepseek/deepseek-v4.1-flash-1017 \
  --out "$(mktemp -d)"
```

## Artifacts

The `--out` directory receives:
- `results.json` — machine-readable dataset (model, OpenCode version, git commit, per-run tokens/cost/pass).
- `results.md` — summary table and `lean` vs `baseline` percentage delta.
- `chart.svg` — bar chart comparing median input tokens and IQR.

All output files are redacted before writing (`OPENROUTER_API_KEY` and its base64/hex encodings are stripped).
