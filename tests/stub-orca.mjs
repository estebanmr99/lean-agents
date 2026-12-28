// Import for the side effect: on a machine with a real `orca`, a stub goes first on PATH so no test run reaches it (#728).
// A machine without Orca (CI) is left as it is.
import './helpers/temp-cleanup.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { which } from '../scripts/lib/system.mjs';

if (which('orca')) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-no-orca-'));
  fs.writeFileSync(path.join(dir, 'orca'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'orca.cmd'), '@echo off\r\nexit /b 1\r\n');
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
}
