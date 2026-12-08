// The Node version the engine plans tool installs for, read from core/pins.json like the engine does, so a Node
// floor bump (#759) changes one file. Tests that promise Context Mode is planned set LEAN_AGENTS_NODE to it.
import { PINS } from '../../scripts/lib/pins.mjs';

// The highest `node` range among the pins that declare one (context-mode's ">=24.15.0").
const floor = (range) => {
  const m = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(range);
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
};
const above = (a, b) => {
  const [x, y] = [floor(a), floor(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
const ranges = Object.values(PINS).map((p) => p.node).filter(Boolean);
const highest = ranges.reduce((a, b) => (above(b, a) ? b : a), ranges[0]);

export const TOOL_NODE = highest.replace(/^>=\s*/, '');
