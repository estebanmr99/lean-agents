# Savings Benchmark

The savings benchmark measures input/output tokens and wall-clock speed for **OpenCode 2** running the same model in a bare environment (`baseline`) vs with `lean-agents` installed (`lean`: rules + RTK + Context Mode).

## Published numbers

Pending first live run with an OpenRouter key (we only publish measured numbers produced from real runs).

## Recommended 4-task suite (`--quick`)

| Task | What it tests | Why `lean` helps |
| --- | --- | --- |
| `task0` | Single-word reply (`OK`) | Measures fixed system/rules/tool overhead |
| `task4` | Find which function throws `ERR_X` in a 3,000-line file | Rules + Context Mode avoid dumping the whole file into context |
| `task6` | Run 60 tests and fix the 1 failure | RTK compresses passing test noise before it reaches the model |
| `task8` | Identify crashing function and line in a 5,000-line log | Context Mode indexes/searches logs outside the context window |

Additional tasks (`task1`–`task3`, `task5`, `task7`, `--long` for `task9`–`task11`) remain available in `tests/bench-savings.mjs`.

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
