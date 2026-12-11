// #839: tests never depend on a real rtk or context-mode on the host PATH. A fake one, first on PATH, prints the pinned
// version and exits 0 for `init`, so the engine's steps that use it run offline. Windows uses .cmd files (no symlinks).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PINS } from '../../scripts/lib/pins.mjs';

export const WIN = process.platform === 'win32';

// A folder holding a fake rtk, and on request a fake `brew`, so a planned `brew install rtk` exits 0 offline.
export function fakeRtkBin(version = PINS.rtk.version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-rtk-'));
  if (WIN) {
    fs.writeFileSync(path.join(dir, 'rtk.cmd'), `@echo off\r\nif "%~1"=="" echo rtk ${version}& exit /b 0\r\nif "%~1"=="--version" echo rtk ${version}& exit /b 0\r\nexit /b 0\r\n`);
    fs.writeFileSync(path.join(dir, 'brew.cmd'), '@exit /b 0\r\n');
    // winget exits 0 on a real Windows runner; a fake that failed would read as a failed step. Not used for list answers.
    const lines = ['@echo off', 'if "%~1"=="install" goto install', 'if "%~1"=="uninstall" goto uninstall', 'exit /b 0', ':install', `>"${rtk}" echo @echo rtk ${version}`, 'exit /b 0', ':uninstall', `del /q "${rtk}" 2>nul`, 'exit /b 0'];
    const lines = ['@echo off', 'if "%~1"=="install" goto install', 'if "%~1"=="uninstall" goto uninstall', 'exit /b 0', ':install', `>"${rtk}" echo @echo rtk ${version}`, 'exit /b 0', ':uninstall', `del /q "${rtk}" 2>nul`, 'exit /b 0'];
    fs.writeFileSync(path.join(dir, 'winget.cmd'), `${lines.join('\r\n')}\r\n`);
  } else {
    fs.writeFileSync(path.join(dir, 'rtk'), `#!/bin/sh\n[ "$1" = "--version" ] && { echo "rtk ${version}"; exit 0; }\nexit 0\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'brew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'winget'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  return dir;
}

// A PATH holding this Node, the system tools and the fakes, so no other copy of rtk or context-mode is found.
export function hermeticPath({ rtk = PINS.rtk.version } = {}) {
  const dir = fakeRtkBin(rtk);
  const sys = WIN
    ? [path.dirname(process.execPath), path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')]
    : [path.dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  return [...new Set([dir, ...sys])].join(path.delimiter);
}

// The package manager lean-agents plans rtk through (brew, or winget on Windows), as a stub in `dir`: `install` writes an rtk
// that prints the pinned version into `rtkBin`, `uninstall` deletes it. `rtkBin` stays off PATH (or empty) until then, so no
// rtk is visible beforehand and nothing real is installed.
export function rtkInstaller(dir, rtkBin, version = PINS.rtk.version) {
  fs.mkdirSync(rtkBin, { recursive: true });
  if (WIN) {
    const rtk = path.join(rtkBin, 'rtk.cmd');
    fs.writeFileSync(path.join(dir, 'winget.cmd'), `@echo off\r\nif "%~1"=="install" > "${rtk}" echo @echo rtk ${version}\r\nif "%~1"=="uninstall" del /q "${rtk}" 2>nul\r\nexit /b 0\r\n`);
  } else {
    const rtk = path.join(rtkBin, 'rtk');
    fs.writeFileSync(path.join(dir, 'brew'), `#!/bin/sh\nif [ "$1" = install ]; then printf '#!/bin/sh\\necho "rtk ${version}"\\n' > '${rtk}' && chmod +x '${rtk}'; fi\nif [ "$1" = uninstall ]; then rm -f '${rtk}'; fi\nexit 0\n`, { mode: 0o755 });
  }
}
