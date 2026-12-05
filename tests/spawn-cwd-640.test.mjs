// #640: cmd.exe and System32 must come from absolute Windows paths, and parallel must never spawn a bare name.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as system from '../scripts/lib/system.mjs';
import * as parallel from '../scripts/lib/parallel.mjs';

const withEnv = (next, fn) => {
  const saved = {};
  for (const key of Object.keys(next)) {
    saved[key] = process.env[key];
    if (next[key] === undefined) delete process.env[key];
    else process.env[key] = next[key];
  }
  try { return fn(); } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

test('#640: comspec trusts only a drive-letter absolute path, otherwise System32', () => withEnv({ SystemRoot: 'C:\\Windows' }, () => {
  const fallback = path.win32.join('C:\\Windows', 'System32', 'cmd.exe');
  assert.equal(system.comspec({}), fallback);
  assert.equal(system.comspec({ ComSpec: 'cmd.exe' }), fallback);
  assert.equal(system.comspec({ ComSpec: 'evil\\cmd.exe' }), fallback);
  assert.equal(system.comspec({ ComSpec: '\\\\host\\s\\cmd.exe' }), fallback);
  assert.equal(system.comspec({ ComSpec: '\\cmd.exe' }), fallback);
  assert.equal(system.comspec({ ComSpec: 'D:\\Win\\System32\\cmd.exe' }), 'D:\\Win\\System32\\cmd.exe');
  assert.equal(system.comspec({ comspec: 'D:\\Win\\System32\\cmd.exe' }), 'D:\\Win\\System32\\cmd.exe');
}));

test('#640: sys32 ignores a relative or UNC SystemRoot', () => {
  assert.equal(withEnv({ SystemRoot: 'relative' }, () => system.sys32('tasklist.exe')), 'C:\\Windows\\System32\\tasklist.exe');
  assert.equal(withEnv({ SystemRoot: '\\\\host\\s' }, () => system.sys32('tasklist.exe')), 'C:\\Windows\\System32\\tasklist.exe');
  assert.equal(withEnv({ SystemRoot: 'C:\\Win' }, () => system.sys32('tasklist.exe')), 'C:\\Win\\System32\\tasklist.exe');
});

test('#640: a .cmd shim runs through the trusted comspec, never a bare cmd.exe', () => {
  withEnv({ ComSpec: 'evil\\cmd.exe' }, () => {
    const r = system.spawnArgs('npx', [], 'win32', () => ['C:\\bin\\npx.cmd']);
    assert.equal(r.file, system.comspec());
    assert.equal(path.win32.isAbsolute(r.file), true);
    assert.notEqual(r.file.toLowerCase(), 'cmd.exe');
  });
});

test('#640: parallel sends git and orca through spawnFor, never a bare spawn', () => {
  const calls = [];
  const run = (argv) => {
    const s = system.spawnArgs(argv[0], argv.slice(1), 'win32', () => []);
    calls.push({ name: argv[0], file: s.file, missing: Boolean(s.missing) });
    return { status: null, stdout: '', stderr: '' };
  };
  parallel.setSpawnDeps({ run, find: (bin) => (bin === 'orca' ? 'C:\\bin\\orca.exe' : null) });
  try {
    assert.equal(parallel.git('/tmp', ['status']).ok, false);
    assert.equal(parallel.orcaAvailable(), false);
    assert.deepEqual(calls.map((c) => c.name), ['git', 'orca']);
    for (const c of calls) assert.ok(c.missing || path.win32.isAbsolute(c.file), `${c.name} would spawn bare as ${c.file}`);
  } finally {
    parallel.setSpawnDeps();
  }
});