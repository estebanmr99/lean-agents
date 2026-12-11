// A temp HOME's state.json as 2.6.0 left it (#840's rule; #846's --uninstall reads the same state): no tool tag, and every
// edit of a shared MCP config at the path the file shows.
import fs from 'node:fs';
import path from 'node:path';

const IDS = new Set(['serena', 'playwright', 'playwright-extension', 'context-mode']);

export function untagFile(home, shared) {
  const file = path.join(home, '.config', 'lean-agents', 'state.json');
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const f of s.files) {
    const pattern = shared.find((x) => x.file === f.path);
    for (const e of f.applied ?? []) {
      if (pattern && IDS.has(e.path.at(-1))) e.path = [...pattern.keys, e.path.at(-1)];
      delete e.tool;
    }
  }
  fs.writeFileSync(file, JSON.stringify(s, null, 2));
}
