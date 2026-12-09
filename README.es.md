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
# o, dentro de cualquier agente: /lean-update   (dry run, tabla, un sí, luego --update)
npx lean-agents@latest --uninstall   # deshace todo lo que lean-agents cambió
```

Tras cada instalación o actualización se abre en tu navegador una página de resumen corta (`summary.html` en `~/.config/lean-agents`): qué se configuró y cómo usarlo. No se abre en CI, con `--json` ni en un dry run.

Los skills `lean-update` y `setup-doctor` se instalan con cada instalación para cada agente elegido, fijados a la etiqueta del lanzamiento. `setup-doctor` lee `--doctor --json` y propone arreglos exactos; `--uninstall` elimina ambos.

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

### Reglas personales

Agrega tus propias reglas donde las lee cada agente:

- **Claude Code:** `~/.claude/CLAUDE.md` (fuera del bloque de `lean-agents`)
- **OpenCode 2.x:** `instructions` en `~/.config/opencode/opencode.jsonc`
- **VS Code Copilot:** `~/.copilot/copilot-instructions.md` (fuera del bloque de `lean-agents`)
- **Antigravity:** un archivo `.md` aparte en `~/.gemini/config/rules/`
- **Cursor:** configuración en la interfaz de Cursor (User Rules)

### Herramientas opcionales (`--tools` / `--all-tools`)

- `serena`: navegación de código por símbolos, para que los agentes lean símbolos y no archivos enteros.
- `playwright` / `playwright-extension` (opcional): automatización de navegador (ver [docs/browser-extension.md](docs/browser-extension.md)).
- `caveman`: skills de respuestas breves y comprimidas en tokens.
- `copilot-usage`: medidor de créditos de GitHub Copilot en la barra lateral de la TUI de OpenCode 2 y `/copilot-usage` (además `npx lean-agents --usage`, una llamada a `gh`, cero tokens de LLM).
- `ponytail` (experimental, sin prueba real en CI para cada agente; no entra en `--all-tools`): plugin de programación "arreglar primero" para Claude Code y OpenCode 2; `--ponytail-mode lite|full|ultra|off` fija su modo por defecto (por defecto: `lite`).
- `i-have-adhd` (experimental, sin prueba real en CI; no entra en `--all-tools`): respuestas cortas y fáciles de escanear (Claude Code, OpenCode 2, Antigravity, VS Code Copilot, Cursor); encima de Caveman en cada respuesta salvo con `--no-adhd-always`.
- `dcp`: Dynamic Context Pruning para OpenCode 2 (poda salida vieja de herramientas durante la sesión; se omite sin `opencode-v2`).
- `codeburn`: panel local de gasto de tokens, se ejecuta a demanda con `npx codeburn` (versión fijada; `--doctor` comprueba que arranca).
- `egm` (experimental, sin prueba real en CI; no entra en `--all-tools`): plugin fijado para Claude Code (Apache-2.0); la instalación en Antigravity queda como nota manual hasta poder fijarla.
- `lean-team`: skill compartido que guía a los agentes (subagentes del harness por defecto; Orca solo si lo pides) en tareas pequeñas con pruebas de comando y código de salida y una revisión del diff de alta señal; es guía para el agente, no puertas obligatorias; incluido en `--all-tools`.

### Orquestar un equipo

Elige `--tools lean-team` (o `--all-tools`) y dile al agente que iniciaste **“start as orchestrator”** o **“orchestrate this.”** Ese agente coordina a los workers: subagentes del harness por defecto; Orca es opcional y se usa solo si lo pides. Estas reglas son guía para el agente, no puertas que el instalador o CI impongan; las puertas de merge duras siguen en tus propios checks de CI requeridos. El roster está en `$XDG_CONFIG_HOME/lean-agents/team.json`, o en `~/.config/lean-agents/team.json` si `XDG_CONFIG_HOME` no está definido; cambia `orchestrator` por una entrada de `orchestratorAlternatives` y luego inicia una sesión nueva con ese agente/modelo para cambiar de orquestador. `--uninstall` elimina el roster solo si sus valores gestionados no cambiaron.

`lean-team` usa el método elefante/goldfish de [EGM de Google](https://github.com/google/elephant-goldfish-model) y la [charla de Lauren Tan](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine); sus pautas de simplicidad y cambios quirúrgicos también parafrasean las [guías de Karpathy](https://github.com/multica-ai/andrej-karpathy-skills) (sin licencia; no se copió texto).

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
| `--tools a,b` | Herramientas opcionales sobre `rtk` y `context-mode`: `serena`, `playwright`, `caveman`, `copilot-usage`, `ponytail`, `i-have-adhd`, `dcp` (solo OpenCode 2), `codeburn`, `lean-team`, `playwright-extension`, `egm` (experimental) |
| `--all-tools` / `--no-tools` | Activa todas las herramientas opcionales (salvo `playwright-extension` y las experimentales `ponytail`, `i-have-adhd`, `egm`) o ninguna |
| `--no-core` | Omite `rtk` y `context-mode`; instala solo las `--tools` indicadas |
| `--privacy standard\|strict` | Igual que `--network on` (`standard`) o `--network off` (`strict`) |
| `--network on\|off` | Preajuste de telemetría, auto-updates y otras llamadas salientes |
| `--telemetry`, `--auto-update`, `--outbound` `on\|off` | Anula una sola categoría de red. `--outbound off` también deniega las herramientas web de cada harness: Claude Code, OpenCode 2 y Antigravity CLI (denegación en la sesión principal de `read_url` y `execute_url`; su `search_web` no tiene denegación documentada y queda abierto), y el agente `debug` de VS Code Copilot, que lista sus herramientas sin web. Cursor no documenta una denegación web. Volver a activar outbound mantiene estas reglas de denegación hasta `--uninstall`. Algunos puntos solo están documentados, no probados en una sesión real: la denegación de OpenCode 2, la sesión principal de Antigravity y la lista del agente `debug` de VS Code Copilot (cada uno marcado **VERIFY** en `docs/compatibility.md`) |
| `--profile <nombre>` | Perfil de modelos para OpenCode 2 (`github-copilot` o `none`). Con `none`, pon `model` en cada subagente (`agents.<name>.model` en `~/.config/opencode/opencode.jsonc`). Cualquier otro nombre, también uno guardado al usar `--update`, termina con código 1 sin cambiar nada |
| `--lang en\|es` | Idioma de reglas y respuestas |
| `--terminal warp\|orca\|both\|none` | Integraciones de agente para una terminal que ya tienes (Orca: sus skills `orca-cli`, `orchestration` y `orca-computer-use` con `orca skills install`; versión mínima de Orca CLI **VERIFY**, opciones comprobadas en 1.4.269) |
| `--install-terminal warp\|orca\|both` | Experimental: además instala la app (macOS y Windows; versión fijada y SHA256 verificado, salvo Warp en macOS con el cask de Homebrew) y la mantiene al día con `--update` |
| `--install-harness claude,opencode-v2,antigravity` | Experimental: opta por instalar harnesses ausentes con sus pins (instalador nativo de Claude Code, zip de release de OpenCode 2 verificado con SHA256, Antigravity CLI) y configurarlos; solo los binarios que lean-agents posee se actualizan o eliminan |
| `--ponytail-mode lite\|full\|ultra\|off` | Modo por defecto de Ponytail (por defecto: `lite`). Solo se escribe con `opencode-v2`: fija `defaultMode` en `~/.config/ponytail/config.json` (`%APPDATA%\ponytail` en Windows) si aún no existe; un modo que ya elegiste se respeta |
| `--adhd-always` / `--no-adhd-always` | Cargar i-have-adhd en cada respuesta (por defecto: sí) |
| `--gh` / `--no-gh` | Instala GitHub CLI (`gh`) si falta (por defecto: sí) |
| `--bun` / `--no-bun` | Instala Bun para acelerar Context Mode (por defecto: sí) |
| `--antigravity-ide` | Opcional: instala también la app Antigravity IDE (winget `Google.AntigravityIDE` / cask de brew `antigravity-ide`). Desactivado por defecto; `--no-app` se acepta como no-op |
| `--cursor-app` | Opcional: instala la app de Cursor si falta |
| `--shell default\|git-bash` | OpenCode 2 en Windows: usa Git Bash si lo encuentra (por defecto: `git-bash`) |
| `--project <dir>` | Escribe los archivos compartidos del equipo en un repositorio (`AGENTS.md`, `.github/`, `.vscode/`, `.cursor/`) |
| `--node <versión>` | Usa esta versión de Node instalada para las herramientas de Node (mueve las existentes) |
| `--no-exec` | Solo escribe configuración; no ejecuta comandos externos |
| `--verbose` | Muestra la salida completa de cada comando |
| `--json` | Con `--dry-run`, `--doctor` o `--yes`: imprime un objeto JSON en stdout |
| `--update` | Vuelve a aplicar tus opciones y actualiza configs y pins en un comando |
| `--add-tools a,b` | `--update` que además agrega estas herramientas a tu configuración guardada |
| `--remove-tools a,b` | Deshace y quita herramientas opcionales específicas sin desinstalar todo |
| `--remove-agents a,b` | Deshace y quita los archivos y comandos de agentes específicos; lo que otro agente aún usa se queda |
| `--uninstall` | Deshace cada edición de archivo y comando que aplicó lean-agents |
| `--doctor` | Revisa la instalación, informa los harnesses, shims rotos en Windows, plugins 1.x sobrantes y drift de pins |
| `--no-mcp` | Con `--doctor`: no ejecuta `mcp list` ni `opencode debug config` (ambos arrancan tus servidores MCP) ni `npx codeburn`; esas filas dicen skipped |
| `--custom-file <ruta>` | Servidores MCP de equipo o propios para todos los agentes, desde un archivo JSON (por defecto: `~/.config/lean-agents/custom.json`, opcional). Cada entrada es `name`, `command`, `args`, `env`; escribe los secretos como `${VAR}`: lean-agents pasa el nombre y nunca lee el valor |
| `--usage` | Imprime los créditos restantes de GitHub Copilot (una llamada `gh`, sin usar el modelo) |
| `--version` | Imprime la versión de lean-agents |
| `--home <dir>` | Usa otra carpeta como home (útil para probar sin riesgo) |

## Servidores MCP propios

Pon los servidores del equipo en `~/.config/lean-agents/custom.json` (bajo `$XDG_CONFIG_HOME/lean-agents/` si defines esa variable), o pasa `--custom-file <ruta>`. El archivo es un objeto con un array `servers`, no un array suelto ni un mapa `mcpServers`:

```json
{
  "servers": [
    { "name": "zephyr", "command": "zephyr-mcp", "args": ["--stdio"], "env": { "ZEPHYR_TOKEN": "${ZEPHYR_TOKEN}" } }
  ]
}
```

`name` y `command` son obligatorios; `args` (textos) y `env` (objeto) son opcionales. Cada valor de `env` debe ser una referencia `${VAR}` (`"TOKEN": "${CONFLUENCE_TOKEN}"`: el servidor lee `TOKEN`, tu shell tiene `CONFLUENCE_TOKEN`); un valor literal se rechaza, así el secreto queda en tu entorno y nunca se escribe en la configuración de un cliente ni se imprime. Los nombres empiezan con letra o dígito, las claves de `env` son estilo shell (`TOKEN_2`, `_TOKEN`). `serena`, `playwright`, `playwright-extension` y `context-mode` están reservados. Si falta el archivo por defecto no pasa nada; uno inválido detiene la ejecución antes de escribir nada.

Cada servidor llega a cada agente en su propio formato: `claude mcp add-json` en ámbito de usuario (Claude guarda los servidores de usuario en `~/.claude.json`, que lean-agents nunca edita), `mcp.servers` con `{env:VAR}` (OpenCode 2), `mcp_config.json` con `${VAR}` (Antigravity), y el `mcp.json` de VS Code (`${env:VAR}`) más el `mcp-config.json` del harness de Copilot (`${VAR}`). `--update` actualiza las entradas que escribió lean-agents; una entrada tuya con el mismo nombre se queda. `--uninstall` borra solo las entradas de lean-agents, y `--doctor` nombra cada servidor declarado por agente.

El mismo archivo admite un array `skills` junto a `servers` (puede faltar cualquiera de los dos), para skills de un repo de GitHub: `source` es `owner/repo#ref` (la ref es obligatoria: `skills add` ignora `@tag`) y `skill` es el nombre de la carpeta de la skill. lean-agents instala cada una con el mismo Skills CLI fijado que usa para las suyas, una vez por cada agente seleccionado, y `--uninstall` y `--remove-agents` la deshacen por agente. Un nombre que lean-agents ya instala (`lean-team`, `lean-update`, `setup-doctor`, las skills de Caveman y de i-have-adhd, las de Orca) se rechaza, igual que un nombre o un `owner/repo/ref` que sea una ruta o un flag (`..`, `./acme`, `-a/repo`, `#../v1`); los nombres se comparan sin distinguir mayúsculas, igual que la carpeta.

```json
{
  "servers": [
    { "name": "zephyr", "command": "zephyr-mcp", "args": ["--stdio"], "env": { "ZEPHYR_TOKEN": "${ZEPHYR_TOKEN}" } }
  ],
  "skills": [
    { "source": "acme/agent-skills#v1.2.0", "skill": "deploy-helper" }
  ]
}
```

`--doctor` lista las skills propias que instaló, sin llamadas de red.

## En una PC de trabajo: proxy y privacidad

- **Revisa primero:** [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) y [docs/privacy.md](docs/privacy.md).
- **Proxy y CA corporativa:** define `HTTPS_PROXY`, `NO_PROXY` y `NODE_EXTRA_CA_CERTS` en tu shell antes de ejecutar; nunca se escriben en disco.
- **Sin administrador:** todos los cambios viven en tu perfil de usuario y `--uninstall` los revierte limpiamente.
- **Versiones fijadas y auto-updates:** los paquetes MCP y skills están fijados en [core/pins.json](core/pins.json). En una PC de trabajo, el preajuste restringido (`--network off` / `--privacy strict`, o `--auto-update off`) escribe `DISABLE_AUTOUPDATER=1` en Claude Code y `update: "disable"` en OpenCode 2 sin tocar un binario gestionado por la organización, para que las versiones cambien solo con lanzamientos de `lean-agents`. En una PC personal, el preajuste **All on** (`--network on` / `--privacy standard`, el valor por defecto con `--yes`) deja activos los actualizadores propios de cada herramienta (y quita `DISABLE_AUTOUPDATER` o `update: "disable"` en una nueva ejecución si los escribió `lean-agents`, respetando cualquier valor que hayas puesto tú), y `--update` nunca baja de versión un harness que se actualizó solo.

## Benchmark

Medido en **OpenCode v2.2.7** (`openrouter/deepseek/deepseek-v4.1-flash-1017`, 3 repeticiones, 100% de éxito, [ejecución CI #46174104167](https://github.com/estebanmr99/lean-agents/actions/runs/46174104167)):

- **Costo fijo (`task0`, respuesta de una palabra):** `+1,356` tokens de entrada (5,911 → 7,267) por las reglas y esquemas de Context Mode.
- **Depuración con salida grande (`task8`, log de 5,000 líneas):** **-71.6% tokens de entrada** (32,436 → 9,221).
- **Total en la suite `--quick` de 4 tareas:** **-35.3% tokens de entrada** (54,497 → 35,259).
- **Reglas A/B (`lean` vs `lean-full`):** ambas ejecuciones dieron 100% / 100% de éxito por tarea y el veredicto calculado por código **keep compressed** ([ejecución #46220576246](https://github.com/estebanmr99/lean-agents/actions/runs/46220576246): `lean-full` +3.7% tokens de prompt; [ejecución #46301489958](https://github.com/estebanmr99/lean-agents/actions/runs/46301489958): +1.1%). Vista previa sin clave — macOS: `node tests/bench-savings.mjs --home "$(mktemp -d)" --preset rules-ab`; Windows (PowerShell): `node tests/bench-savings.mjs --home (New-Item -ItemType Directory -Path "$env:TEMP\lean-bench").FullName --preset rules-ab`.

Tabla completa, gráfica y JSON sin editar: [docs/benchmark.md](docs/benchmark.md).

## Seguimiento de harnesses

`--doctor` informa versiones, rutas, fuentes y propiedad detectadas; el estado registra esas observaciones durante la instalación/actualización. Los harnesses existentes siguen siendo tuyos. `--update` nunca actualiza un harness que instalaste tú, y `--uninstall` elimina solo binarios instalados por lean-agents con `--install-harness`.

## Fuera de alcance / No soportado

Para mantener `lean-agents` simple, predecible y confiable, lo siguiente está fuera de alcance a propósito:

- **Linux:** el soporte oficial y CI cubren solo **macOS y Windows**. Linux queda sin soporte / solo comunidad.
- **OpenCode 1.x y migración 1.x→2.x:** solo OpenCode 2.x. No se soportan esquemas 1.x ni herramientas de migración automática.
- **GitHub Copilot CLI:** usa **VS Code Copilot** (`vscode-copilot`), **OpenCode 2** con el perfil `github-copilot`, o el modo equipo `--project`. Ten en cuenta que `copilot` en `PATH` puede ser el shim de VS Code / VS Code Insiders, y `~/.copilot` se comparte con VS Code Copilot (instrucciones, agentes, plugins, `mcp-oauth`): `lean-agents` solo escribe su bloque marcado en `~/.copilot/copilot-instructions.md`, sus archivos `agents/*.agent.md` y sus skills ahí, y `--uninstall` solo elimina lo que escribió `lean-agents`.
- **Plugins de nicho o alto mantenimiento:** Oh My OpenAgent, Graphify, GSD Core, AutoSkills y proxies MCP propios.
- **Adopción de máquinas manuales o migración entre harnesses (`--adopt`, `--migrate`, `--everything`):** `lean-agents` solo gestiona lo que escribe y nunca pisa tus claves.

## Seguridad

- Respalda cada archivo que `lean-agents` edita directamente antes de modificarlo; `--uninstall` restaura los archivos sin cambios y quita solo las claves gestionadas de los editados. Los archivos que modifican CLIs externos que invoca `lean-agents` **no** los respalda `lean-agents` (aunque `--uninstall` ejecuta el comando de desinstalación de cada herramienta):
  - `rtk init`: `~/.claude/hooks/rtk-rewrite.sh` (y la entrada del hook en `~/.claude/settings.json`), `~/.config/opencode/plugins/rtk.ts`, `~/.gemini/config/plugins/rtk/`, `~/.cursor/hooks.json`
  - Skills CLI (`npx skills add`): `~/.agents/skills/`, `~/.claude/skills/`, `~/.gemini/config/skills/`, `~/.copilot/skills/`, `~/.cursor/skills/`
  - `claude plugin`: `~/.claude/plugins/` (y entradas de plugin en `~/.claude/settings.json`)
  - `claude mcp add`: `~/.claude.json`
- Nunca sobrescribe tu `AGENTS.md` ni tu `CLAUDE.md` — agrega un bloque marcado o un import `@`.
- Nunca pide, lee ni guarda claves de API ni tokens.

## Créditos

[EGM de Google](https://github.com/google/elephant-goldfish-model) (Apache-2.0), la [charla de Lauren Tan](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine) y las [guías de Karpathy](https://github.com/multica-ai/andrej-karpathy-skills) (fuente sin licencia; principios parafraseados, sin copiar texto).

## Licencia

[MIT](LICENSE). Ver [CONTRIBUTING.md](CONTRIBUTING.md) y [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
