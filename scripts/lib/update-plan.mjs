// Optional terminal apps on --update: one row per app `installed -> pin`, and whether lean-agents may move it.
// Pure: versions and pins are passed in; no I/O, no network. Download pins never reach state.pins, so apps need their own rows.

// App releases use all their numeric runs (Warp: 0.2026.11.04.08.17.stable_01), unlike the x.y.z `compare`.
export function compareAppVersions(a, b) {
  const parts = (v) => (String(v).match(/\d+/g) ?? []).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  return 0;
}

const APP_LABEL = { orca: 'Orca', warp: 'Warp' };
// Where an app update goes: Warp on macOS follows the Homebrew cask, not the Windows pin.
const appTarget = (row) => (row.via === 'homebrew cask' ? 'the latest Homebrew cask (not the pin)' : row.pinned);

// A managed app behind its pin is an update row; a user-installed one is left alone.
export function appUpdateRows({ pins, installed = {}, managed = [], platform = process.platform }) {
  const rows = [];
  for (const [app, label] of Object.entries(APP_LABEL)) {
    const have = installed[app];
    const pinned = pins[`${app}-app`]?.version;
    if (!have || !pinned || compareAppVersions(have, pinned) >= 0) continue;
    const isManaged = managed.includes(app);
    const via = app === 'warp' && platform === 'darwin' ? 'homebrew cask' : null;
    rows.push({
      tool: `${app}-app`, app, label, installed: have, pinned,
      action: isManaged ? 'update' : 'own',
      reason: isManaged ? null : 'installed by you, left alone',
      ...(via && { via }),
    });
  }
  return rows;
}

export const appRowLine = (r) => `${r.app} app ${r.installed} -> ${appTarget(r)}${r.action === 'update' ? '' : ` (${r.reason})`}`;
export const appAdoptQuestion = (row) => `${row.label} ${row.installed} was not installed by lean-agents. Update it to ${appTarget(row)} and manage it?`;
export const appAdoptHint = (row) => `! ${row.label} app ${row.installed} -> ${appTarget(row)} is not managed: run --update --install-terminal ${row.app} to update it`;
export const appAdoptAction = ({ row, requested = [], declined = [], canAsk = true }) => {
  if (requested.includes(row.app)) return 'adopt';
  if (declined.includes(row.app) || !canAsk) return 'hint';
  return 'ask';
};
