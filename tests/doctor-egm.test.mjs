// #731: --doctor checks EGM plugin presence on Claude Code and Antigravity when egm is in active tools.
import './helpers/temp-cleanup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctor } from '../scripts/lib/doctor.mjs';
import { preset } from '../scripts/lib/network.mjs';
import { marketplaceSource } from '../scripts/lib/pins.mjs';

const j = path.join;

function runDoctor(home, { agents, tools }) {
  const state = {
    version: '2.2.1',
    commands: [],
    files: [],
    options: { agents, tools, privacy: 'standard', network: preset('off') },
  };
  let out = '';
  const write = process.stdout.write;
  process.stdout.write = (s) => { out += s; return true; };
  try {
    doctor({ home, state, exec: false, json: true });
  } finally {
    process.stdout.write = write;
  }
  return JSON.parse(out);
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

test('egm active on claude and antigravity: present plugins report ok', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-egm-ok-'));
  try {
    writeJson(j(home, '.claude', 'plugins', 'installed_plugins.json'), {
      version: 2,
      plugins: { 'egm@egm': [{ scope: 'user', installPath: j(home, '.claude', 'plugins', 'cache', 'egm') }] },
    });
    writeJson(j(home, '.gemini', 'config', 'plugins', 'egm', 'plugin.json'), {
      name: 'egm',
      version: '0.1.1',
    });

    const report = runDoctor(home, { agents: ['claude', 'antigravity'], tools: ['egm'] });
    const claudeRow = report.rows.find((r) => r.item === 'claude plugin egm');
    const agyRow = report.rows.find((r) => r.item === 'agy plugin egm');
    assert.ok(claudeRow, 'expected claude plugin egm row');
    assert.ok(agyRow, 'expected agy plugin egm row');
    assert.equal(claudeRow.status, 'ok');
    assert.equal(agyRow.status, 'ok');
    assert.equal(report.ok, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('egm active on claude and antigravity: missing claude reports missing, missing antigravity reports note', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-egm-miss-'));
  try {
    const report = runDoctor(home, { agents: ['claude', 'antigravity'], tools: ['egm'] });
    const claudeRow = report.rows.find((r) => r.item === 'claude plugin egm');
    const agyRow = report.rows.find((r) => r.item === 'agy plugin egm');
    assert.ok(claudeRow, 'expected claude plugin egm row');
    assert.ok(agyRow, 'expected agy plugin egm row');
    assert.equal(claudeRow.status, 'missing');
    assert.ok(claudeRow.detail.includes(`claude plugin marketplace add ${marketplaceSource('egm')}`), claudeRow.detail);
    assert.ok(claudeRow.detail.includes('claude plugin install egm@egm'), claudeRow.detail);
    assert.equal(agyRow.status, 'note');
    assert.ok(agyRow.detail.includes('agy plugin install https://github.com/google/elephant-goldfish-model'), agyRow.detail);
    assert.equal(report.ok, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('egm active on antigravity only: absent plugin is a note and does not fail doctor', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-egm-agy-note-'));
  try {
    const report = runDoctor(home, { agents: ['antigravity'], tools: ['egm'] });
    const agyRow = report.rows.find((r) => r.item === 'agy plugin egm');
    assert.ok(agyRow, 'expected agy plugin egm row');
    assert.equal(agyRow.status, 'note');
    assert.equal(report.ok, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('egm active on antigravity: elephant-goldfish-model folder name also reports ok', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-egm-alt-'));
  try {
    writeJson(j(home, '.gemini', 'config', 'plugins', 'elephant-goldfish-model', 'plugin.json'), { name: 'egm' });
    const report = runDoctor(home, { agents: ['antigravity'], tools: ['egm'] });
    const agyRow = report.rows.find((r) => r.item === 'agy plugin egm');
    assert.ok(agyRow);
    assert.equal(agyRow.status, 'ok');
    assert.equal(report.rows.find((r) => r.item === 'claude plugin egm'), undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('egm not in active tools emits no egm rows', () => {
  const home = fs.mkdtempSync(j(os.tmpdir(), 'doctor-egm-off-'));
  try {
    const report = runDoctor(home, { agents: ['claude', 'antigravity'], tools: ['rtk'] });
    const egmRows = report.rows.filter((r) => r.item.includes('egm'));
    assert.deepEqual(egmRows, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
