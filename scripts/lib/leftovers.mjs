// Files left behind by removed or rejected tools (#721). Read-only: it lists, the user deletes.
// GSD Core is the one pruned tool whose files are listed here, so its name stays; the doctor labels the rows.
// Layouts and how each was checked: docs/compatibility.md, "Leftovers of removed tools".
import fs from 'node:fs';
import path from 'node:path';
import { configHome, envDir } from './system.mjs';

// The pruned tool's folder names are still matched here; entries carry the tool label the doctor prints.
export function staleLeftovers({ home, fsx = fs }) {
  const out = [];
  const ls = (dir) => { try { return fsx.readdirSync(dir).sort(); } catch { return []; } };
  const add = (tool, p, breaks = false) => out.push({ tool, path: p, breaks });
  const matching = (tool, dir, re) => { for (const n of ls(dir)) if (re.test(n)) add(tool, path.join(dir, n)); };
  const opencode = path.join(configHome(home), 'opencode');
  const claude = path.join(home, '.claude');
  const cache = path.join(envDir(home, 'XDG_CACHE_HOME', path.join(home, '.cache')), 'opencode');

  const legacy = 'legacy GSD Core';
  for (const root of [claude, opencode, path.join(home, '.cursor')]) {
    for (const sub of ['agents', 'skills', 'commands', 'command', 'hooks']) matching(legacy, path.join(root, sub), /^gsd-/);
    matching(legacy, root, /^gsd-core$/);
  }
  const plugins = path.join(opencode, 'plugins');
  for (const n of ls(plugins)) if (n.startsWith('gsd-')) add(legacy, path.join(plugins, n), n === 'gsd-core.js');
  // That tool's package.json has no mark of its own, so it only counts next to another of its plugins.
  const pkg = path.join(plugins, 'package.json');
  if (out.some((x) => path.dirname(x.path) === plugins)) {
    try {
      const json = JSON.parse(fsx.readFileSync(pkg, 'utf8'));
      if (json.type === 'commonjs' && Object.keys(json).length === 1) add(legacy, pkg);
    } catch { /* absent or not JSON */ }
  }
  if (fsx.existsSync(path.join(home, '.gsd'))) add(legacy, path.join(home, '.gsd'));
  // OpenCode 2 caches plugins under npm/, earlier versions under packages/.
  for (const store of ['npm', 'packages']) {
    matching(legacy, path.join(cache, store, '@opengsd'), /^gsd-core@/);
    matching('oh-my-openagent', path.join(cache, store), /^oh-my-openagent@/);
  }
  for (const root of [claude, opencode]) matching('Graphify', path.join(root, 'skills'), /^graphify/);
  return out;
}
