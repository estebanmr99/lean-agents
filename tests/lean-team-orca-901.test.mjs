// #901: lean-team's Orca path resolves the executable the way the orca-cli skill does before any command, because bare
// `orca` on Linux outside an Orca terminal is the GNOME Orca screen reader.
import './helpers/temp-cleanup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const text = fs.readFileSync(path.join(ROOT, 'skills', 'lean-team', 'SKILL.md'), 'utf8');

test('the Orca path names the resolution order before its first command (#901)', () => {
  const orca = text.split('\n').find((l) => l.includes('**Orca (only when'));
  assert.ok(orca, 'the Orca bullet');
  for (const word of ['ORCA_CLI_COMMAND', 'orca-dev', 'orca-ide', 'screen reader']) assert.ok(orca.includes(word), word);
  const resolve = orca.indexOf('resolve the executable');
  const firstCmd = orca.search(/`<?orca>? (skills|agent|orchestration)/);
  assert.ok(resolve >= 0 && resolve < firstCmd, 'resolution comes before the first command');
});

test('no lean-team command runs bare `orca` (#901)', () => {
  assert.doesNotMatch(text, /`orca (skills|agent|orchestration)\b/);
  assert.match(text, /`<orca> skills get orchestration`/);
  assert.match(text, /`<orca> agent installed`/);
  assert.match(text, /`<orca> orchestration worker-start`/);
});
