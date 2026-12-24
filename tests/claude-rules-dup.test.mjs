// --doctor reports a rules import in CLAUDE.md that sits outside the lean-agents block, and never edits the file (#722). Temp HOME only.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { setBlock } from '../scripts/lib/fsops.mjs';

function rowsFor(build, platform = process.platform) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rules-dup-'));
  try {
    const abs = path.join(home, '.config', 'lean-agents', 'AGENTS.md');
    const file = path.join(home, '.claude', 'CLAUDE.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const text = build({ abs, block: setBlock('', `@${abs.split(path.sep).join('/')}`) });
    fs.writeFileSync(file, text);
    const state = { version: '2.2.1', pins: {}, options: { agents: ['claude'], tools: [], network: { outbound: 'off' } }, files: [], commands: [] };
    const rows = [];
    doctor({ home, state, exec: false, platform, collect: rows });
    assert.equal(fs.readFileSync(file, 'utf8'), text, 'CLAUDE.md is never edited');
    return rows.filter((r) => r.item === 'claude rules import');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

const TILDE = '@~/.config/lean-agents/AGENTS.md';

test('an import above the block is a note naming its line', () => {
  const [row, ...rest] = rowsFor(({ block }) => `# Mine\n${TILDE}\n\n${block}`);
  assert.equal(rest.length, 0);
  assert.equal(row.status, 'note');
  assert.equal(row.detail, 'rules imported twice (line 2 outside the lean-agents block); delete that line');
});

test('only the import inside the block: no row', () => {
  assert.deepEqual(rowsFor(({ block }) => `# Mine\n@other/AGENTS.md\n\n${block}`), []);
});

test('absolute path, CRLF, and an import below the block', () => {
  const [row] = rowsFor(({ abs, block }) => `${block}\n@${abs}\n`.replace(/\n/g, '\r\n'));
  assert.match(row.detail, /line 5 /);
});

test('Windows: backslashes and another case match', () => {
  const [row] = rowsFor(({ block }) => `@~\\.Config\\lean-agents\\agents.md\r\n${block}`, 'win32');
  assert.match(row.detail, /line 1 /);
});
