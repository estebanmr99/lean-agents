// Runs the test suite with TMPDIR/TEMP/TMP inside a throwaway run root that is removed afterwards.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(repoRoot, 'tests');

export function run(files, args = process.argv.slice(2)) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-test-run-'));
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };
  delete env.NODE_TEST_CONTEXT; // a nested test runner must start as its own root
  try {
    const result = spawnSync(process.execPath, ['--test', ...args, ...files], {
      stdio: 'inherit',
      env,
    });
    return { status: result.status ?? 1, root };
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

function defaultFiles() {
  return fs.readdirSync(testsDir)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => path.join(testsDir, name));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(defaultFiles()).status;
}