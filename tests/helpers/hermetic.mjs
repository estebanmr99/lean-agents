// #868: every test that runs scripts/lean.mjs without --no-exec gets its env from here. The run sees only a temp stub bin,
// a temp `node` that links to this process's own binary, and a temp HOME/npm prefix/npm cache/NVM_DIR. No host Node folder,
// no host PATH and no host npm prefix, so a step that skips its plan cannot write into the developer's real Node install.
// `extra` merges last and a key set to undefined (or null, so a conditional entry can drop it inline) removes it.
import fs from 'node:fs';
import path from 'node:path';

const WIN = process.platform === 'win32';

// The process env Windows needs to start a child at all, and nothing else.
const winKeep = ['PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'TEMP', 'TMP'];

// A link to this binary, never its folder: the host Node's global prefix stays off PATH.
function linkNode(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const link = path.join(dir, WIN ? 'node.exe' : 'node');
  if (fs.existsSync(link)) return;
  try {
    fs.symlinkSync(process.execPath, link, WIN ? 'file' : undefined);
  } catch {
    // Windows without the privilege to link: a shim that runs this Node, before .cmd in PATHEXT.
    fs.writeFileSync(path.join(dir, 'node.cmd'), `@"${process.execPath}" %*\r\n`);
  }
}

export function hermeticEnv(root, extra = {}) {
  // HOME is `<root>` itself, so a test that diffs or lists it sees exactly what the engine wrote. Nothing of this helper
  // goes in it: the link sits beside it, and PATH starts there so the npm folders are reachable from every stub bin a test
  // puts on top.
  const bin = `${root}-hermetic`;
  linkNode(path.join(bin, 'bin'));
  const env = {
    PATH: [bin, ...(WIN ? (process.env.SystemRoot ? [path.join(process.env.SystemRoot, 'System32')] : []) : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(path.delimiter),
    HOME: root,
    USERPROFILE: root,
    TMPDIR: path.join(bin, 'tmp'),
    NVM_DIR: path.join(bin, 'nvm'),
    NVM_HOME: WIN ? path.join(bin, 'nvm') : undefined,
    NPM_CONFIG_PREFIX: path.join(bin, 'npm-global'),
    npm_config_prefix: path.join(bin, 'npm-global'),
    npm_config_cache: path.join(bin, 'npm-cache'),
    ...(WIN ? Object.fromEntries(winKeep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])) : {}),
  };
  fs.mkdirSync(env.TMPDIR, { recursive: true });
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null) delete env[k];
    else env[k] = v;
  }
  return env;
}
