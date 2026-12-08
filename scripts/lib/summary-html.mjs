// The finish-step summary page (#181, back in 2.2.0): one self-contained HTML file, inline CSS, no network and no external reference.
// Pure: lean.mjs writes it to the state dir after an install or update, opens it on a real terminal, and --uninstall removes it.
import { redactText } from './redact.mjs';

const MAX_ITEMS = 8;
const RUN = 'npx -y lean-agents@latest';

// Profile `none`: shown after an install and on the page. A model: line in agents/*.md is lost on --update, opencode.jsonc keeps it.
export const MANUAL_MODEL = {
  en: 'OpenCode profile is none: subagents use your main model until you set `model` on each subagent. Use `agents.<name>.model` in `~/.config/opencode/opencode.jsonc`; a `model:` line in `~/.config/opencode/agents/*.md` also works, but `--update` rewrites those files.',
  es: 'El perfil de OpenCode es none: los subagentes usan tu modelo principal hasta que pongas `model` en cada subagente. Usa `agents.<name>.model` en `~/.config/opencode/opencode.jsonc`; una línea `model:` en `~/.config/opencode/agents/*.md` también sirve, pero `--update` reescribe esos archivos.',
};

const TEXT = {
  en: {
    title: 'lean-agents install',
    summary: 'What was set up',
    agents: 'Agents', tools: 'Tools', files: (n) => `Files written: ${n}`, commands: 'Installed', failed: 'Failed', none: 'none',
    more: (n) => `+${n} more`,
    next: 'Next steps',
    steps: ['Restart your agents.', 'Log in to your providers in each agent.', `Run \`${RUN} --doctor\` to check the install.`],
    how: 'How to use',
    howIntro: (cheap) => `Your agent now has shared rules, ${cheap ? 'cheap ' : ''}subagents and your tools. Run with \`${RUN}\`:`,
    cmds: [['--doctor', 'check the install'], ['--update', 'update pinned tools'], ['--add-tools <list>', 'add tools'], ['--remove-tools <list>', 'remove tools'], ['--uninstall', 'undo everything']],
    updates: 'Updates',
    updatesText: 'lean-agents turns auto-update off where a tool has a setting for it (unless you pass `--auto-update off`, a value you set yourself stays); some tools have none and can update themselves. Update when you want with `--update`.',
    keptText: 'You kept auto-updates on, so versions can move on their own. `--update` applies the lean-agents pins.',
  },
  es: {
    title: 'Instalación de lean-agents',
    summary: 'Qué se configuró',
    agents: 'Agentes', tools: 'Herramientas', files: (n) => `Archivos escritos: ${n}`, commands: 'Instalado', failed: 'Falló', none: 'nada',
    more: (n) => `+${n} más`,
    next: 'Próximos pasos',
    steps: ['Reinicia tus agentes.', 'Inicia sesión con tu proveedor en cada agente.', `Ejecuta \`${RUN} --doctor\` para revisar la instalación.`],
    how: 'Cómo usarlo',
    howIntro: (cheap) => `Tu agente ya tiene reglas compartidas, subagentes${cheap ? ' baratos' : ''} y tus herramientas. Ejecuta con \`${RUN}\`:`,
    cmds: [['--doctor', 'revisa la instalación'], ['--update', 'actualiza lo fijado'], ['--add-tools <lista>', 'añade herramientas'], ['--remove-tools <lista>', 'quita herramientas'], ['--uninstall', 'deshace todo']],
    updates: 'Actualizaciones',
    updatesText: 'lean-agents apaga la actualización automática donde la herramienta tiene un ajuste para ello (salvo con `--auto-update off`, un valor que pusiste tú se conserva); algunas no lo tienen y pueden actualizarse solas. Actualiza cuando quieras con `--update`.',
    keptText: 'Dejaste las actualizaciones automáticas encendidas, así que las versiones pueden cambiar solas. `--update` aplica las versiones fijadas por lean-agents.',
  },
};

const CSS = `:root{color-scheme:light dark;--bg:#fff;--fg:#1a1a1a;--line:#c9c9c9;--code:#f1f1f1;--red:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#161616;--fg:#eee;--line:#444;--code:#262626;--red:#f2b8b5}}
body{margin:0;padding:1rem;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:46rem;margin:0 auto}
h1{font-size:1.4rem}h2{font-size:1.15rem;margin:0 0 .5rem}
section{border:1px solid var(--line);border-radius:8px;padding:.75rem 1rem;margin:1rem 0}
code{background:var(--code);border-radius:4px;padding:.1em .3em;font:.9em ui-monospace,monospace}
ul,ol{padding-left:1.25rem;margin:.25rem 0}.bad{color:var(--red);font-weight:600}`;

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// `code` spans in the strings above become <code>.
const md = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

// state: state.json after the run. Paths are redacted to ~ so the page holds no user name.
export function renderSummary({ state, version, home }) {
  const lang = TEXT[state.options?.lang] ? state.options.lang : 'en';
  const x = TEXT[lang];
  const t = (v) => esc(redactText(String(v), { home }));
  const list = (items) => {
    if (!items.length) return esc(x.none);
    const shown = items.slice(0, MAX_ITEMS).map((i) => `<code>${t(i)}</code>`).join(', ');
    return items.length > MAX_ITEMS ? `${shown} ${esc(x.more(items.length - MAX_ITEMS))}` : shown;
  };
  const cmds = state.commands ?? [];
  const agents = state.options?.agents ?? [];
  const manual = agents.includes('opencode-v2') && !state.options?.profile;
  // Cursor subagents inherit the chat model, and so do OpenCode ones without a profile.
  const cheap = !manual && !agents.includes('cursor');
  const steps = manual ? [...x.steps, MANUAL_MODEL[lang]] : x.steps;
  const rows = [
    `<li>${esc(x.agents)}: ${list(agents)}</li>`,
    `<li>${esc(x.tools)}: ${list(state.options?.tools ?? [])}</li>`,
    `<li>${esc(x.commands)}: ${list(cmds.filter((c) => c.ok).map((c) => c.desc))}</li>`,
    `<li>${esc(x.files(new Set((state.files ?? []).map((f) => f.path)).size))}</li>`,
  ];
  const bad = cmds.filter((c) => !c.ok).map((c) => c.desc);
  if (bad.length) rows.push(`<li class="bad">${esc(x.failed)}: ${list(bad)}</li>`);
  return `<!doctype html>
<!-- managed by lean-agents: rewritten after each install or update, removed by --uninstall -->
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(x.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>${esc(x.title)} ${esc(version)}</h1>
<section><h2>${esc(x.summary)}</h2><ul>${rows.join('')}</ul></section>
<section><h2>${esc(x.next)}</h2><ol>${steps.map((s) => `<li>${md(s)}</li>`).join('')}</ol></section>
<section><h2>${esc(x.how)}</h2><p>${md(x.howIntro(cheap))}</p><ul>${x.cmds.map(([c, d]) => `<li><code>${esc(c)}</code> ${esc(d)}</li>`).join('')}</ul></section>
<section><h2>${esc(x.updates)}</h2><p>${md(state.options?.keepUpdater ? x.keptText : x.updatesText)}</p></section>
</main>
</body>
</html>
`;
}

// Opens by itself, but never under CI, --json or a dry run, and never without a terminal.
export const canOpen = ({ json, dryRun, env = process.env, tty }) => !json && !dryRun && !env.CI && !!tty;

export function openArgv(platform, file) {
  if (platform === 'darwin') return ['open', file];
  if (platform === 'win32') return ['cmd', '/c', 'start', '', file];
  return ['xdg-open', file];
}
