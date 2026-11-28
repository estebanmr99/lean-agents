<div align="center">

<img src="docs/assets/banner-es.svg" alt="lean-agents: tu agente rinde tanto como su configuración" width="640">

# lean-agents

**Tu agente rinde tanto como su configuración. lean-agents se encarga de la configuración.**

[![npm](https://img.shields.io/npm/v/lean-agents.svg)](https://www.npmjs.com/package/lean-agents) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![CI](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/ci.yml) [![CodeQL](https://github.com/estebanmr99/lean-agents/actions/workflows/codeql.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/codeql.yml) [![OpenSSF Scorecard](https://github.com/estebanmr99/lean-agents/actions/workflows/scorecard.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/scorecard.yml) [![Secret scan](https://github.com/estebanmr99/lean-agents/actions/workflows/secret-scan.yml/badge.svg)](https://github.com/estebanmr99/lean-agents/actions/workflows/secret-scan.yml) ![GitHub stars](https://img.shields.io/github/stars/estebanmr99/lean-agents?style=social)

[Read in English](README.md)

</div>

Una configuración de código asistido por IA entre agentes y eficiente en tokens: un comando instala reglas compartidas, subagentes económicos por defecto y herramientas MCP para ahorrar tokens en Claude Code, OpenCode (1.x y 2.x), GitHub Copilot CLI, Antigravity CLI, VS Code Copilot y Cursor en macOS, Linux y Windows.

**Para quién es:** desarrolladores solos · equipos ([guía de despliegue](docs/team-rollout.es.md), `--project`) · PCs de trabajo detrás de un proxy ([detalles](#en-una-pc-de-trabajo-proxy-red-y-revisión-de-seguridad)).

Necesitas Node.js 22.20+ y git. `--dry-run` lista cada archivo y comando; nada cambia:

```bash
npx lean-agents@latest --dry-run
```

PowerShell usa el mismo comando. ¿Máquina nueva? Ve [Mac o PC con Windows nuevos](#mac-o-pc-con-windows-nuevos---everything). ¿Aún no tienes Node.js? Ve [Alternativa: bootstraps](#alternativa-bootstraps). Opciones y fijar una versión: [Inicio rápido](#inicio-rápido).

**Qué cambia en tu máquina:** reglas (`AGENTS.md`), subagentes, RTK y herramientas MCP (Context Mode, más Serena y Playwright opcionales). Cada cambio queda registrado y se revierte limpiamente con `npx lean-agents@latest --uninstall`.

[Referencia completa](#detalles)

<!-- details -->
## Detalles

lean-agents funciona con Claude Code, OpenCode 1.x y 2.x, GitHub Copilot CLI, Antigravity CLI, VS Code Copilot y Cursor en macOS, Linux y Windows.

**Contenido**

- [Agentes compatibles](#agentes-compatibles) · [Demo: OpenCode con modelos de GitHub Copilot](#demo-opencode-con-modelos-de-github-copilot)
- [Inicio rápido](#inicio-rápido)
- [Por qué](#por-qué) · [Qué incluye](#qué-incluye)
- [Warp y Orca](#warp-y-orca) · [Navegador con tu sesión](#navegador-con-tu-sesión-opcional) · [VS Code Copilot y Cursor](#vs-code-copilot-y-cursor)
- [Modo equipo](#modo-equipo---project) ([guía de despliegue](docs/team-rollout.es.md)) · [Migrar](#migrar-desde-otra-herramienta---migrate) · [Sesiones de agentes en paralelo](#sesiones-de-agentes-en-paralelo) · [Claude a través de GitHub Copilot](#claude-a-través-de-github-copilot)
- [Niveles de instalación](#niveles-de-instalación) · [En una PC de trabajo](#en-una-pc-de-trabajo-proxy-red-y-revisión-de-seguridad) · [Modelos siempre al día](#modelos-siempre-al-día)
- [Seguridad](#seguridad) · [Créditos](#créditos) · [Hoja de ruta](#hoja-de-ruta) · [Contribuir](#contribuir) · [Licencia](#licencia)

## Agentes compatibles

| Agente | macOS | Linux | Windows | Reglas | Subagentes | Herramientas MCP | Job de CI con binario real |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | `real-claude` |
| OpenCode 1.x | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | `real-opencode-v1`, `real-windows`, `real-opencode-shell` |
| OpenCode 2.x | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | `real-opencode`, `real-opencode-shell`, `real-windows` |
| Copilot CLI | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | `real-copilot`, `real-copilot-windows` |
| Antigravity CLI | ✅ | ✅ | ✅ | ⚠️ | ✅ | ✅ | `real-antigravity`, `real-antigravity-windows` |
| VS Code Copilot | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ | `real-vscode` |
| Cursor | ✅ | ✅ | ✅ | ➖ (solo con `--project`) | ⚠️ | ✅ | `real-cursor`, `real-cursor-windows` |

En Windows, los agentes funcionan mejor con Git Bash instalado (RTK y los comandos estilo bash lo necesitan); el resumen de la instalación y `--doctor` te dicen qué shell se encontró y qué hacer si falta. Para OpenCode, lean-agents también pone su clave `shell` en Git Bash cuando lo encuentra, así la herramienta bash corre ahí por defecto (`--shell default` lo desactiva; un `shell` que ya hayas puesto se conserva).

✅ un job de CI ejecuta el binario real en ese sistema (columnas de sistema) o lean-agents lo escribe (columnas de función) · ⚠️ escrito, carga sin comprobar · ➖ no disponible · VERIFY aún sin comprobar. Archivos por agente y fechas de verificación: [docs/compatibility.md](docs/compatibility.md).

Lo que escribe tu agente depende de lo que le das: tu prompt y la configuración que lo rodea. Reglas. Subagentes baratos para lo aburrido. Herramientas que ahorran tokens. La privacidad que tú elegiste.

No tendrías que perfeccionar cada prompt. lean-agents deja el resto listo, una sola vez, sobre los agentes que ya usas.

### Pega esto en tu agente

Te pregunta cada decisión, muestra una vista previa y espera tu visto bueno.

```text
Instala lean-agents por mí desde https://github.com/estebanmr99/lean-agents.
Sigue docs/install-with-an-agent.md de ese repo. Pregunta antes de cada cambio.
Nunca leas, muestres ni guardes mis claves o tokens, y nunca corras gh auth login por mí.
Si no puedes ejecutar comandos de terminal, imprímelos para que los ejecute yo.
```

### O ejecútalo tú

Necesitas Node.js 22.20+ y git. `--dry-run` lista cada archivo y comando; nada cambia:

```bash
npx lean-agents@latest --dry-run
```

PowerShell usa el mismo comando. ¿Máquina nueva? Ve [Mac o PC con Windows nuevos](#mac-o-pc-con-windows-nuevos---everything). ¿Aún no tienes Node.js? Ve [Alternativa: bootstraps](#alternativa-bootstraps). Opciones y fijar una versión: [Inicio rápido](#inicio-rápido).

### Novedades

Lee las [notas del último release](https://github.com/estebanmr99/lean-agents/releases/latest) y el [CHANGELOG](CHANGELOG.md). ¿Ya lo tienes instalado? Pega esto para actualizar; también sirve para una instalación hecha a mano:

```text
Actualiza lean-agents por mí desde https://github.com/estebanmr99/lean-agents.
Usa el skill lean-update, o sigue docs/install-with-an-agent.md "Update with an agent". Muéstrame primero una tabla y pregunta antes de cada cambio.
Nunca leas, muestres ni guardes mis claves o tokens.
```

<div align="center">

<img src="docs/assets/agents.svg" alt="Funciona con Claude Code, OpenCode, Copilot CLI, Antigravity CLI, VS Code Copilot y Cursor" width="520">

<img src="docs/assets/demo.gif" alt="install.sh --dry-run lista cada archivo y comando que cambiaría" width="720">

</div>

### Cómo ejecutar /lean-update en cada agente

| Agente | Comando | De dónde viene |
| --- | --- | --- |
| Claude Code, Cursor, Antigravity | `/lean-update` | la skill `lean-update` |
| Copilot CLI | escribe `/lean-update` en tu prompt | la skill `lean-update` (lista del menú `/` **VERIFY**) |
| OpenCode 1.x y 2.x | `/lean-update` | `~/.config/opencode/commands/lean-update.md` (lo escribe lean-agents; allí las skills no son comandos) |
| VS Code Copilot | pide «lean-update» en el chat | skill; aún no se escribe un archivo de prompt (carpeta **VERIFY**) |

`--doctor` muestra una fila `lean-update command` por agente.

## De un vistazo

- **Reglas:** un único conjunto corto de reglas globales, generado para cada agente.
- **Subagentes baratos:** exploración, investigación y revisión corren en el nivel de modelo más barato que sirva.
- **Herramientas que ahorran contexto:** RTK, Context Mode, Serena y Playwright MCP.
- **Presets de privacidad:** `--privacy strict` u `off` para telemetría, actualizaciones y llamadas salientes.

```mermaid
flowchart LR
  A["Tus agentes<br>Claude Code, OpenCode, Copilot CLI,<br>Antigravity, VS Code, Cursor"] --> L["lean-agents"]
  L --> R["Reglas"]
  L --> S["Subagentes baratos"]
  L --> M["Herramientas MCP"]
```

## Demo: OpenCode con modelos de GitHub Copilot

1. Instala OpenCode. macOS, Linux o Git Bash:
   ```bash
   curl -fsSL https://opencode.ai/v2/install | bash
   ```
   Windows PowerShell (el script oficial corre con Git Bash y solo edita `~/.bashrc`, así que esto agrega la carpeta al PATH de tu usuario; abre una terminal nueva después):
   ```powershell
   curl.exe -fsSL https://opencode.ai/v2/install -o "$env:TEMP\opencode-install.sh"
   & "$env:ProgramFiles\Git\bin\bash.exe" -l (($env:TEMP -replace '\\','/') + '/opencode-install.sh') --no-modify-path
   $bin = "$HOME\.opencode\bin"; $u = [Environment]::GetEnvironmentVariable('Path','User')
   if (($u -split ';') -notcontains $bin) { [Environment]::SetEnvironmentVariable('Path', "$u;$bin", 'User') }
   opencode --version
   ```
2. Mira qué cambiaría lean-agents (`--yes` acepta los valores por defecto, así la vista previa no pregunta). macOS, Linux o Git Bash:
   ```bash
   curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --agents opencode-v2 --profile github-copilot --dry-run --yes
   ```
   Windows PowerShell:
   ```powershell
   & ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -Agents opencode-v2 -Profile github-copilot -DryRun -Yes
   ```
3. Corre lo mismo sin el dry run; en una terminal te hace las preguntas que saltaste con `--yes`. macOS, Linux o Git Bash:
   ```bash
   curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --agents opencode-v2 --profile github-copilot
   ```
   Windows PowerShell:
   ```powershell
   & ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -Agents opencode-v2 -Profile github-copilot
   ```
4. Abre `opencode`, ejecuta `/connect`, elige GitHub Copilot e inicia sesión con tu cuenta de GitHub (necesita un plan de Copilot). lean-agents nunca maneja el inicio de sesión.
   - Los subagentes usan el perfil `github-copilot`: `fast` = claude-haiku-5.5, `balanced` = claude-sonnet-5.5, `strong` = claude-opus-5.5.
   - No se usan modelos gratuitos de OpenCode.
5. Revisa el resultado:
   ```bash
   npx lean-agents@latest --doctor
   ```

Las demos para Claude Desktop y Cursor vienen después.

## Inicio rápido

Necesitas Node.js 22.20+ y git (Context Mode 2 y GSD Core necesitan Node.js 24, ver el punto de Node.js 24 más abajo). Los comandos ejecutan el último release desde [npm](https://www.npmjs.com/package/lean-agents):

```bash
npx lean-agents@latest --dry-run     # cada archivo y comando; no cambia nada
npx lean-agents@latest               # la instalación real, tras tu OK
npx lean-agents@latest --doctor      # revisa la instalación
npx lean-agents@latest --update      # vuelve a aplicar con tus opciones guardadas
npx lean-agents@latest --uninstall   # deshace todo lo que lean-agents cambió
```

Los prompts para el agente tienen [una guía](docs/install-with-an-agent.md) con los pasos y la salida `--json`; [los pasos de actualización](docs/install-with-an-agent.md#update-with-an-agent) funcionan también sin el skill `lean-update`. El skill planifica con `--update --dry-run`, pregunta, aplica y revisa con `--doctor`. ¿Tienes VS Code con Copilot en modo agente en un PC de trabajo? Ejecuta una vez la [lista de comprobación](docs/vscode-agent-checklist.md) (en inglés).

Usa `--lang es` para que las reglas y las respuestas queden en español.

Empieza siempre con `--dry-run`: muestra cada archivo y comando antes de cambiar nada. Luego córrelo otra vez sin `--dry-run`; te pregunta qué agentes, herramientas, nivel de privacidad, idioma y perfil de modelos quieres.

- Opciones útiles: `--all-tools`, `--privacy strict`, `--lang es`, `--profile vertex-gemini`, `--update`, `--uninstall`, `--doctor`, `--preflight` (revisión de solo lectura de copias viejas o duplicadas de las herramientas, herramientas bajo varios Node de nvm, una terminal abierta antes de un cambio de PATH, poco disco para el respaldo de OpenCode 1.x, un OpenCode en ejecución, y los nombres de servidores MCP de OpenCode (los tuyos salen enmascarados como <user-mcp-N>); sale con 1 si algo bloquea la instalación), `--verbose` (muestra la salida de cada comando; por defecto cada paso es una línea y la salida va a un registro en `~/.config/lean-agents/logs/`; el registro puede contener salida de las herramientas, mantenlo privado), `--json` (con `--dry-run`, `--doctor` o `--adopt`, para agentes) (`--help` las lista todas).
- `--adopt`: lista lo que ya tiene una máquina armada a mano (servidores MCP, hooks y plugins de Claude, plugins de OpenCode, skills, copias npm bajo cada Node de nvm, cada paquete npm global bajo cada Node de nvm con el Node activo y marcas para un paquete que solo está en otro Node, aparece en dos versiones o no cumple su propio `engines.node`, número de sesiones de OpenCode), marca cada elemento como managed, user, stale, duplicate, drift o wrong-node e imprime la acción prevista. Las líneas de limpieza de paquetes globales solo se imprimen, nunca se ejecutan; la forma del JSON está en [docs/adopt-json.md](docs/adopt-json.md). Solo, no cambia nada; nunca lee valores de env ni de cabeceras. `--adopt --yes` aplica el plan: copia cada archivo que edita a `~/.config/lean-agents/adopt-<hora>/` (solo para ti), registra los MCP administrados como `<Node de la herramienta> <entrada>`, comprueba que cada uno responde a `initialize` y que tus archivos y el número de sesiones de OpenCode no cambian, ejecuta `--doctor` y se deshace solo si algo falla. Quitar una copia npm vieja, una carpeta de skill duplicada o un parche hecho a mano pide confirmación (un menú en terminal, `--confirm-removals` sin terminal); si no, se listan y se dejan. `--keep-backup` conserva la copia tras una ejecución correcta; `--adopt --undo` restaura cada archivo editado byte a byte desde ella.
- `--upgrade-agent opencode`: simulacro para pasar OpenCode 1.x a 2.x. Ordena tu configuración 1.x en gestionada (lean-agents la reinstala), traducible (una clave 1.x verificada tiene clave 2.x: `agent` a `agents`, `mcp` a `mcp.servers` incluidos `oauth.clientId` a `oauth.client_id` y `enabled` a `disabled`, `compaction.reserved` a `compaction.buffer`, ...) y manual (sin equivalente 2.x probado, con el motivo); imprime la tabla de traducción; no cambia nada (`--json` para un objeto JSON). `--upgrade-agent opencode --yes` lo aplica después de una copia verificada y `--upgrade-agent opencode --undo --yes` vuelve atrás (más abajo). `--upgrade-agent opencode --backup` (primero el plan, `--yes` para copiar) es el primer paso real: una copia de seguridad permanente de tus sesiones y tu configuración de OpenCode 1.x, con el sha256 de cada archivo comprobado y las sesiones contadas en una copia, y después una copia congelada para un futuro `opencode1`. Solo lee los datos vivos, se niega mientras OpenCode está abierto o si el espacio libre es menor que 2 x tamaño + 1 GB, y nunca borra una copia. La skill opcional `lean-migrate` (`--tools lean-migrate`) guía a un agente por el proceso: copia, simulacro, aplicar, doctor, portar a mano lo manual y deshacer si falla. Guía (en inglés): [docs/migrate-opencode-v1-to-v2.md](docs/migrate-opencode-v1-to-v2.md).
- `--install-agent a,b` / `--uninstall-agent a,b` (opcional): instala un CLI de agente (`claude`, `opencode-v2`, `copilot-cli`, `cursor`, `antigravity`) desde su instalador fijado (se comprueba el SHA256 antes de ejecutarlo; Linux y macOS, y Copilot CLI, Antigravity CLI y Cursor CLI en Windows) o lo quita. Muestra primero el plan (`--dry-run` se detiene ahí; `--yes` omite la pregunta). La instalación registra los archivos que creó el instalador con su SHA256; la desinstalación borra solo los que siguen iguales, o ejecuta `npm uninstall -g`, nunca el desinstalador del propio agente, y no toca tu configuración ni tus datos. Un agente que instalaste tú se informa como "not installed by lean-agents" y no se toca. OpenCode 1.x nunca se instala ni se quita.
- En PowerShell las opciones comunes van en PascalCase: `-DryRun`, `-AllTools`, `-Privacy strict`, `-Profile vertex-gemini`. Cualquier otra opción se pasa tal cual, por ejemplo `-DryRun --network off`.
- Context Mode 2 necesita Node.js 24.15 y GSD Core necesita Node.js 24 (`engines.node` en `core/pins.json`). Con un Node activo más antiguo, lean-agents los ejecuta con un Node 24 de nvm sin cambiar tu Node por defecto (nvm-windows: uno ya instalado) y lo registra con su ruta absoluta; en Claude Code eso significa un servidor MCP en lugar del plugin de Context Mode, así que sus hooks y skills no se instalan. Sin nvm los omite con una línea. Todo lo demás funciona con Node.js 22.20 o superior.
- Las entradas MCP de Context Mode llevan `--agent <id>` (VS Code `vscode`, OpenCode `opencode`, Copilot CLI `copilot-cli`, el MCP de respaldo de Claude `claude-code`); sin él, cada llamada `ctx_*` falla con `Project source --agent is missing`. Cursor y Antigravity se omiten y se avisan porque Context Mode 2.1.7 no tiene id para ellos.
- Con Context Mode, el instalador también instala Bun por defecto (`ctx_execute` más rápido); añade `--no-bun` (`-NoBun` en PowerShell) para omitirlo. Con Antigravity, `--no-app` (`-NoApp`) omite la instalación de la app. Con Cursor, `--cursor-app` (`-CursorApp`) instala también la app de Cursor con brew o winget si falta; se registra y `--uninstall` la quita (en Linux, descárgala tú). Ver la fila de Bun en [Niveles de instalación](#niveles-de-instalación).

### Todas las opciones

Cada opción de `--help`. En PowerShell se escriben en PascalCase (`-DryRun`).

| Opción | Qué hace |
| --- | --- |
| `--dry-run` | Muestra cada cambio de archivo y comando; no cambia nada. Sin terminal usa las elecciones guardadas o los valores por defecto y nunca pregunta; un dry run no interactivo termina con un recordatorio: añade `--yes` |
| `--yes` | Acepta los valores por defecto sin preguntar |
| `--agents a,b` | Agentes a configurar: claude, opencode-v1, opencode-v2, copilot-cli, antigravity, vscode-copilot, cursor (por defecto: los instalados) |
| `--tools a,b` | Herramientas opcionales además de RTK y Context Mode: serena, playwright, ponytail, caveman, i-have-adhd, dcp, codeburn, copilot-usage, gsd, autoskills, playwright-extension, coordinate, lean-migrate, code-mode |
| `--all-tools` | Todas las herramientas opcionales salvo gsd, autoskills, playwright-extension, coordinate, lean-migrate y code-mode |
| `--no-tools` | Ninguna herramienta opcional |
| `--everything` | Preajuste para una máquina nueva: planifica primero los requisitos que faltan (Homebrew, nvm, Node 24 bajo nvm, uv, RTK, jq, Bun), luego Claude Code + OpenCode 2 (instala sus CLI si faltan; en Windows también configura el Copilot CLI, VS Code Copilot y Antigravity que ya estén instalados, omitiendo los que falten) con todas las herramientas opcionales, muestra un solo plan y pregunta una vez (`--yes` acepta; `--dry-run --json` lo imprime; al repetir se reanuda). Tu Node sigue siendo el predeterminado. `--agents` y `--tools` lo sustituyen |
| `--no-core` | Deja fuera RTK y Context Mode; instala solo las de `--tools` |
| `--privacy` standard o strict | Igual que `--network on` (standard) o `--network off` (strict) |
| `--network` on u off | Preajuste de telemetría, auto-updates y otras llamadas salientes |
| `--telemetry`, `--auto-update`, `--outbound` on u off | Una categoría; anula el preajuste |
| `--profile <nombre>` | Perfil de modelos para OpenCode |
| `--lang` en o es | Idioma de reglas y respuestas |
| `--terminal` warp, orca, both o none | Integraciones de agente para una terminal que ya tienes (por defecto: las detectadas) |
| `--gh` / `--no-gh` | Instala GitHub CLI (`gh`) si falta (por defecto: sí) |
| `--bun` / `--no-bun` | Instala Bun para Context Mode (por defecto: sí) |
| `--no-app` | No instala la app de Antigravity (el CLI sí, si falta) |
| `--cursor-app` | Con Cursor: instala también la app de Cursor si falta (brew o winget; opcional) |
| `--no-exec` | No ejecuta ningún comando externo (ni instalaciones ni sondeos de versión); `--uninstall` lo rechaza si hay comandos que deshacer |
| `--probe-plugins` | Con `--doctor` o `--adopt`: arranca un `opencode serve` efímero (directorio de estado desechable, loopback) y comprueba que el comando de un plugin se registra |
| `--project <dir>` | Escribe los archivos compartidos del equipo en un repositorio |
| `--migrate <desde>` o `auto` | Copia reglas, agentes, skills, prompts y servidores MCP de otro harness; nunca sobrescribe |
| `--adhd-always` | Activa i-have-adhd en cada respuesta |
| `--ponytail-mode` lite, full, ultra u off | Nivel de Ponytail |
| `--shell` default o git-bash | OpenCode en Windows: usa Git Bash si lo encuentra (por defecto: git-bash); nunca sobrescribe un shell que tú elegiste |
| `--json` | Con `--dry-run`, `--doctor`, `--adopt` o `--yes` (una instalación real: `{ ok, files, commands, errors, version }`, ver [docs/install-json.md](docs/install-json.md)): imprime un objeto JSON en stdout |
| `--feedback-draft` | Tras un fallo de instalación: lee el error por stdin e imprime un borrador de issue sin datos sensibles en JSON. Necesita `--failed-command` |
| `--failed-command <texto>` | El comando que falló, para `--feedback-draft` |
| `--feedback-kind update` | Con `--feedback-draft`: el texto es un hallazgo de una actualización, no un error |
| `--update` | Vuelve a aplicar con tus opciones guardadas; el plan lista `herramienta: instalada -> pin de la versión`, lo que queda retenido (OpenCode 1.x, CLIs de agentes que cambian de major, herramientas que instalaste tú) y las notas de versión desde la tuya (`--dry-run [--json]` lo muestra sin cambiar nada). Tras la única confirmación también lleva al pin de la versión el Claude Code, OpenCode 2 y Copilot CLI que instaló lean-agents, dentro del mismo major (Cursor y Antigravity no tienen pin, así que se quedan); cada paso guarda la versión anterior en `state.json` y un paso fallido se informa mientras los demás continúan |
| `--add-tools a,b` | `--update` que además suma estas herramientas a las guardadas: agentes, perfil y el resto quedan como estaban. Una ejecución normal empieza de cero y avisa cuando cambiaría tus agentes o perfil guardados |
| `--remove-tools a,b` | Quita solo estas herramientas: muestra un plan (sus comandos de deshacer y archivos registrados), pide confirmar, las deshace y las saca de tus herramientas guardadas para que `--update` no las vuelva a traer. Las herramientas base (`rtk`, `context-mode`) se rechazan (código 2); `--add-tools` devuelve una |
| `--update --undo [--yes]` | Devuelve cada CLI de agente que `--update` actualizó a la versión que tenía antes de su primera actualización (el `from` más antiguo guardado por agente, nunca OpenCode 1.x ni entre majors): primero el plan, luego una confirmación (o `--yes`); un paso fallido se informa, los demás continúan y los registros de los agentes restaurados se quitan de `state.json`. `--uninstall` no toca los CLIs de agentes actualizados (`--uninstall-agent` quita los que instaló lean-agents) |
| `--doctor` | Revisa la instalación; también muestra qué Node ejecuta lean-agents y, si es muy viejo, el comando de nvm que lo arregla |
| `--summary` | Escribe la página de resumen (`summary.html` en `~/.config/lean-agents/`; `--uninstall` la borra): inicios de sesión, el prompt de verificación con botón de copiar, lo instalado y los próximos pasos. La instalación también la escribe y pregunta una vez antes de abrirla (nunca con CI, `--yes`, `--json` o `--no-open`). `--filed-issue "item=url del issue"` guarda un issue que creó el prompt de verificación |
| `--uninstall` | Deshace todo lo que lean-agents cambió |
| `--adopt` | Lista lo que ya tiene una máquina armada a mano y qué es cada cosa; con `--yes` aplica el plan |
| `--confirm-removals` | Con `--adopt --yes` y sin terminal: también quita copias npm viejas, carpetas de skills duplicadas y parches manuales (todo con copia de seguridad) |
| `--keep-backup` | Conserva la copia tras un `--adopt --yes` verificado |
| `--undo` | Con `--adopt`: restaura lo que cambió el último `--adopt --yes` |
| `--upgrade-agent opencode` | Simulacro para pasar OpenCode 1.x a 2.x; no cambia nada |
| `--upgrade-agent opencode --backup [--yes]` | Copia de seguridad permanente con sha256 de las sesiones y la configuración 1.x, y una copia congelada; sin `--yes` solo muestra el plan |
| `--upgrade-agent opencode --opencode1 [--yes]` | Después de `--backup`: añade `opencode1`, que ejecuta OpenCode 1.x solo sobre la copia congelada; `--uninstall` lo quita |
| `--upgrade-agent opencode --yes` | Aplicar, solo con un sello de copia verificada de `--backup --yes`: `opencode1`, OpenCode 2, la configuración traducida, DCP. Cada paso queda en un diario; si uno falla se deshacen los ya hechos |
| `--upgrade-agent opencode --undo [--yes]` | Volver a 1.x: deshace cada paso, aparta la base migrada por 2.x (nunca se borra), devuelve la copia congelada; la copia y la copia congelada se conservan |
| `--install-agent a,b` / `--uninstall-agent a,b` | Instala o quita CLIs de agente que lean-agents instaló; primero el plan, `--yes` lo ejecuta; nunca OpenCode 1.x. `vscode-copilot` solo escribe o quita sus archivos de configuración: VS Code es dueño de la extensión Copilot |
| `--upgrade-agent vscode-copilot` | Solo informa: la extensión se actualiza desde VS Code; `--update` refresca los archivos que lean-agents escribió |
| `--usage` | Imprime los créditos de Copilot que quedan (una llamada a `gh`, sin pedir al modelo) |
| `--version` | Imprime la versión de lean-agents |
| `--home <dir>` | Usa esta carpeta como tu carpeta personal; usa una carpeta temporal para probar sin riesgo |

### Mac o PC con Windows nuevos (`--everything`)

Un solo comando desde una máquina sin Node.js, git ni Homebrew. Detecta lo que ya tienes, planifica, pregunta una vez, aplica, y terminas con `--doctor`. Primero solo el plan:

```bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --dry-run --everything
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --everything
```

```powershell
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -DryRun --everything
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) --everything
```

- **Planifica:** solo lo que falta. Primero los requisitos: Xcode Command Line Tools y Homebrew (macOS), git y unzip (Linux, apt-get), nvm y Node.js 24 bajo nvm (tu propio Node sigue siendo el predeterminado), uv, RTK, jq, Bun. Luego Claude Code y OpenCode 2 (instalando sus CLI si faltan) con todas las herramientas opcionales. En Windows también configura el Copilot CLI, VS Code Copilot y Antigravity que ya estén en la PC. `--agents` y `--tools` lo sobrescriben.
- **PATH (macOS, Linux):** las carpetas donde instala (`~/.local/bin`, `~/.opencode/bin`, la de Homebrew y el Node.js propio de `install.sh`, al final para que tu Node siga siendo el predeterminado) van en un bloque marcado de tu archivo rc del shell (`~/.zshrc`, `~/.bashrc`, `~/.bash_profile` o `~/.profile`), sin las que ya están en el PATH. Abre una terminal nueva después. `--uninstall` quita el bloque. Windows usa el PATH de usuario.
- **Pregunta:** una sola cosa, `Apply these changes?` (`--yes` la acepta). El instalador propio de Homebrew pide tu contraseña de macOS. En Windows nada debería pedir admin (nvm-windows sin admin sigue en **VERIFY**).
- **PC de empresa o proxy, en cinco líneas:** (1) lee antes [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md); (2) define `HTTPS_PROXY`, `NO_PROXY` y `NODE_EXTRA_CA_CERTS` en tu propia terminal (nunca se escriben en disco); (3) agrega `--network off` en una PC de trabajo; (4) `--dry-run` muestra cada host y comando antes de ejecutar nada; (5) ¿ya usas OpenCode 1.x? Usa `--adopt`, no `--everything`. Más: [En una PC de trabajo](#en-una-pc-de-trabajo-proxy-red-y-revisión-de-seguridad).
- **¿Se interrumpió?** Corre el mismo comando otra vez: los pasos terminados se omiten.
- **Deshacer:** `--uninstall` quita lo que cambió lean-agents. Los requisitos que ya tenías se quedan; Homebrew no tiene deshacer automático (su desinstalador es interactivo); `~/.nvm` se borra solo si todos los Node que contiene son v24.

El recorrido con las preguntas y lo que imprime cada paso: [docs/fresh-machine.md](docs/fresh-machine.md). Qué prueba el CI y qué sigue en **VERIFY**: [docs/compatibility.md](docs/compatibility.md).

### Alternativa: bootstraps

Úsalos solo si aún no tienes Node.js 22.20+. Comprueban Node.js 22.20+ (git no hace falta para ejecutar el release). Si falta, `install.sh --dry-run` muestra el plan y se detiene. Si no, `install.sh` muestra las opciones y pregunta antes: en macOS `brew install node`, o el instalador oficial de Homebrew (pide tu contraseña e instala las Xcode Command Line Tools) cuando falta Homebrew, o una descarga de Node.js desde nodejs.org comprobada con su `SHASUMS256.txt` en `~/.config/lean-agents/node` (sin admin; `--yes` acepta solo esta; borra la carpeta para deshacer). Un Node.js que ya tengas, aunque sea viejo, nunca se reemplaza. `install.ps1` no necesita git; sin Node.js pregunta antes (salvo que pases `-Yes`), prueba `winget` y, sin `winget`, descarga el zip de Node.js 24 de nodejs.org (SHA-256 comprobado) en `%USERPROFILE%\tools\node` solo para tu usuario, sin permisos de administrador. Un `-DryRun` sin Node.js usa una copia temporal y no cambia nada. Las descargas usan TLS 1.2 y respetan `HTTPS_PROXY` y `NO_PROXY`, o si no el proxy del sistema de Windows. `install.sh` respeta además `NODE_EXTRA_CA_CERTS` de tu shell; ningún script escribe ninguna en disco. Luego descargan el último release, lo comprueban con el `SHA256SUMS` del release y solo entonces lo ejecutan.

```bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --dry-run
```

```powershell
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -DryRun
```

`LEAN_AGENTS_VERSION=1.4.0` fija un release. Ya instalado, `--dry-run`, `--doctor` y `--uninstall` no usan la red. Un checkout local (`bash install.sh` desde un clon) se confía tal cual; solo la descarga del release se comprueba con checksum.

## Por qué

- **Menos tokens.** Explorar, investigar y revisar lo hacen subagentes baratos. Las salidas grandes no entran al contexto. Los agentes buscan símbolos en vez de leer archivos completos.
- **Respuestas más claras.** Un solo set corto de reglas: primero la respuesta, supuestos explícitos, cambios quirúrgicos, verificar antes de decir que terminó.
- **Igual en todos lados.** Las reglas se escriben una vez en `core/` y se adaptan a cada agente.

## Qué incluye

| Función | Claude Code | OpenCode 2.x | OpenCode 1.x | Copilot CLI | Antigravity CLI |
| --- | --- | --- | --- | --- | --- |
| Reglas globales (AGENTS.md) | ✅ | ✅ | ✅ | ✅ | ⚠️ se escriben, carga sin probar |
| Subagentes por costo | ✅ | ✅ | ✅ | ✅ | ✅ flash, pro |
| RTK (comprime la salida del shell) | ✅ | ✅ plugin de rtk 1.2.0+ (#478) | ✅ | ✅ | ✅ |
| Context Mode | ✅ plugin | ✅ MCP | ✅ plugin | ✅ MCP | ➖ omitido (sin setup v2) |
| Serena + Playwright MCP | ✅ | ✅ | ✅ | ✅ | ✅ |
| Navegador con tu sesión (opcional) | ➖ Claude in Chrome | ✅ opcional | ✅ opcional | ✅ opcional | ➖ |
| Ponytail | ✅ | ✅ | ✅ | ➖ | ➖ |
| i-have-adhd | ✅ | ✅ | ✅ | ✅ | ⚠️ se escribe, carga sin probar |
| Caveman y otras skills | ✅ | ✅ | ✅ | ✅ | ⚠️ se escriben, carga sin probar |
| Solo tus skills propias al deshacer; `agy` fuera de PATH | ➖ | ➖ | ➖ | ➖ | ✅ conserva tu skill del mismo nombre |
| Comprobación del mínimo Node 22.20 (motor, no por agente) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Compactación de contexto | ✅ auto 80% | ✅ nativa | ✅ nativa, DCP opcional | ➖ | ➖ |
| Configuración de la TUI | ➖ | ✅ `cli.json` en cuanto OpenCode lo escribe; avisa de un `tui.json` obsoleto | ✅ `tui.json` | ➖ | ➖ |
| Presets de red (telemetría, updates, salidas) | ✅ | ✅ updates, compartir | ✅ | ⚠️ updates; telemetría es un recordatorio | ⚠️ solo recordatorios |
| Proxy en cada comando de instalación | ✅ | ✅ | ✅ | ✅ | ⚠️ probado en CI, sin docs upstream |

En OpenCode, el plugin propio de rtk (`plugins/rtk.ts`, rtk 1.2.0 o más nuevo) pasa cada comando de shell por `rtk hook opencode`; `--update` regenera uno más antiguo.

✅ soportado · ⚠️ parcial · ➖ no disponible para este agente. Detalles y fechas de verificación: [docs/compatibility.md](docs/compatibility.md).

En OpenCode 2, `--update` reemplaza un medidor Copilot #123 hecho a mano por la herramienta gestionada `copilot-usage` (`--add-tools copilot-usage` hace lo mismo), y la fila `/dcp` duplicada que queda con DCP solo en `opencode.jsonc` es de upstream: DCP 3.2.0 registra un comando de servidor y otro de TUI, y OpenCode 2.2.7 lista ambos (**VERIFY**, CI `real-usage-v2`).

| Función | VS Code Copilot | Cursor (IDE y CLI) | Repo del equipo (`--project`) |
| --- | --- | --- | --- |
| Reglas | ⚠️ se escriben, carga sin probar | ➖ solo en ajustes, usa `--project` | ✅ `AGENTS.md` |
| Subagentes | ⚠️ se escriben, carga sin probar | ⚠️ se escriben, carga sin probar | ✅ `.github/agents`; ⚠️ `.cursor/agents` (carga en Cursor CLI sin verificar) |
| RTK | ⚠️ solo a través de Copilot CLI | ✅ | ➖ por usuario |
| Context Mode, Serena, Playwright | ✅ MCP (`--agent vscode`) | ✅ MCP | ✅ `.vscode/mcp.json` (`--agent vscode`), `.cursor/mcp.json` (Context Mode omitido: sin id de Cursor) |
| Navegador con tu sesión (opcional) | ✅ opcional | ✅ opcional | ➖ por usuario |
| Skills Caveman, i-have-adhd | ⚠️ se escriben, carga sin probar | ⚠️ se escriben, carga sin probar | ➖ por usuario |

**App y CLI de Antigravity.**

- La app y la CLI leen los mismos archivos de `~/.gemini/config`, así que una sola configuración sirve a ambas en macOS, Linux y Windows (la CLI en Windows se prueba en CI con `agy` real).
- Con Antigravity elegido, lean-agents instala la CLI y la app con Homebrew (macOS) o la app con winget (Windows); si no, muestra el enlace oficial.
- **VERIFY:** que la app cargue reglas, subagentes, skills y servidores MCP, dónde está su archivo MCP y sus claves de ajustes. CI no puede ejecutar la app ni iniciar sesión, así que no están probados.

## Warp y Orca

<details>
<summary>Qué añaden las integraciones de Warp y Orca</summary>

Si ya usas [Warp](https://www.warp.dev) u [Orca](https://github.com/stablyai/orca), lean-agents añade sus integraciones de agentes para los agentes que elegiste. También puedes pedirle que instale las terminales (`--install-terminal warp|orca|both`, o en el menú interactivo). Busca la app (o `warp-terminal` / `orca` en el PATH), preselecciona lo que encuentra y no pregunta nada si no hay ninguna. `--terminal warp|orca|both|none` lo cambia; `none` lo desactiva.

- **Warp:** el plugin de Claude Code `warp@claude-code-warp` (necesita `jq`) y el plugin de OpenCode `@warp-dot-dev/opencode-warp`.
- **Orca:** la skill `orca-cli` para tus agentes. Orca gestiona sus propios hooks de estado (Settings > Agents, o `orca agent hooks on`); lean-agents no los toca, pero el primer arranque de Orca los escribe en `~/.claude/settings.json` y `~/.cursor/hooks.json`, y `--doctor` los muestra. Su Agent Session Search indexa todos los chats de agentes de la máquina y viene activado (Settings > Session History).
- **Equipos de trabajo:** no emparejes un teléfono ni inicies sesión en una cuenta de Orca, porque el control remoto móvil no se puede desactivar del todo ([#43997](https://github.com/stablyai/orca/issues/43997)).
- **Windows:** con el preset de red todo apagado pone `DO_NOT_TRACK=1` y `ORCA_TELEMETRY_DISABLED=1` en tu entorno de usuario (solo si no existen), y detrás de un proxy añade `localhost`, `127.0.0.1` y `::1` a `NO_PROXY` para que los hooks de estado de Orca lleguen a la app. Con Git Bash añade un bloque marcado en `~/.bashrc` (los alias de `agent` de Cursor y las mismas entradas de `NO_PROXY`). `--uninstall` quita solo lo que añadió.
- Tras instalar imprime una lista «Todavía necesitas hacer tú» (login de Cursor, User Rules, **Install CLI & Skills** de Orca y el primer arranque); `--doctor` muestra la misma lista con lo ya hecho.
- `--uninstall` quita lo que añadió. Con el preset de red todo apagado imprime los interruptores de telemetría (Warp `telemetry_enabled = false`, Orca `DO_NOT_TRACK=1`) y nunca edita los ajustes de las apps.
- `--update` pone al día una app Warp u Orca gestionada hasta su pin. Si la app la instalaste tú y es más antigua que el pin, se ofrece una vez; sin interacción solo se adopta con `--install-terminal orca|warp|both`, y `--uninstall` nunca borra una app adoptada.
- `--update` dentro de una sesión de OpenCode aplica todos los pasos que no tocan OpenCode y aplaza el resto (la actualización de OpenCode, `gsd --opencode` y todo archivo de la carpeta de configuración de OpenCode): imprime `deferred (OpenCode is running this session): <paso>` por cada uno, termina con código 0, y los completas cerrando OpenCode y ejecutando `lean-agents --update` en una terminal; `--doctor` muestra una fila `pending` hasta entonces (#575).

Fuentes y datos de GUI sin verificar: [docs/compatibility.md](docs/compatibility.md#terminals).

</details>

## Navegador con tu sesión (opcional)

<details>
<summary>Cómo funciona el navegador con tu sesión</summary>

El MCP `playwright` por defecto abre un navegador nuevo sin ventana, que falla en páginas con inicio de sesión único (SSO). `--tools playwright-extension` agrega `@playwright/mcp --extension`. Se conecta a tu propio Chrome o Edge con la sesión iniciada, a través de la [extensión de Playwright](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm).

- Instala la extensión tú mismo. Las extensiones no se pueden instalar en silencio sin una política de administrador.
- Cada sesión te pide aprobar la conexión. Aprobar solo con un token es opcional: mira [docs/browser-extension.md](docs/browser-extension.md). El instalador nunca pide, guarda ni muestra el token.
- Funciona con OpenCode, Copilot CLI, VS Code Copilot y Cursor. Claude Code y Claude Desktop usan Claude in Chrome.

</details>

## VS Code Copilot y Cursor

<details>
<summary>Qué se escribe en VS Code Copilot y Cursor</summary>

lean-agents configura el chat de Copilot en VS Code y Cursor (el editor y su CLI `agent`) igual que los demás agentes:

- **VS Code Copilot:** reglas en `~/.copilot/copilot-instructions.md`, subagentes en `~/.copilot/agents/`, servidores MCP en tu `mcp.json` de usuario de VS Code (estable, y también VS Code Insiders si está instalado), y skills. Copilot CLI lee los mismos archivos de `~/.copilot`, así que con los dos se escriben una sola vez.
- **Cursor:** subagentes en `~/.cursor/agents/`, servidores MCP en `~/.cursor/mcp.json`, el hook de RTK y skills. Cursor guarda las reglas de usuario en su pantalla de ajustes, no en un archivo, así que lean-agents no puede escribirlas. Usa el modo equipo de abajo para darle a Cursor las reglas a través del `AGENTS.md` del repo.

```bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --dry-run --agents vscode-copilot,cursor
```

```powershell
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -DryRun -Agents vscode-copilot,cursor
```

Quita `--dry-run` (`-DryRun`) para aplicar. `--uninstall` lo quita todo otra vez.

</details>

## Modo equipo (`--project`)

<details>
<summary>Archivos que escribe y comandos</summary>

Pone la configuración compartida en un repositorio, así todo el equipo la recibe con `git pull`. ¿Despliegue en todo el equipo? Consulta la [guía de despliegue en equipo](docs/team-rollout.es.md) para fijar versiones, incorporación con `--doctor` y actualizaciones:

| Archivo | Qué hace |
| --- | --- |
| `AGENTS.md` | Las reglas, en un bloque marcado; tu propio texto se queda |
| `.github/copilot-instructions.md`, `.cursor/rules/lean-agents.mdc` | Una línea que apunta a `AGENTS.md`, para que las reglas se carguen una vez |
| `.github/agents/*.agent.md`, `.cursor/agents/*.md` | Subagentes por nivel para VS Code Copilot y Cursor |
| `.vscode/mcp.json`, `.cursor/mcp.json` | Context Mode en VS Code (`--agent vscode`) y Serena/Playwright; Cursor solo recibe Serena/Playwright porque Context Mode 2.1.7 no tiene id de Cursor |

Ejecútalo desde la raíz del repositorio, revisa el plan, aplica y haz commit:

```bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --project . --dry-run --tools serena --yes
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --project . --tools serena
git add AGENTS.md .github .vscode .cursor && git commit -m "chore: add lean-agents team setup"
```

En Windows:

```powershell
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -Project . -DryRun -Tools serena -Yes
```

- Después, `--project . --update` vuelve a aplicar tus opciones guardadas y `--project . --uninstall` quita solo lo que añadió lean-agents.
- El modo equipo solo escribe archivos. Cada persona del equipo ejecuta el instalador una vez para las herramientas que mencionan las reglas (RTK, Context Mode y las demás).
- El estado de cada persona se guarda en su propia carpeta de usuario, nunca en el repo.

</details>

## Migrar desde otra herramienta (`--migrate`)

<details>
<summary>Qué se copia y qué no</summary>

Copia la configuración que ya tienes en una herramienta a los agentes que elijas (`--agents`), para tu usuario o, con `--project`, dentro de un repositorio. Orígenes: `claude`, `vscode-copilot`, `cursor`, `copilot-cli`, `opencode-v1`, `opencode-v2`, `antigravity` (solo a nivel de usuario) o `auto` (todos los que encuentre). Rutas y fuentes oficiales: [notas de compatibilidad](docs/compatibility.md).

| Elemento | Qué pasa |
| --- | --- |
| Reglas, subagentes, skills, prompts | Se copian a las carpetas del destino. No se mueve ni se sobrescribe nada: un nombre que ya existe se omite y se lista |
| Servidores MCP | Se copian comando, argumentos y URL. Los valores de env y de cabeceras nunca: solo los nombres de las variables, con una línea que te dice que las definas |
| Hooks | Solo se listan. Los formatos difieren, así que los copias a mano |

Primero la vista previa; quita `--dry-run` para aplicar:

```bash
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --migrate auto --agents claude --dry-run
curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --migrate vscode-copilot --project . --agents claude,opencode-v2 --dry-run
```

En Windows:

```powershell
& ([scriptblock]::Create((irm https://github.com/estebanmr99/lean-agents/releases/latest/download/install.ps1))) -Migrate auto -Agents claude -DryRun
```

- La simulación imprime una tabla: elemento, origen, destino y si se migró, se omitió o solo se informó.
- `--uninstall` quita solo lo que escribió la migración.
- Los servidores MCP de Claude Code a nivel de usuario pasan por `claude mcp add`, así que `~/.claude.json` nunca se edita.

</details>

## Sesiones de agentes en paralelo

<details>
<summary>Comandos y niveles de modelo</summary>

Un agente por tarea, cada uno en su propio git worktree, y las fusiones de una en una. Usa Orca si está instalado y `git worktree` si no. Cada tarea elige un nivel de modelo (`role: plan|build|explore|research` en su archivo de prompt: fuerte, equilibrado, barato), traducido con los perfiles de modelos.

```bash
node scripts/parallel.mjs start api.md ui.md   # desde dentro de tu repo
node scripts/parallel.mjs status
node scripts/parallel.mjs merge api --yes      # en el orden de inicio
node scripts/parallel.mjs clean
```

Guía: `skills/parallel-sessions`. Detalles (en inglés): [docs/parallel-sessions.md](docs/parallel-sessions.md).

</details>

## Claude a través de GitHub Copilot

Si tu empresa paga GitHub Copilot, la forma oficial de usar Claude como agente es el **agente de código Claude**, un agente asociado de Copilot que activa un administrador. lean-agents no instala nada para esto, porque es un ajuste de políticas, no un paquete. Las herramientas que reutilizan un token de Copilot para ejecutar la CLI de Claude Code no son oficiales y no están soportadas. Pasos y ajustes de administración (en inglés): [docs/claude-with-copilot.md](docs/claude-with-copilot.md).

## Niveles de instalación

| Nivel | Qué incluye | Por defecto |
| --- | --- | --- |
| Mínimo | Reglas, subagentes por costo, compactación, límites de salida, RTK, Context Mode | Siempre; `--no-core` (`-NoCore` en PowerShell) deja fuera RTK y Context Mode |
| Herramientas opcionales | Serena, Playwright, Ponytail, Caveman, i-have-adhd, DCP (OpenCode 1.x, AGPL-3.0), Codeburn, Copilot usage (créditos restantes en la barra lateral de OpenCode (solo OpenCode, y pi cuando esté soportado; Claude Code no recibe nada), leídos con `gh`; `lean-agents --usage` los imprime) | Se pregunta una por una |
| Herramientas por elección | GSD Core, AutoSkills (CC BY-NC 4.0: solo uso no comercial), la skill `coordinate` (guía de coordinador, plantilla de prompt y vigilante de workers: [docs/agent-workflow.md](docs/agent-workflow.md)), Code Mode de Claude Code (`code-mode`, experimental: solo con inicio de sesión directo de Anthropic, sin Remote Control ni panel de VS Code; una sesión iniciada con él se reanuda solo con él activo) | Se pregunta una por una, nunca en `--all-tools` |
| Privacidad estricta | Sin telemetría, sin auto updates, sin compartir sesiones, sin proveedores que entrenan con tus prompts | Apagado, se activa con `--privacy strict` |
| Self-updaters de los agentes | Apagados en toda instalación gestionada (Claude Code `DISABLE_AUTOUPDATER`, OpenCode `update` / `autoupdate`, Copilot CLI `autoUpdate`), salvo con `--auto-update on` (o al elegir auto updates en el menú por categoría), que no escribe nada y deja el updater propio del agente: `--update` es la única forma de actualizar agentes. Un valor que ya pusiste se conserva y se avisa; `--uninstall` quita los nuestros | Apagados; `--auto-update on` deja el updater del agente como está |
| Preset de red | Todo apagado (PC de trabajo), todo encendido, o por categoría: telemetría, auto updates, otras salidas. Apagado solo cambia interruptores: las descargas de la instalación y las herramientas elegidas no se bloquean ([privacy.md](docs/privacy.md#what-each-preset-does-not-block)) | Todo encendido; `--network off` (igual que `--privacy strict`) o `--telemetry`, `--auto-update`, `--outbound` |
| GitHub CLI (`gh`) | Se instala con brew o winget sin admin; tú corres `gh auth login` | Activo si falta; `--no-gh` (`-NoGh` en PowerShell) lo omite |
| Bun (para Context Mode) | `ctx_execute` más rápido en JavaScript y TypeScript; ver abajo | Activo; `--no-bun` (`-NoBun` en PowerShell) |

**Detalles de Bun.**

- Linux: el zip fijado de la versión en `~/.bun`, con SHA256 verificado antes de extraerlo y sin editar el perfil del shell. macOS: `brew install oven-sh/bun/bun`. Windows: el mismo zip fijado (PATH de usuario, sin admin).
- Un Bun que ya tengas se reutiliza y nunca se borra. Si la instalación falla, Context Mode corre con Node.
- Con telemetría apagada, `~/.bunfig.toml` recibe un bloque marcado `telemetry = false`. `--uninstall` quita solo lo que instaló lean-agents.

## Piloto de Antigravity

Antigravity tiene tres partes: la CLI (`agy`), el IDE y la extensión de VS Code `Google.google-antigravity`. La documentación oficial dice que el IDE y la CLI leen las mismas carpetas de `~/.gemini/config`; todavía no está probado en el IDE.

- **lean-agents configura** (con el adaptador de la CLI, ámbito de usuario): reglas, agentes, skills y servidores MCP en `~/.gemini/config`, y RTK, i-have-adhd y Caveman donde se admiten.
- **No hace**: instalar la extensión, editar los ajustes del IDE o de la extensión, escribir `hooks.json` ni el ajuste de telemetría (`antigravity.enableTelemetry` está obsoleto y activado por defecto; apágalo tú en modo equipo).
- **Comprobaciones de solo lectura**: `--doctor` y `--adopt` indican cuáles de `~/.gemini/antigravity-ide`, `antigravity-cli`, el `antigravity` heredado y la extensión existen. `--doctor` también lista las variables de proxy y CA que leen la extensión y `agy` (`HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `NODE_USE_SYSTEM_CA`) como definidas o no, nunca sus valores.
- **Sin verificar**: rutas de Windows y Linux, si el IDE ejecuta `hooks.json` o carga `.agents/mcp_config.json`, Open VSX, actualización automática. Ver [docs/compatibility.md](docs/compatibility.md).

## En una PC de trabajo: proxy, red y revisión de seguridad

<details>
<summary>Proxy, presets de red y ajustes sin verificar</summary>

1. **Revisa primero.** Pega el prompt de [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) en tu agente. Lista cada archivo, comando, host y herramienta, los compara con el código y te pide las páginas internas de TI o del proxy cuando no puede leerlas.
2. **Define tu proxy en tu propia terminal** antes de instalar, en mayúsculas o minúsculas:
   ```bash
   export HTTPS_PROXY=http://proxy.example:8080 NO_PROXY=localhost,127.0.0.1
   export NODE_EXTRA_CA_CERTS=/ruta/a/ca-empresa.pem   # si tu empresa inspecciona TLS
   ```
   El instalador pasa ambas formas a cada comando (brew y git leen minúsculas, uv mayúsculas) y las muestra en `--dry-run` y `--doctor` con la contraseña cambiada por `***`. Nunca las escribe en disco. Qué variable de CA lee cada herramienta: [docs/compatibility.md](docs/compatibility.md#proxy-and-corporate-ca).
3. **Elige un preset de red.** El instalador pregunta: **todo apagado** (PC de empresa), **todo encendido** (PC personal) o **por categoría**. Para correrlo sin preguntas:
   ```bash
   curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --dry-run --network off                # todo apagado
   curl -fsSL https://github.com/estebanmr99/lean-agents/releases/latest/download/install.sh | bash -s -- --yes --network off --telemetry on     # apagado, pero con telemetría
   ```
   Las opciones por categoría son `--telemetry on|off`, `--auto-update on|off` y `--outbound on|off`. `--network off` es igual que `--privacy strict`. En PowerShell se pasan tal cual, por ejemplo `-DryRun --network off`. Qué apaga cada categoría por agente: [docs/privacy.md](docs/privacy.md). La elección se guarda y `--update` la reutiliza.
4. **`gh`**: GitHub CLI se instala sin admin si falta (`--no-gh` lo omite); luego corre `gh auth login` tú mismo.
5. **Descargas en uso.** Además de los comandos de instalación, los agentes descargan código cada vez que arrancan un servidor MCP o usan un skill. Cada uno está fijado a una versión exacta en [core/pins.json](core/pins.json) (Playwright MCP, Context Mode, Codeburn, AutoSkills, GSD Core, DCP, el Skills CLI y los skills Caveman, i-have-adhd y orca-cli), así que nada cambia sin que lo actualices. `--doctor` marca `changed` cuando los pins instalados difieren de ese archivo. Sin fijar todavía: Serena (fuente `git+https`), RTK y `gh` (brew o winget), el plugin Ponytail y los marketplaces de plugins de Claude. Usa `--no-core` para dejar fuera RTK y Context Mode si tu PC solo permite herramientas concretas. RTK, uv, `gh` (Homebrew y winget no pueden instalar una versión fija) y el cask de Antigravity están en el mismo archivo como versión conocida y mínimo: el plan de actualización los informa y la vigilancia diaria avisa de versiones nuevas, pero lean-agents nunca les impone una versión. Bun también se vigila (sus checksums siguen a mano).

En una terminal real el instalador muestra menús (flechas, espacio para marcar), una lista de progreso y un resumen. Con `--yes`, con un pipe o sin terminal, hace preguntas simples o ninguna, como antes.

**Ajustes que el proyecto original no documenta** (telemetría y actualizaciones de Antigravity, la config de Serena, el proxy persistente de winget, los hosts de descarga, la telemetría de DCP, GSD y AutoSkills): lean-agents nunca los adivina.

- En una terminal real pregunta por cada uno: **pegar tu documentación o notas de TI** (una línea o la ruta a un archivo) o **dejar el valor por defecto de la herramienta**.
- Las notas se guardan, con cualquier contraseña de proxy oculta, en `~/.config/lean-agents/notes/<item>.md` y nunca se aplican solas: pídele a tu agente que las aplique y te muestre cada cambio antes.
- Si otro agente ya configuró la herramienta, no pregunta y no agrega notas.
- `--yes` siempre deja el valor por defecto.

</details>

## Modelos siempre al día

Los subagentes piden un nivel (`fast`, `balanced`, `strong`), no un modelo. En Claude Code eso son los alias `haiku`, `sonnet` y `opus`, que siempre apuntan a los modelos más nuevos. Los demás agentes usan [perfiles](profiles) fechados por suscripción, y la skill `update-models` los actualiza con tu aprobación.

## Seguridad

- Respalda cada archivo antes de tocarlo. `--uninstall` lo restaura.
- Nunca sobrescribe tu `AGENTS.md` ni tu `CLAUDE.md`: los importa o agrega un bloque marcado.
- Nunca pide, guarda ni muestra API keys. Tú inicias sesión en los proveedores.
- No necesita permisos de administrador, así que funciona en laptops de trabajo restringidas.
- Se puede revisar antes de instalar: [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) es un prompt que tu agente corre sobre este repo.

## Créditos

lean-agents es pegamento. El trabajo pesado lo hacen estos proyectos; dales una estrella también:

- [RTK](https://github.com/rtk-ai/rtk)
- [Context Mode](https://github.com/mksglu/context-mode)
- [Serena](https://github.com/oraios/serena)
- [Playwright MCP](https://github.com/microsoft/playwright-mcp)
- [Ponytail](https://github.com/DietrichGebert/ponytail)
- [Caveman](https://github.com/juliusbrussee/caveman)
- [i-have-adhd](https://github.com/ayghri/i-have-adhd)
- [OpenCode DCP](https://github.com/Opencode-DCP/opencode-dynamic-context-pruning)
- [GSD Core](https://github.com/open-gsd/gsd-core)
- [andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills)
- [Codeburn](https://github.com/getagentseal/codeburn)
- [AutoSkills](https://github.com/midudev/autoskills)
- [Skills CLI](https://vercel.com/changelog/introducing-skills-the-open-agent-skills-ecosystem)

## Hoja de ruta

- [x] Especificación, reglas y definiciones de subagentes
- [x] Instalador para Claude Code y OpenCode 2.x (macOS, Linux)
- [x] Instalador para Windows y OpenCode 1.x
- [x] Copilot CLI, Antigravity CLI, Codeburn, AutoSkills, GSD, skills propias, perfiles de modelos
- [x] VS Code Copilot, Cursor, modo equipo (`--project`), Claude a través de Copilot
- [x] Sesiones de agentes en paralelo (`scripts/parallel.mjs`)
- [x] Integraciones de Warp y Orca para quien ya las usa
- [x] App y CLI de Antigravity en macOS, Linux y Windows (la carga en la app sigue en VERIFY)
- [x] `v1.4.0` (último): `--remove-tools` quita una herramienta (por ejemplo GSD) sin desinstalar todo; `/lean-update` es un comando de barra en OpenCode (los demás agentes después); `--update` dentro de una sesión de OpenCode aplica lo que puede y deja el resto para después; los tags de marketplace se comprueban contra su sha fijado; en Windows nunca se ejecuta un comando de la carpeta actual; `--doctor` distingue un agente que es solo un lanzador y ya no deja el servicio de OpenCode en marcha.
- [x] `v1.3.0`: un agente o `/lean-update` actualiza una instalación existente de punta a punta, también dentro de una sesión de OpenCode; `--update` mueve el pin de marketplace de un plugin de Claude, actualiza las apps Warp/Orca gestionadas, traduce las claves OAuth de MCP de OpenCode, edita `cli.json` de OpenCode 2 y quita un `/dcp` duplicado; las entradas MCP de Context Mode pasan `--agent`; una prueba manual `e2e-update` en CI.
- [x] `v1.2.5`: rutas de home de Windows acortadas a `~` sin importar mayúsculas, un `core/AGENTS.md` más corto (1.599 bytes), fragmentos de changelog, un script de release gate compartido, reintentos de descarga en CI.
- [x] `v1.2.4`: `--adopt` lista cada paquete npm global de cada Node de nvm, `--doctor` ya no marca `settings.json` tras `--update` en instalaciones hechas con 1.2.1, pin del plugin context-mode v2.1.7, harness de benchmark multiagente.
- [x] `v1.2.3`: chequeo `--preflight`, una línea por paso con un log por ejecución, `--update` se detiene si OpenCode está abierto y no pregunta a mitad, procesos hijos sin `shell: true` (DEP0190), arreglos de rutas de home en Windows y de duplicados en `--adopt`. - [x] `v1.2.2`: RTK en OpenCode 2, `--upgrade-agent opencode` conserva servidores y plugins que antes perdía, versión de DCP alineada entre archivos, aviso de rtk antiguo, arreglos de doctor. - [x] `v1.2.1`: soporte de VS Code Insiders.
- [x] `v1.2.0`: rtk en Linux sin Homebrew, avisos más claros de versión de Node, base del proxy de Code Mode, spike de Codex CLI, Código de Conducta.
- [x] `v1.1.0`: Harness de benchmark, instaladores de Antigravity/Cursor para Windows, --add-tools y guía de despliegue para equipos.
- [x] `v1.0.0`: `--everything` para una máquina nueva, actualización guiada de OpenCode 1.x a 2.x con copia y deshacer, instalación con el agente de VS Code Copilot, plan de actualización y `--update --undo`, página de resumen; Node.js 22.20 o superior
- [x] `v0.8.0`: instalar y desinstalar agentes opcionales, la guía del coordinador, adoptar una máquina armada a mano, runtime de Node por herramienta en `--doctor`
- [x] `v0.6.0` (incluye el 0.5.1 previsto): arreglos de instalaciones reales en Windows con proxy, `--no-core`, versiones fijas de MCP y skills, migrar desde otro harness, instalar con un agente; Node.js 22.20 o superior
- [x] CLI instalable en npm (`npx lean-agents@latest`)
- [ ] Próxima versión (en espera): GIFs por caso de uso, actualizar desde versiones verificadas
- Más adelante: Codex CLI

Detalle e issues enlazados: [docs/ROADMAP.md](docs/ROADMAP.md) (en inglés).

## Contribuir

Los issues y PRs son bienvenidos. Lee primero [CONTRIBUTING.md](CONTRIBUTING.md); cada PR pasa un escaneo de secretos y privacidad. Al participar aceptas el [Código de Conducta](CODE_OF_CONDUCT.md).

## Licencia

[MIT](LICENSE)
