// Runs the local gate in order: workflow lint, privacy check, shellcheck (when installed), tests.
//   node scripts/check.mjs
// Steps that need a missing tool (bash, shellcheck) are skipped with a note, so this works on Windows.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const STEPS = [
  { name: 'lint-workflows', cmd: 'node', args: ['scripts/lint-workflows.mjs'], needs: 'node' },
  { name: 'check-private', cmd: 'bash', args: ['scripts/check-private.sh'], needs: 'bash' },
  { name: 'shellcheck', cmd: 'shellcheck', args: null, needs: 'shellcheck' },
  { name: 'test', cmd: 'node', args: ['scripts/run-tests.mjs'], needs: 'node' },
];

export const SHELLCHECK_FILES = ['install.sh', 'scripts/*.sh', 'tests/*.sh'];

export function plan(available) {
  return { run: STEPS.filter((s) => available.includes(s.needs)), skipped: STEPS.filter((s) => !available.includes(s.needs)) };
}

export function skipNote(step, missing) {
  return `skip ${step.name}: ${missing} not installed`;
}

function main() {
  const available = ['node', 'bash', 'shellcheck'].filter((tool) => !spawnSync(tool, ['--version'], { stdio: 'ignore' }).error);
  const { run, skipped } = plan(available);
  for (const step of skipped) console.log(skipNote(step, step.needs));
  for (const step of run) {
    console.log(`\n> ${step.name}`);
    const r = spawnSync([step.cmd, step.args ?? SHELLCHECK_FILES].flat().join(' '), { stdio: 'inherit', shell: true });
    if (r.error || r.status !== 0) {
      console.error(`\n${step.name} failed`);
      return 1;
    }
  }
  console.log('\nall checks passed');
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}
