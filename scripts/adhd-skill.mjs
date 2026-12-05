#!/usr/bin/env node
// Usage: adhd-skill.mjs on|off <home>. See scripts/lib/adhd.mjs for why this exists.
import fs from 'node:fs';
import path from 'node:path';
import { apply, dropBackups, plan, privateDir, sha, tilde, undo, unsafe, writePrivate } from './lib/fsops.mjs';
import { adhdSkillFiles, setInvocable } from './lib/adhd.mjs';
import { configHome } from './lib/system.mjs';

const [mode, home] = process.argv.slice(2);
if (!['on', 'off'].includes(mode) || !home) {
  console.error('usage: adhd-skill.mjs on|off <home>');
  process.exit(2);
}

const stateDir = path.join(configHome(home), 'lean-agents');
const journal = path.join(stateDir, 'adhd-skill-files.json');
const roots = [home, configHome(home)];
const skillAction = (file, invocable) => {
  const blocked = unsafe(file, roots);
  if (blocked) {
    console.warn('skipping i-have-adhd skill copy with an unsafe path');
    return null;
  }
  const content = fs.readFileSync(file, 'utf8');
  if (!/^disable-model-invocation: (true|false)$/m.test(content)) {
    console.warn('skipping i-have-adhd skill copy without disable-model-invocation');
    return null;
  }
  return { kind: 'file', tool: 'i-have-adhd', path: file, content: setInvocable(content, invocable), force: true };
};
const load = () => {
  const blocked = unsafe(journal, roots);
  if (blocked) throw new Error('refusing to read an unsafe i-have-adhd skill journal');
  if (!fs.existsSync(journal)) return null;
  const data = JSON.parse(fs.readFileSync(journal, 'utf8'));
  if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('invalid i-have-adhd skill journal');
  return data.entries;
};
const save = (entries) => {
  const blocked = unsafe(journal, roots);
  if (blocked) throw new Error('refusing to write an unsafe i-have-adhd skill journal');
  privateDir(stateDir, stateDir);
  writePrivate(journal, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`);
};
const runBackupDir = (name = 'adhd-skill') => path.join(stateDir, 'backups', `${name}-${Date.now()}-${process.pid}`);
const validateEntries = (entries) => {
  for (const entry of entries) {
    if (!entry || entry.kind !== 'file' || typeof entry.path !== 'string' || typeof entry.hash !== 'string') {
      throw new Error('invalid i-have-adhd skill journal entry');
    }
    const targetBlock = unsafe(entry.path, roots);
    if (targetBlock) throw new Error('refusing to undo an unsafe i-have-adhd skill file');
    if (entry.backup) {
      const backupBlock = unsafe(entry.backup, [stateDir]);
      if (backupBlock) throw new Error('refusing to read an unsafe i-have-adhd skill backup');
    }
  }
};
const restoreEditedFlags = (entries) => {
  const latest = new Map();
  for (const entry of entries) latest.set(entry.path, entry);
  const actions = [];
  for (const entry of latest.values()) {
    if (!fs.existsSync(entry.path)) continue;
    const current = fs.readFileSync(entry.path, 'utf8');
    if (sha(current) === entry.hash) continue;
    const currentFlag = current.match(/^disable-model-invocation: (true|false)$/m)?.[1];
    if (currentFlag !== 'false') continue;
    if (!entry.backup || !fs.existsSync(entry.backup)) {
      throw new Error('skill backup is missing; keeping the undo journal');
    }
    const original = fs.readFileSync(entry.backup, 'utf8').match(/^disable-model-invocation: (true|false)$/m)?.[1];
    if (!original) throw new Error('skill backup has no invocation field; keeping the undo journal');
    if (original === 'true') actions.push(skillAction(entry.path, false));
  }
  if (actions.length) {
    const repairDir = runBackupDir('adhd-skill-undo');
    apply(plan(actions, roots), repairDir, home, roots, []);
    dropBackups(repairDir);
  }
};
const clearSkillBackups = (entries) => {
  const backupRoot = path.resolve(stateDir, 'backups');
  const dirs = new Set();
  for (const entry of entries) {
    if (!entry.backup) continue;
    const rel = path.relative(backupRoot, path.resolve(entry.backup));
    const name = rel.split(path.sep)[0];
    if (!rel || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !/^adhd-skill-(?:undo-)?\d+(?:-\d+)?$/.test(name)) {
      throw new Error('invalid i-have-adhd skill backup path; keeping the undo journal');
    }
    dirs.add(path.join(backupRoot, name));
  }
  for (const dir of dirs) {
    const blocked = unsafe(dir, [stateDir]);
    if (blocked) throw new Error('refusing to remove an unsafe i-have-adhd skill backup');
    dropBackups(dir);
  }
};

try {
  const files = adhdSkillFiles(home);
  if (mode === 'on') {
    if (!files.length) throw new Error('i-have-adhd skill not found');
    const previous = load() ?? [];
    const actions = files.map((file) => skillAction(file, true)).filter(Boolean);
    if (!actions.length) throw new Error('no compatible i-have-adhd skill copy found');
    const planned = plan(actions, roots, previous);
    const changed = [];
    save(previous);
    try {
      apply(planned, runBackupDir(), home, roots, changed);
      save([...previous, ...changed]);
    } catch (error) {
      save([...previous, ...changed]);
      throw error;
    }
  } else {
    const entries = load();
    if (entries) {
      validateEntries(entries);
      restoreEditedFlags(entries);
      undo(entries, roots);
      clearSkillBackups(entries);
      save([]);
    } else {
      // Older installs did not keep a journal; their undo restored the upstream default.
      const actions = files.map((file) => skillAction(file, false)).filter(Boolean);
      const backupDir = runBackupDir('adhd-skill-legacy');
      apply(plan(actions, roots), backupDir, home, roots, []);
      dropBackups(backupDir);
    }
  }
} catch (error) {
  console.error(`i-have-adhd skill: ${tilde(error.message, home)}`);
  process.exitCode = 1;
}
