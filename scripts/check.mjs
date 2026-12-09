// Runs the local gate in order: workflow lint, privacy check, shellcheck (when installed), changelog fragments, tests.
//   node scripts/check.mjs
// Steps that need a missing tool (bash, shellcheck) are skipped with a note, so this works on Windows.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Node steps run through process.execPath (no .cmd shims on Windows); a step's args holding '*' get those globs expanded.
export const STEPS = [
  { name: 'lint-workflows', cmd: null, args: ['scripts/lint-workflows.mjs'], needs: 'node' },
  { name: 'check-private', cmd: 'bash', args: ['scripts/check-private.sh'], needs: 'bash', posixOnly: true },
  { name: 'shellcheck', cmd: 'shellcheck', args: ['install.sh', 'scripts/*.sh', 'tests/*.sh'], needs: 'shellcheck' },
  { name: 'changelog', cmd: null, args: ['scripts/changelog.mjs', '--check'], needs: 'node' },
  { name: 'check-claims', cmd: null, args: ['scripts/check-claims.mjs'], needs: 'node' },
  { name: 'check-stale', cmd: null, args: ['scripts/check-stale.mjs'], needs: 'node' },
  { name: 'test', cmd: null, args: ['scripts/run-tests.mjs'], needs: 'node' },
];

// fs.globSync arrives after Node 22.20: readdir fallback for the pinned engines.
const glob = (pattern) => (fs.globSync ? fs.globSync(pattern) : fs.readdirSync(path.dirname(pattern)).filter((f) => f.endsWith(pattern.slice(pattern.lastIndexOf('*') + 1))).map((f) => path.join(path.dirname(pattern), f)));

export function stepArgs(step) {
  return step.args.flatMap((arg) => (arg.includes('*') ? glob(arg).sort() : [arg]));
}

// A tool is available when probing it succeeds, not merely when it can be spawned.
export function isAvailable(tool, probe = spawnSync) {
  const r = probe(tool, ['--version'], { stdio: 'ignore' });
  return !r.error && r.status === 0;
}

export function plan(available, platform = process.platform) {
  // bash on Windows may be WSL, whose HOME is not the project's: skip the privacy check there.
  const usable = (s) => available.includes(s.needs) && !(s.posixOnly && platform === 'win32');
  return { run: STEPS.filter(usable), skipped: STEPS.filter((s) => !usable(s)) };
}

export function skipNote(step, missing) {
  if (step.posixOnly && !missing) return `skip ${step.name}: Windows is not supported (bash there may be WSL)`;
  return `skip ${step.name}: ${missing} not installed`;
}

// The verdict for one run: only real step results count, so a failed step fails it and a run with no step at all fails it
// too (nothing was checked, which is not the same as green).
export function judge(results) {
  const failed = results.filter((r) => r.status !== 'ok');
  if (failed.length) return { ok: false, reason: `${failed.length} step(s) did not pass: ${failed.map((r) => r.name).join(', ')}` };
  if (!results.length) return { ok: false, reason: 'every step was skipped: nothing ran' };
  return { ok: true, reason: '' };
}

// No shell: the tools spawn directly (on win32 bash.exe and shellcheck.exe resolve through PATHEXT).
function spawnStep(step) {
  return spawnSync(step.cmd || process.execPath, stepArgs(step), { stdio: 'inherit' });
}

// node steps run through process.execPath, so this Node is always there: probing it on PATH would skip them wrongly.
export function availableTools(probe = isAvailable) {
  return ['node', ...['bash', 'shellcheck'].filter((tool) => probe(tool))];
}

function main() {
  const available = availableTools();
  const { run, skipped } = plan(available);
  for (const step of skipped) console.log(skipNote(step, available.includes(step.needs) ? '' : step.needs));
  const results = [];
  for (const step of run) {
    console.log(`\n> ${step.name}`);
    const r = spawnStep(step);
    results.push({ name: step.name, status: !r.error && r.status === 0 ? 'ok' : 'failed' });
    if (r.error || r.status !== 0) {
      console.error(`\n${step.name} failed`);
      break;
    }
  }
  const verdict = judge(results);
  if (!verdict.ok) {
    console.error(`\n${verdict.reason}`);
    return 1;
  }
  console.log(`\nall ${run.length} check${run.length === 1 ? '' : 's'} passed${skipped.length ? `, ${skipped.length} skipped` : ''}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}
