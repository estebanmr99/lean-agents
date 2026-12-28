// --doctor: Cursor reads ~/.claude/skills and ~/.codex/skills too, so their copies are reported (#508).
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { duplicateSkills, skillDirs } from '../scripts/lib/inventory.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-cursor-skilldirs-'));

function runDoctor(home) {
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try { doctor({ home, state: null, exec: false, json: true, env: {}, platform: 'darwin', fsx: fs }); } finally { process.stdout.write = write; }
  return JSON.parse(out);
}

test('cursor skill dirs: copies under ~/.claude/skills and ~/.codex/skills are duplicates', () => {
  const h = tmp();
  const put = (dir, name, text) => {
    const d = path.join(h, dir, 'skills', name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), text);
  };
  put('.cursor', 'demo', 'same content');
  put('.claude', 'demo', 'same content');
  put('.cursor', 'demo2', 'same content');
  put('.codex', 'demo2', 'same content');

  const d = duplicateSkills(skillDirs('cursor', h));
  const byName = Object.fromEntries(d.map((x) => [x.name, x]));
  assert.ok(byName.demo, 'demo is a duplicate');
  assert.deepEqual(byName.demo.dirs.slice().sort(), [
    path.join(h, '.claude', 'skills'),
    path.join(h, '.cursor', 'skills'),
  ].sort());
  assert.ok(byName.demo2, 'demo2 is a duplicate');
  assert.deepEqual(byName.demo2.dirs.slice().sort(), [
    path.join(h, '.codex', 'skills'),
    path.join(h, '.cursor', 'skills'),
  ].sort());

  const r = runDoctor(h);
  const rows = Object.fromEntries(r.rows.filter((x) => x.item.startsWith('duplicate skill ')).map((x) => [x.item.slice(16), x]));
  for (const name of ['demo', 'demo2']) {
    assert.ok(rows[name], `${name} has a duplicate row`);
    assert.match(rows[name].detail, /read by .*\bcursor\b/);
    const skill = r.skills.find((x) => x.name === name);
    assert.ok(skill, `${name} is in the skills list`);
    assert.ok(skill.agents.includes('cursor'), `${name} lists cursor in its agents`);
  }
});