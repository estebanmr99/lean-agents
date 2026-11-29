<div align="center">

<img src="docs/assets/banner-es.svg" alt="lean-agents: tu agente rinde tanto como su configuración" width="640">

# lean-agents

**Tu agente rinde tanto como su configuración. lean-agents se encarga de la configuración.**

[![npm](https://img.shields.io/npm/v/lean-agents.svg)](https://www.npmjs.com/package/lean-agents) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![CI](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml) [![Secret scan](https://github.com/estebanmr99/lean-agents/actions/workflows/secret-scan.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/secret-scan.yml) ![GitHub stars](https://img.shields.io/github/stars/estebanmr99/lean-agents?style=social)

[Read in English](README.md)

</div>

Una configuración enfocada y eficiente en tokens para **macOS y Windows**: un comando instala reglas compartidas, subagentes económicos por defecto y herramientas de ahorro de tokens (RTK, Context Mode, Serena, Playwright, `copilot-usage`) en **Claude Code**, **OpenCode 2.x**, **Antigravity**, **VS Code Copilot** y **Cursor** — sin sobrescribir tus archivos y con `--uninstall` limpio.

**Para quién es:** desarrolladores individuales · equipos ([guía de despliegue](docs/team-rollout.es.md), `--project`) · PCs de trabajo detrás de un proxy ([detalles](#en-una-pc-de-trabajo-proxy-y-privacidad)).

Necesitas Node.js 22.20+ (Node.js 24.15+ para Context Mode 2). `--dry-run` lista cada archivo y comando sin cambiar nada:

```bash
npx lean-agents@latest --dry-run
```

PowerShell usa el mismo comando. ¿Aún no tienes Node.js? Ve [Bootstraps](#bootstraps).

## Agentes compatibles (macOS y Windows)

| Agente | Nivel | macOS | Windows | Reglas | Subagentes | Herramientas MCP | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Claude Code** | Tier 1 | ✅ | ✅ | ✅ | ✅ | ✅ | Plugin + hook RTK + subagentes por nivel |
| **OpenCode 2.x** | Tier 1 | ✅ | ✅ | ✅ | ✅ | ✅ | Context Mode con `node.exe` directo en Windows, `shell` Git Bash, plugin RTK, medidor TUI `copilot-usage` |
| **Antigravity (CLI e IDE)** | Tier 2 | ✅ | ✅ | ⚠️ | ✅ | ✅ | Reglas, subagentes, MCP y RTK compartidos en `~/.gemini/config` |
| **VS Code Copilot** | Tier 2 | ✅ | ✅ | ✅ | ✅ | ✅ | `mcp.json` de usuario, reglas/subagentes en `~/.copilot`, modo equipo `--project` |
| **Cursor** | Tier 2 | ✅ | ✅ | ➖ (`--project`) | ✅ | ✅ | `~/.cursor/mcp.json`, subagentes, hook RTK |

Detalles y fechas de verificación: [docs/compatibility.md](docs/compatibility.md).

## Inicio rápido

```bash
npx lean-agents@latest --dry-run     # vista previa de archivos y comandos; no cambia nada
npx lean-agents@latest               # aplica tras tu confirmación
npx lean-agents@latest --doctor      # revisa salud de configuración, MCPs y versiones
npx lean-agents@latest --update      # actualiza reglas, configs y pins en un solo comando
npx lean-agents@latest --uninstall   # deshace todo lo que lean-agents cambió
```

<img src="docs/assets/demo-dry-run.gif" alt="Vista previa: lean-agents muestra cada archivo y comando sin cambiar nada" width="720">

<img src="docs/assets/demo-uninstall.gif" alt="Desinstalación: lean-agents revierte todo lo que cambió" width="720">

Usa `--lang es` para reglas y respuestas en español.

### Ejemplos comunes

```bash
# OpenCode 2 con modelos de GitHub Copilot + Serena + medidor de créditos Copilot
npx lean-agents@latest --agents opencode-v2 --profile github-copilot --tools serena,copilot-usage

# PC de trabajo detrás de un proxy (sin telemetría, auto-updates ni compartir sesiones)
npx lean-agents@latest --privacy strict --agents opencode-v2,vscode-copilot

# Agregar o quitar una herramienta después
npx lean-agents@latest --add-tools serena,caveman
npx lean-agents@latest --remove-tools caveman

# Modo equipo en un repositorio (AGENTS.md, .github/, .vscode/, .cursor/)
npx lean-agents@latest --project . --tools serena
```

<img src="docs/assets/demo-team.gif" alt="Modo equipo (--project): lean-agents configura AGENTS.md y la configuración del repositorio" width="720">

### Bootstraps (si aún no tienes Node.js)

Ambos scripts verifican los checksums contra `SHA256SUMS` antes de ejecutarse:

```bash
# macOS / Git Bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --dry-run
```

```powershell
# Windows PowerShell 5.1 / 7 (sin permisos de administrador)
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -DryRun
```

## Todas las opciones

Cada opción de `--help` (en PowerShell las opciones comunes también funcionan en PascalCase como `-DryRun`, `-Agents`, `-Tools`, `-Profile`):

| Opción | Qué hace |
| --- | --- |
| `--dry-run` | Muestra cada cambio de archivo y comando; no cambia nada |
| `--yes` | Acepta los valores por defecto sin preguntar |
| `--agents a,b` | Agentes a configurar: `claude`, `opencode-v2`, `antigravity`, `vscode-copilot`, `cursor` (por defecto: los detectados) |
| `--tools a,b` | Herramientas opcionales sobre `rtk` y `context-mode`: `serena`, `playwright`, `caveman`, `copilot-usage`, `playwright-extension` |
| `--all-tools` / `--no-tools` | Activa todas las herramientas opcionales (salvo `playwright-extension`) o ninguna |
| `--no-core` | Omite `rtk` y `context-mode`; instala solo las `--tools` indicadas |
| `--privacy standard\|strict` | Igual que `--network on` (`standard`) o `--network off` (`strict`) |
| `--network on\|off` | Preajuste de telemetría, auto-updates y otras llamadas salientes |
| `--telemetry`, `--auto-update`, `--outbound` `on\|off` | Anula una sola categoría de red |
| `--profile <nombre>` | Perfil de modelos para OpenCode 2 (`github-copilot`, `vertex-gemini`, `anthropic-api`, `opencode-go`, `openai-api`, `none`) |
| `--lang en\|es` | Idioma de reglas y respuestas |
| `--terminal warp\|orca\|both\|none` | Integraciones de agente para una terminal que ya tienes |
| `--gh` / `--no-gh` | Instala GitHub CLI (`gh`) si falta (por defecto: sí) |
| `--bun` / `--no-bun` | Instala Bun para acelerar Context Mode (por defecto: sí) |
| `--no-app` | Omite la instalación de la app de Antigravity |
| `--cursor-app` | Opcional: instala la app de Cursor si falta |
| `--shell default\|git-bash` | OpenCode 2 en Windows: usa Git Bash si lo encuentra (por defecto: `git-bash`) |
| `--project <dir>` | Escribe los archivos compartidos del equipo en un repositorio (`AGENTS.md`, `.github/`, `.vscode/`, `.cursor/`) |
| `--no-exec` | Solo escribe configuración; no ejecuta comandos externos |
| `--verbose` | Muestra la salida completa de cada comando |
| `--json` | Con `--dry-run`, `--doctor` o `--yes`: imprime un objeto JSON en stdout |
| `--update` | Vuelve a aplicar tus opciones y actualiza configs y pins en un comando |
| `--add-tools a,b` | `--update` que además agrega estas herramientas a tu configuración guardada |
| `--remove-tools a,b` | Deshace y quita herramientas opcionales específicas sin desinstalar todo |
| `--uninstall` | Deshace cada edición de archivo y comando que aplicó lean-agents |
| `--doctor` | Revisa la instalación, shims rotos en Windows, plugins 1.x sobrantes y drift de pins |
| `--usage` | Imprime los créditos restantes de GitHub Copilot (una llamada `gh`, sin usar el modelo) |
| `--version` | Imprime la versión de lean-agents |
| `--home <dir>` | Usa otra carpeta como home (útil para probar sin riesgo) |

## En una PC de trabajo: proxy y privacidad

- **Revisa primero:** [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) y [docs/privacy.md](docs/privacy.md).
- **Proxy y CA corporativa:** define `HTTPS_PROXY`, `NO_PROXY` y `NODE_EXTRA_CA_CERTS` en tu shell antes de ejecutar; nunca se escriben en disco.
- **Sin administrador:** todos los cambios viven en tu perfil de usuario y `--uninstall` los revierte limpiamente.
- **Versiones fijadas:** los paquetes MCP y skills están fijados en [core/pins.json](core/pins.json).

## Benchmark

Medido en **OpenCode v2.2.7** (`openrouter/deepseek/deepseek-v4.1-flash-1017`, 3 repeticiones, 100% de éxito, [ejecución CI #46174104167](https://github.com/estebanmr99/lean-agents/actions/runs/46174104167)):

- **Costo fijo (`task0`, respuesta de una palabra):** `+1,356` tokens de entrada (5,911 → 7,267) por las reglas y esquemas de Context Mode.
- **Depuración con salida grande (`task8`, log de 5,000 líneas):** **-71.6% tokens de entrada** (32,436 → 9,221).
- **Total en la suite `--quick` de 4 tareas:** **-35.3% tokens de entrada** (54,497 → 35,259).
- **Reglas A/B (`lean` vs `lean-full`):** ambas ejecuciones dieron 100% / 100% de éxito por tarea y el veredicto calculado por código **keep compressed** ([ejecución #46220576246](https://github.com/estebanmr99/lean-agents/actions/runs/46220576246): `lean-full` +3.7% tokens de prompt; [ejecución #46301489958](https://github.com/estebanmr99/lean-agents/actions/runs/46301489958): +1.1%). Vista previa sin clave — macOS: `node tests/bench-savings.mjs --home "$(mktemp -d)" --preset rules-ab`; Windows (PowerShell): `node tests/bench-savings.mjs --home (New-Item -ItemType Directory -Path "$env:TEMP\lean-bench").FullName --preset rules-ab`.

Tabla completa, gráfica y JSON sin editar: [docs/benchmark.md](docs/benchmark.md).

## Fuera de alcance / No soportado

Para mantener `lean-agents` simple, predecible y confiable, lo siguiente está fuera de alcance a propósito:

- **Linux:** el soporte oficial y CI cubren solo **macOS y Windows**. Linux queda sin soporte / solo comunidad.
- **OpenCode 1.x y migración 1.x→2.x:** solo OpenCode 2.x. No se soportan esquemas 1.x ni herramientas de migración automática.
- **GitHub Copilot CLI:** usa **VS Code Copilot** (`vscode-copilot`), **OpenCode 2** con el perfil `github-copilot`, o el modo equipo `--project`.
- **Instalación/actualización de binarios de agentes o apps de terminal:** instala Claude Code, OpenCode 2, Orca o Warp por tu cuenta; `lean-agents` los configura y actualiza sus propias reglas, skills y pins con `--update`.
- **Plugins de nicho o alto mantenimiento:** Oh My OpenAgent, Graphify, GSD Core, DCP, Ponytail, `i-have-adhd`, Codeburn, AutoSkills y proxies MCP propios.
- **Adopción de máquinas manuales o migración entre harnesses (`--adopt`, `--migrate`, `--everything`):** `lean-agents` solo gestiona lo que escribe y nunca pisa tus claves.

## Licencia

[MIT](LICENSE). Ver [CONTRIBUTING.md](CONTRIBUTING.md) y [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
