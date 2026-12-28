// #730 fix round 1, blocker 4 (follow-on): once --update records a declared server on a file whose action was unchanged,
// the doctor reads every recorded file. A state.json that also holds a folder (an Orca skill copy, #728) stopped it with
// EISDIR before the team server's row. Temp home, no engine run.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';

const home = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lean-730-doctor-')));

test('#730 doctor: a recorded folder is a note, not a crash, and the team server still gets its row', (t) => {
  const h = home();
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  const skill = path.join(h, '.agents', 'skills', 'orca-cli');
  fs.mkdirSync(skill, { recursive: true });
  const settings = path.join(h, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, '{}\n');
  const claudeJson = path.join(h, '.claude.json');
  fs.writeFileSync(claudeJson, JSON.stringify({ mcpServers: { team: { command: 'team-mcp' } } }));
  const state = {
    options: { agents: ['claude'], tools: [] },
    commands: [],
    pins: {},
    files: [
      // A plan before 2.3.x wrote a folder as a plain `file` row.
      { path: skill, kind: 'file', created: true, hash: 'x' },
      { path: settings, kind: 'json', created: true, hash: 'x', applied: [], customMcp: [{ name: 'team', command: 'team-mcp', args: [], env: {} }] },
    ],
  };
  const rows = [];
  const write = process.stdout.write;
  let out = '';
  process.stdout.write = (chunk) => { out += chunk; return true; };
  try {
    assert.doesNotThrow(() => doctor({ home: h, state, exec: false, json: true, run: () => ({ ok: false, out: '' }) }));
  } finally {
    process.stdout.write = write;
  }
  rows.push(...JSON.parse(out).rows.map((r) => ({ name: r.item, status: r.status, detail: r.detail })));
  assert.ok(rows.some((r) => r.name === 'claude mcp team' && r.status === 'ok'), `the team server row: ${JSON.stringify(rows)}`);
  assert.ok(rows.some((r) => /orca-cli$/.test(r.name) && r.status === 'note'), 'the folder is a note');
});
