// GitHub Copilot AI-credit allowance in the OpenCode TUI sidebar (lean-agents#123).
// Local only: `gh api` calls, never a model request. Dollar figure is an estimate (1 credit = $0.01).
// Rendering follows the sidebar slot pattern (createElement/setProp/insert from the host's @opentui/solid).
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const MIN_REFRESH_MS = 5 * 60 * 1000;
const BAR_WIDTH = 16;
const ROWS = 4;
const SEGMENTS = 3;

// On Windows, prefer direct execFile for gh.exe (no cmd.exe), while honoring PATH order when a .cmd/.bat shim comes first.
function resolveWinGh() {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const raw of dirs) {
    const dir = raw.replace(/^"(.*)"$/, "$1");
    for (const ext of [".exe", ".cmd", ".bat"]) {
      const p = path.join(dir, `gh${ext}`);
      try {
        if (fs.statSync(p).isFile()) return { bin: p, shell: ext !== ".exe" };
      } catch {}
    }
  }
  return { bin: "gh", shell: false };
}

function readQuota() {
  return new Promise((resolve) => {
    const parse = (stdout) => {
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    };
    const target = process.platform === "win32" ? resolveWinGh() : { bin: "gh", shell: false };
    const opts = { timeout: 15000, windowsHide: true, ...(target.shell && { shell: true }) };
    execFile(target.shell ? "gh" : target.bin, ["api", "copilot_internal/user"], opts, (err, stdout) => {
      if (!err) return parse(stdout);
      resolve(null);
    });
  });
}

const credits = (n) => Math.round(n).toLocaleString("en-US");
const dollars = (n) => `$${(n / 100).toFixed(2)}`;

function summarize(user) {
  const p = user?.quota_snapshots?.premium_interactions;
  if (!p) return null;
  if (p.unlimited) return { unlimited: true, level: "success" };
  if (![p.entitlement, p.remaining, p.percent_remaining].every(Number.isFinite)) return null;
  const spent = p.entitlement - p.remaining;
  // One decimal, truncated (9.95 shows 9.9), so the meter never rounds up past the real value.
  const pct = Math.min(100, Math.max(0, Math.floor(p.percent_remaining * 10) / 10));
  const reset = new Date(`${user.quota_reset_date}T00:00:00Z`);
  const days = Math.max(0, Math.ceil((reset.getTime() - Date.now()) / 86400000));
  return {
    level: pct < 10 ? "error" : pct < 25 ? "warning" : "success",
    pct,
    spent,
    left: p.remaining,
    resetLabel: reset.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
    days,
  };
}

function toastMessage(s) {
  if (s.unlimited) return "Unlimited premium requests";
  return `Spent ${credits(s.spent)} (${dollars(s.spent)}) · Left ${credits(s.left)} (${dollars(s.left)}) · ${s.pct.toFixed(1)}% left · resets ${s.resetLabel} (in ${s.days} days)`;
}

// Rows of [color, text] segments for the sidebar box.
function rowsFor(state, theme) {
  const s = state.summary;
  const muted = theme.textMuted;
  if (!s) return [[[muted, state.loaded ? "unavailable (gh api failed)" : "loading..."]]];
  if (s.unlimited) return [[[theme.success ?? theme.text, "Unlimited premium requests"]]];
  const color = theme[s.level] ?? theme.text;
  const filled = Math.round((s.pct / 100) * BAR_WIDTH);
  return [
    [[color, "█".repeat(filled)], [theme.borderSubtle ?? muted, "░".repeat(BAR_WIDTH - filled)], [color, `  ${s.pct.toFixed(1)}% left`]],
    [[muted, "Spent".padEnd(8)], [theme.text, credits(s.spent).padEnd(8)], [muted, dollars(s.spent)]],
    [[muted, "Left".padEnd(8)], [theme.text, credits(s.left).padEnd(8)], [muted, dollars(s.left)]],
    [[muted, "Resets".padEnd(8)], [theme.text, s.resetLabel], [muted, ` · in ${s.days} days`]],
  ];
}

// The slot renders once per mount, so later data is painted into the mounted text nodes directly.
function paint(state, mounted) {
  if (!mounted.rows) return;
  const { solid, theme } = mounted;
  const rows = rowsFor(state, theme);
  mounted.rows.forEach((row, r) => {
    const segments = rows[r] ?? [];
    solid.setProp(row.box, "visible", segments.length > 0);
    row.texts.forEach((t, i) => {
      const [fg, value] = segments[i] ?? [theme.textMuted, ""];
      solid.setProp(t, "fg", fg);
      solid.setProp(t, "content", value);
      solid.setProp(t, "visible", value !== "");
    });
  });
}

function render(solid, theme, state, mounted) {
  const box = solid.createElement("box");
  const props = { borderStyle: "rounded", borderColor: theme.borderSubtle, title: " Copilot credits ", flexDirection: "column", paddingLeft: 1, paddingRight: 1 };
  for (const [k, v] of Object.entries(props)) solid.setProp(box, k, v);
  const rows = Array.from({ length: ROWS }, () => {
    const row = solid.createElement("box");
    solid.setProp(row, "flexDirection", "row");
    const texts = Array.from({ length: SEGMENTS }, () => {
      const t = solid.createElement("text");
      solid.insert(row, t);
      return t;
    });
    solid.insert(box, row);
    return { box: row, texts };
  });
  Object.assign(mounted, { solid, theme, rows });
  paint(state, mounted);
  return box;
}

// Host adapters: 1.x passes api (slots.register, api.command), 2.x passes context (ui.slot, keymap.layer).
// Both feed the same state, rendering and refresh logic; `theme` is normalised to the 1.x token names.
function start(host) {
  const state = { summary: null, loaded: false, fetchedAt: 0 };
  const mounted = {};
  let inFlight = false;

  const refresh = async () => {
    if (inFlight) return state.summary;
    inFlight = true;
    try {
      state.summary = summarize(await readQuota());
      state.loaded = true;
      state.fetchedAt = Date.now();
      paint(state, mounted);
      host.requestRender();
    } catch {
      state.summary = null;
      state.loaded = true;
      paint(state, mounted);
    } finally {
      inFlight = false;
    }
    return state.summary;
  };

  const toast = (s) =>
    host.toast(
      s
        ? { title: "Copilot credits", variant: s.level === "success" ? "info" : s.level, duration: 8000, message: toastMessage(s) }
        : { title: "Copilot credits", variant: "warning", message: "Unavailable: `gh api copilot_internal/user` failed" },
    );

  return host.solid().then((solid) => {
    if (solid) host.slot(() => render(solid, host.theme(), state, mounted));
    host.command(async () => toast(await refresh()));
    host.onIdle(() => {
      if (Date.now() - state.fetchedAt >= MIN_REFRESH_MS) refresh().catch(() => {});
    });
    refresh().then((first) => {
      if (!solid || (first && first.level !== "success")) toast(first);
    });
  });
}

const COMMAND = { title: "Copilot usage", value: "copilot-usage.show", description: "credits left", category: "Usage", slash: { name: "copilot-usage" } };
const solidModule = () => import("@opentui/solid").catch(() => null);

const plugin = {
  id: "lean-copilot-usage",
  // Plugin API: last checked on 1.19.0; the 2.x API changed it, so on 2.x this file would be a leftover, not loaded.
  tui: async (api) => {
    const offs = [];
    await start({
      solid: solidModule,
      theme: () => api.theme.current,
      requestRender: () => api.renderer.requestRender(),
      toast: (t) => api.ui.toast(t),
      slot: (fn) => api.slots.register({ order: 950, slots: { sidebar_content: fn } }),
      command: (run) => offs.push(api.command?.register(() => [{ ...COMMAND, onSelect: async (dialog) => { dialog?.clear?.(); await run(); } }])),
      onIdle: (fn) => offs.push(api.event?.on?.("session.idle", fn)),
    });
    api.lifecycle?.onDispose?.(() => offs.forEach((off) => off?.()));
  },
  // OpenCode 2.x TUI plugin (docs: https://opencode.ai/docs/build/plugins/cli): context.ui.slot, context.keymap.layer, context.ui.toast.show.
  setup: async (context) => {
    const t = context.theme ?? {};
    const offs = [];
    await start({
      solid: solidModule,
      theme: () => ({ text: t.text?.base ?? "#ffffff", textMuted: t.text?.muted ?? "#888888", borderSubtle: t.border?.base ?? "#444444", success: "#98c379", warning: "#e5c07b", error: "#e06c75" }),
      requestRender: () => {},
      toast: (m) => context.ui?.toast?.show?.(m),
      slot: (fn) => context.ui?.slot?.({ append: "sidebar.content", render: fn }),
      command: (run) => context.keymap?.layer?.(() => ({ mode: "global", commands: [{ id: COMMAND.value, title: COMMAND.title, group: COMMAND.category, palette: true, slash: COMMAND.slash, run }] })),
      // A finished turn is the 2.x idle signal (the 2.1.4 binary also names `session.idle`; not verified to fire); data.on returns an unsubscribe.
      onIdle: (fn) => offs.push(context.data?.on?.("session.execution.succeeded", fn)),
    });
    return () => offs.forEach((off) => off?.());
  },
};

// 2.x wants Plugin.define from the host; on 1.x the import fails and the plain object is used.
const host2 = await import("@opencode/plugin/tui").catch(() => null);
export default host2?.Plugin ? host2.Plugin.define(plugin) : plugin;
