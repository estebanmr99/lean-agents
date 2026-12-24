// The --doctor rows for GSD leftovers are visible machine output, so they use the name the tool goes by today:
// `open-gsd-core`, from the npm package `@opengsd/gsd-core` (#828).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, tempRoot } from './helpers/hermetic.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `lean-${p}-`));

test('#828: --doctor names a leftover GSD Core skill open-gsd-core, never GSD', () => {
  const home = tmp('gsd-naming-home');
  try {
    fs.mkdirSync(path.join(home, '.claude', 'skills', 'gsd-ship'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'skills', 'gsd-ship', 'SKILL.md'), 'x\n');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lean.mjs'), '--home', home, '--doctor', '--no-mcp'], { encoding: 'utf8', env: hermeticEnv(tempRoot()) });
    const rows = r.stdout;
    assert.match(rows, /leftover open-gsd-core/, rows);
    assert.doesNotMatch(rows, /\bGSD\b/, rows);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
