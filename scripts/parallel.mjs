#!/usr/bin/env node
// Parallel agent sessions helper: start <task.md>…, status, merge <task> --yes, clean.
// Run it inside the repo whose work you want to split (or pass --repo <dir>).
import { start, status, merge, clean, orcaAgentName } from './lib/parallel.mjs';

const VALUE_FLAGS = ['repo', 'base', 'agent', 'orca-agent', 'tier', 'profile', 'model', 'cmd'];

function parse(argv) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    // --orca-agent before the task files still takes its value, so long names only.
    const m = argv[i].match(/^--([\w-]+)$/);
    if (!m) rest.push(argv[i]);
    else if (VALUE_FLAGS.includes(m[1])) {
      // A following flag is not a value: leave it for its own turn.
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { opts[m[1] === 'orca-agent' ? 'orcaAgent' : m[1]] = next; i++; }
      else if (m[1] === 'orca-agent') opts.orcaAgent = ''; // present with no value: its own clear error
    }
    else opts[m[1]] = true;
  }
  return { opts, rest };
}

const USAGE = `usage: parallel.mjs <command> [options]
  start <task.md>…  [--agent auto|orca|claude|opencode|print|custom] [--tier cheap|balanced|strong]
                    [--profile <name>] [--model <id>] [--base <branch>] [--cmd <program>]
                    [--orca-agent claude|opencode|antigravity]  the harness Orca launches (default claude)
  status
  merge <task> --yes   merge one finished worker (start order), rebase the rest
  clean                remove merged worktrees and branches
  --repo <dir>         repository to work in (default: current directory)`;

const { opts, rest } = parse(process.argv.slice(2));
const [cmd, ...args] = rest;
const cwd = opts.repo ?? process.cwd();

try {
  if (opts.orcaAgent !== undefined) {
    orcaAgentName(opts.orcaAgent);
    // It only exists for the Orca path; say so rather than ignore it.
    if (opts.agent && opts.agent !== 'orca' && opts.agent !== 'auto') console.error('note: --orca-agent only applies to --agent orca (or auto); ignored');
  }
  if (cmd === 'start' && args.length) {
    for (const w of start(cwd, args, opts)) {
      console.log(`${w.name}: ${w.agent}${w.harness ? ` (${w.harness})` : ''}, tier ${w.tier}${w.model ? ` (${w.model})` : ''}, branch ${w.branch}, ${w.dir}`);
      if (w.command) console.log(`  run in a new terminal: ${w.command}`);
    }
  } else if (cmd === 'status') {
    const rows = status(cwd);
    if (!rows.length) console.log('no workers');
    for (const w of rows) {
      console.log(`${w.name}\t${w.merged ? 'merged' : w.status}\t${w.agent}\t${w.tier}\t${w.branch}`);
      if (w.tail && !w.merged) console.log(w.tail.replace(/^/gm, '    '));
    }
  } else if (cmd === 'merge' && args.length === 1) {
    if (!opts.yes) { console.log(`dry run: would merge ${args[0]}; ask the user, then add --yes`); process.exit(0); }
    const rebased = merge(cwd, args[0]);
    console.log(`merged ${args[0]}${rebased.length ? `; rebased ${rebased.join(', ')}; rerun their checks` : ''}`);
  } else if (cmd === 'clean') {
    const r = clean(cwd);
    console.log(`removed: ${r.removed.join(', ') || 'none'}${r.kept.length ? `; kept (not merged): ${r.kept.join(', ')}` : ''}`);
  } else {
    console.log(USAGE);
    process.exit(cmd ? 1 : 0);
  }
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
