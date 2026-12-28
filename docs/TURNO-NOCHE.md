# Turno de noche: avanzar bloques sin quedarse sin tokens (bloque 219)

**Para V45C0.** Es solo una propuesta: no cambia nada todavía. Las cifras de costo son **estimaciones** calculadas con
los precios publicados de la API de Claude. Con una suscripción (Pro/Max) no se paga por token: lo que se gasta es el
**límite de uso** de la cuenta, y la cuenta es la misma. Antes de decidir, conviene medir una noche real
(ver § 7).

## 1. Lo que cuesta hoy un bloque (medido en el repo, 2026-12-28)
Cada agente nuevo lee, antes de tocar código, lo que piden las reglas de `BACKLOG.md`:

| Archivo | Tamaño | Tokens aprox. (≈ 4 caracteres por token) |
|---|---|---|
| `CLAUDE.md` (se carga solo en cada sesión) | 58 KB | ~15 000 |
| `BACKLOG.md` (entero: 236 bloques hechos + pendientes) | 123 KB | ~32 000 |
| `docs/ROADMAP.md` | 12 KB | ~3 000 |
| Última entrada de `PROGRESS.md` (el archivo pesa 362 KB) | 3 KB | ~1 000 |
| **Total antes de empezar** | | **~51 000** |

Ese contexto no se paga una sola vez: **se vuelve a enviar en cada turno del agente**, desde caché, que es más barato pero
no gratis. Un bloque típico de este proyecto tiene 60–120 llamadas a herramientas y el contexto crece de ~50 000 a
~150 000 tokens.

Estimación por bloque, con un contexto medio de ~100 000 tokens × ~90 turnos ≈ 9 millones de tokens leídos de caché,
~0.3 millones escritos a caché y ~40 000 de salida:

| Modelo | Entrada / salida / lectura de caché (US$ por millón) | Costo estimado por bloque |
|---|---|---|
| Claude Opus 5.5 | 4 / 20 / 0.20 | **~US$ 4** |
| Claude Sonnet 5.5 | 2 / 10 / 0.10 | **~US$ 2** |
| Claude Haiku 5.5 | 0.10 / 0.50 hasta 100 000 tokens de prompt (0.50 / 2.50 por encima) | **~US$ 0.2–1** |

Precios de la tabla del 2026-11 del SDK de Anthropic; se revisan en la página de precios antes de decidir. Haiku
cuesta 5 veces más cuando el prompt pasa de 100 000 tokens, así que con el contexto actual (hasta ~150 000) pierde
buena parte de su ventaja. La mayor
parte del costo es **releer contexto**, no escribir código. Por eso lo que más ahorra es tener menos contexto y bloques
del tamaño justo.

## 2. Tamaño de bloque
- **20–45 minutos, una sola pantalla o un solo módulo de dominio.** Pasados los ~150 000 tokens de contexto, cada turno
  cuesta el triple que al principio y el agente se equivoca más (relee y repite pruebas).
- **Investigación o documentos: bloques propios y cortos**, como este. No se mezclan con código.
- **Un bloque grande se parte antes de la noche**, no durante. El scheduler no debería decidir el tamaño.
- **Pruebas completas una vez, al final.** Mientras se trabaja, solo las del archivo tocado. Una corrida completa de
  vitest + build + e2e devuelve muchas líneas al contexto: resumirlas con `Select-String` / `grep`, como ya se hace.

## 3. Modelo según el tipo de tarea
El modelo se elige por bloque. En Claude Code, un agente definido en `.claude/agents/<nombre>.md` lleva su `model:` en
el encabezado, y el scheduler lanza el que corresponde. Propuesta: una etiqueta en el título del bloque,
`[modelo: haiku|sonnet|opus]`, y sin etiqueta = sonnet.

| Tipo de bloque | Modelo | Ejemplos de este repo |
|---|---|---|
| Mecánico: docs, textos, renombres, limpieza de CSS, capturas, mover archivos | **Haiku** | 214 (CSS sin uso), 217 (playbook), actualizar AUDITORIA |
| Una pantalla o un módulo de dominio con pruebas | **Sonnet** | 208–213 (rediseño por pantalla), 265 (lista compacta) |
| SQL, seguridad, permisos, migraciones, diseño de arquitectura, depurar algo intermitente | **Opus** | 178 (revisión de la etapa S), 216 (la intermitencia del turno), 251 (firma XML) |

Mezcla estimada para una noche típica (20 % haiku, 60 % sonnet, 20 % opus): **~US$ 2 por bloque** en lugar de ~US$ 4.

## 4. Contexto mínimo por agente
Tres cambios ahorrarían ~35 000 tokens por turno, es decir ~3 millones de lecturas de caché por bloque (~US$ 0.6 en Opus):
1. **`BACKLOG.md` solo con lo pendiente.** Los bloques `[hecho]` pasan a `docs/BACKLOG-HECHO.md`, que nadie necesita
   leer para trabajar. Hoy son 32 000 tokens; quedaría en ~5 000.
2. **`PROGRESS.md` por mes.** Lo viejo va a `docs/progreso/AAAA-MM.md` y en la raíz queda el mes en curso. El agente lee
   solo la entrada de arriba; un `Read` sin límite hoy trae 25 000 tokens de golpe.
3. **`CLAUDE.md` corto + arquitectura aparte.** Comandos, reglas y convenciones se quedan; la sección Architecture
   (~70 % del archivo) pasa a `docs/ARQUITECTURA.md` por módulo, y `CLAUDE.md` dice «lee la parte del módulo que vas a
   tocar». Es el cambio más delicado: hay que hacerlo con cuidado para no perder reglas.

Cada agente recibe además en su encargo **solo su bloque y los archivos que nombra**. No recibe «lee todo y elige».

## 5. Tareas programadas en la nube
Claude Code puede programar tareas en la nube: un agente arranca a una hora fija (cron) sobre un clon del repo de
GitHub, sin que la PC esté prendida.

**A favor:**
- no depende de que la ventana de VS Code siga abierta;
- no ve `.env.local` ni los respaldos de `.cache/`, así que de noche no puede tocar datos reales ni secretos;
- empuja a una rama y CI decide si está bien.

**En contra:**
- no tiene Postgres local ni la unidad `Z:` (las pruebas SQL las corre CI);
- no puede aplicar migraciones al proyecto real, publicar funciones de Supabase ni leer facturas reales;
- cada tarea empieza en frío y lee el repo entero.

**Propuesta:** en la nube solo los bloques que no tocan datos reales ni la nube del dueño, que son la mayoría. Se lanza
**un agente por bloque, cada 45 minutos, de 23:00 a 05:00 (8 bloques como máximo)**. Lo que necesita la PC (migración
real, deploy de `ai-proxy`) se marca `[de día]` y espera.

## 6. Presupuesto y corte seguro
Reglas para el scheduler de noche:
1. **Tope por noche:** número de bloques (propuesta: 8) y hora de corte (05:00 Lima). No empieza un bloque nuevo después
   de las 04:15.
2. **Tope por bloque:** si un agente pasa de 60 minutos o de ~200 000 tokens de contexto, se corta. El bloque vuelve a
   `[todo]` con una nota en PROGRESS de hasta dónde llegó, y su trabajo queda en una rama `noche/<bloque>`, no en
   `desarrollo`.
3. **Dos fallos = parar ese bloque:** si falla dos veces (pruebas, build o CI), queda
   `[necesita a V45C0: falló 2 veces de noche — motivo]` y se pasa al siguiente.
4. **Nada irreversible de noche:** nada de `db-apply.sh` al proyecto real, deploy de funciones, cambio de secretos, unir el
   PR a `main` ni borrar ramas. De día, con alguien que pueda mirar.
5. **CI es la puerta:** un bloque de noche cuenta como hecho solo si su corrida de CI pasó; el enlace va en PROGRESS.
6. **Resumen de la mañana:** el último tick deja arriba de PROGRESS una entrada «Noche del AAAA-MM-DD» con los bloques
   hechos, los cortados, los que necesitan al dueño y el costo o uso medido.
7. **Nunca pagar:** si la cuenta llega a su límite, se para. No se compra uso extra ni se cambia de plan. La regla
   general del proyecto ya lo prohíbe.

## 7. Cómo medir antes de decidir
- Una noche de prueba con 3 bloques (uno de cada modelo), anotando para cada uno los tokens y el tiempo que informa
  Claude Code (`/cost` en sesiones con API, o el panel de uso de la cuenta con suscripción).
- Comparar con la estimación del § 1. Si la diferencia pasa del 50 %, ajustar los topes del § 6.

## 8. Propuesta resumida y costo
| Qué | Esfuerzo | Ahorro estimado |
|---|---|---|
| BACKLOG solo pendiente + PROGRESS por mes | 1 bloque Haiku (~US$ 0.3) | ~50 % del contexto de arranque (de ~51 000 a ~25 000 tokens) |
| CLAUDE.md corto + `docs/ARQUITECTURA.md` | 1 bloque Sonnet con revisión del dueño (~US$ 2) | otro ~20 % (~10 000 tokens) |
| Etiqueta de modelo por bloque + agentes en `.claude/agents/` | 1 bloque Sonnet (~US$ 2) | de ~US$ 4 a ~US$ 2 por bloque |
| Scheduler de noche en la nube con los topes del § 6 | 1 bloque Opus (~US$ 4) | no gasta más de lo fijado y no rompe nada de noche |

**Una noche de 8 bloques** costaría, en equivalente de API: **~US$ 30 hoy (todo Opus, contexto actual)** frente a
**~US$ 12–16 con la propuesta** (mezcla de modelos y contexto mínimo). Con suscripción, la misma proporción es lo que se
ahorra del límite de uso: más o menos el doble de bloques por el mismo límite.

Implementarlo es decisión de V45C0. Requiere crear la tarea programada en su cuenta y aceptar el gasto de uso de cada
noche.
