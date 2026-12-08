# Tests

Engine tests run with `npm test`, which runs `scripts/run-tests.mjs`: `node --test` over every `tests/*.test.mjs` with `TMPDIR`/`TEMP`/`TMP` inside a throwaway run folder that is removed afterwards. They use a temp HOME and run no external commands.

Scripts named `tests/real-*.sh` and `tests/real-*.ps1` run real tools in a throwaway HOME. Most are safe locally when the tool is on PATH. Only the ones a workflow calls run in CI; the others are manual checks (`tests/real-bootstrap.*` and `tests/real-interactive.py` run in no workflow). The full list with prerequisites is in the Commands table of [AGENTS.md](../AGENTS.md).
