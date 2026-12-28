// #895: every folder a test makes with fs.mkdtempSync is removed when its test file's process exits, also when the file
// runs alone (`node --test tests/x.test.mjs`), outside the run root that scripts/run-tests.mjs removes. Import it first.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const made = new Set();
// A folder a test makes another way (a sibling `<home>-bin`, a name with the pid in it) is removed at exit the same way.
export const trackTemp = (dir) => { made.add(String(dir)); return dir; };
if (!fs.mkdtempSync.leanCleanup) {
  const real = fs.mkdtempSync;
  const tracked = function mkdtempSync(...args) {
    const dir = real.apply(fs, args);
    made.add(String(dir));
    return dir;
  };
  tracked.leanCleanup = true;
  fs.mkdtempSync = tracked;
  // A file that imports { mkdtempSync } from node:fs gets the tracked one too.
  syncBuiltinESMExports();
  process.on('exit', () => {
    for (const dir of made) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); } catch { /* a locked file on Windows: leave it */ }
    }
  });
}
