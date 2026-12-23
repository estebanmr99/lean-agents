// #868: every test that starts the engine gets its child env from here. The run sees only a temp stub bin,
// a temp `node` that runs this process's own binary, and a temp HOME, npm prefix, npm cache and NVM_DIR. No host Node folder,
// no host PATH and no host npm prefix, so a step that skips its plan cannot write into the developer's real Node install.
// `extra` merges last, and its PATH goes in front of the hermetic PATH.
import './temp-cleanup.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { gitBashPath } from '../../scripts/lib/terminals.mjs';

const WIN = process.platform === 'win32';
// On Windows a bare `bash` must be Git Bash, not System32's WSL launcher, so Git's own bin dir goes before System32.
const GIT_BIN = WIN && gitBashPath() ? path.dirname(gitBashPath()) : null;

// The process env Windows needs to start a child at all, plus ProgramFiles so the engine's gitBashPath() finds Git Bash.
const winKeep = ['PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramFiles(x86)'];

// The `node` a run gets: a script that execs this binary, never a link. A link resolves to the real folder, whose global
// modules the run would load, and older Node versions resolve it differently from newer ones.
function nodeShim(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const shim = path.join(dir, WIN ? 'node.cmd' : 'node');
  if (!fs.existsSync(shim)) fs.writeFileSync(shim, WIN ? `@"${process.execPath}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
}

// A fresh temp root for a run whose HOME must not be its --home: the engine only isolates XDG and COPILOT_HOME when they differ.
export const tempRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lean-env-'));

export function hermeticEnv(root, extra = {}) {
  // HOME is `<root>`, and the helper's own folders sit in `<root>/.hermetic`, so removing root removes everything. A test
  // that needs an empty HOME passes another root and sets HOME and USERPROFILE in `extra`.
  const dir = path.join(root, '.hermetic');
  const bin = path.join(dir, 'bin');
  nodeShim(bin);
  const env = {
    PATH: [bin, ...(WIN ? [...(GIT_BIN ? [GIT_BIN] : []), ...(process.env.SystemRoot ? [path.join(process.env.SystemRoot, 'System32')] : [])] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(path.delimiter),
    HOME: root,
    USERPROFILE: root,
    TMPDIR: path.join(dir, 'tmp'),
    NVM_DIR: path.join(dir, 'nvm'),
    NVM_HOME: WIN ? path.join(dir, 'nvm') : undefined,
    NPM_CONFIG_PREFIX: path.join(dir, 'npm-global'),
    npm_config_prefix: path.join(dir, 'npm-global'),
    npm_config_cache: path.join(dir, 'npm-cache'),
    // No agent counts as open unless a test names its process (scripts/lean.mjs, open agents during --update).
    LEAN_AGENTS_TEST: '1',
    LEAN_OPEN_PROCESSES: '',
    ...(WIN ? Object.fromEntries(winKeep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])) : {}),
  };
  fs.mkdirSync(env.TMPDIR, { recursive: true });
  for (const [k, v] of Object.entries(extra)) {
    // A stub bin goes in front: it shadows tools, and the node shim stays reachable.
    if (k === 'PATH') env.PATH = `${v}${path.delimiter}${env.PATH}`;
    else env[k] = v;
  }
  return env;
}
