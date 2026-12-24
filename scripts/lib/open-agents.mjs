// An --update that runs while an agent is open changes nothing that agent holds: its steps and config files wait in
// state.json (`pending`), the rest is applied, and `--update --finish` (or the next --update) does the waiting part once
// the agent is closed. Claude Code, Antigravity and Cursor wait only on Windows; OpenCode on every OS (#575).
import path from 'node:path';

// Process names, the last part of `ps -A -o comm=` or the `tasklist` image name. Helpers (`Cursor Helper (Renderer)`)
// do not match, so a closed app with a helper left over is not taken for open.
// VERIFY on macOS and Windows: Claude Code's native binary is `claude` / `claude.exe`; an npm install runs as `node`
// and is not seen. Antigravity's app and CLI are `Antigravity` / `agy`; Cursor's are `Cursor` / `cursor-agent`.
export const OPEN_AGENTS = {
  claude: { name: 'Claude Code', re: /^claude(\.exe)?$/i, dirs: (home) => [path.join(home, '.claude')], files: (home) => [path.join(home, '.claude.json')] },
  antigravity: { name: 'Antigravity', re: /^(antigravity|agy)(\.exe)?$/i, dirs: (home) => [path.join(home, '.gemini')], files: () => [] },
  cursor: { name: 'Cursor', re: /^(cursor|cursor-agent)(\.exe)?$/i, dirs: (home) => [path.join(home, '.cursor')], files: () => [] },
};

const base = (n) => String(n).trim().split(/[\\/]/).pop();

// The selected agents (other than OpenCode) that have a process running now.
export const openAgents = (names, agents) => agents.filter((a) => OPEN_AGENTS[a] && names.some((n) => OPEN_AGENTS[a].re.test(base(n))));

// A command that runs that agent's own CLI or changes its config. A skill copy (`filesOnly`) only adds files the agent
// reads at its next start, so it runs now.
export const touchesAgent = (c, agent) => !c.filesOnly && c.agent === agent;

export function inAgentConfig(file, agent, home) {
  const a = OPEN_AGENTS[agent];
  if (!a) return false;
  const p = path.resolve(file);
  return a.files(home).some((f) => path.resolve(f) === p) || a.dirs(home).some((d) => p.startsWith(path.resolve(d) + path.sep));
}

// Windows locks a running program's files (its .exe and what it holds open); macOS and Linux do not, so there an open
// Claude Code, Antigravity or Cursor holds nothing back.
export const locksOpenFiles = (platform = process.platform) => platform === 'win32';

// The steps the open agents hold back, taken out of `commands` and `planned` (both changed in place), each tagged with
// its agent. `open` may include 'opencode-v2': OpenCode waits on every OS, inside its session or not (#575: its background
// service and database), with its own `touches` rule and config folder `ocDir`; the others wait only on Windows.
export function holdBack({ commands, planned, open, home, ocDir, touches, platform = process.platform }) {
  const out = [];
  const step = (s, agent) => ({ ...s, agent });
  for (const a of open) {
    const oc = a === 'opencode-v2';
    if (!oc && !locksOpenFiles(platform)) continue;
    for (const c of commands.filter((x) => (oc ? touches(x) : touchesAgent(x, a)))) { commands.splice(commands.indexOf(c), 1); out.push(step({ tool: c.tool, desc: c.desc }, a)); }
    const mine = (f) => (oc ? path.resolve(f).startsWith(ocDir) : inAgentConfig(f, a, home));
    for (const f of planned.filter((x) => x.status !== 'unchanged' && x.status !== 'skip' && mine(x.path))) {
      planned.splice(planned.indexOf(f), 1);
      out.push(step({ tool: oc ? 'opencode' : a, file: true, desc: `update ~/${path.relative(home, f.path).split(path.sep).join('/')}` }, a));
    }
  }
  return out;
}

// The words for a list of agents, in the order given: "Claude Code", "Claude Code and Cursor", "A, B and C".
export const agentNames = (ids) => {
  const names = [...new Set(ids.map((a) => (a === 'opencode-v2' || a === 'opencode' || !a ? 'OpenCode' : OPEN_AGENTS[a]?.name ?? a)))];
  return names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
};
