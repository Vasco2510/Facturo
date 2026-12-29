# 2. Plantillas

Copia, cambia lo que va entre `<…>` y borra lo que no aplique. Los originales de Facturo son la referencia completa:
[`CLAUDE.md`](../../CLAUDE.md), [`BACKLOG.md`](../../BACKLOG.md), [`PROGRESS.md`](../../PROGRESS.md),
[`docs/RETOMAR.md`](../RETOMAR.md) y [`AGENTS.md`](../../AGENTS.md) (este último apunta a otros agentes, como Codex, hacia `CLAUDE.md`).

## CLAUDE.md
Lo lee el agente al empezar cada sesión. Es corto en reglas y largo en arquitectura: cada bloque que crea un módulo
agrega ahí una línea con qué es y dónde está.

```markdown
# CLAUDE.md

## What this is
<Producto>: <una línea>. Owner: **<nombre>**. Spec: `docs/SPEC.md`. Plan: `docs/ROADMAP.md`.
All UI text, comments and docs are in **<idioma>**.
Resuming without the previous conversation: read `docs/RETOMAR.md` first.

## Commands
npm test / npm run build / npm run lint / npm run e2e / bash scripts/sql-test.sh
`npm test` and `npm run build` must both pass before a change is considered done.

## Work process (BACKLOG.md / PROGRESS.md)
- Take the first `[todo]` block (or an `[en curso desde …]` one stale for >50 min). Mark it before starting.
- One commit per block (`Bloque N: título`) on branch `<desarrollo>`, then push.
- Permissions: everything allowed except paying for services. Never a key in the repo. Back up before touching real data.

## Architecture
- `src/domain/` — pure logic, one module per feature with its `*.test.ts`.
- `src/data/repository.ts` — the data contract; local and cloud implementations; contract tests run on both.
- <una línea por módulo a medida que se crean>

## Conventions that matter
- Money in integer cents; <impuestos>; days in <zona horaria> via <función>.
- Adding a persisted field requires a migration of saved data, with a test.
```

## BACKLOG.md
```markdown
# Backlog — bloques de trabajo
Cada bloque dura entre 20 y 60 minutos y deja la app funcionando. Se toma siempre el primero disponible.

## Cómo tomar un bloque
1. Lee CLAUDE.md, docs/ROADMAP.md, este archivo y la entrada más nueva de PROGRESS.md.
2. Elige el primer `[todo]` (o un `[en curso]` con más de 50 min sin avance).
3. Márcalo `[en curso desde AAAA-MM-DD HH:MM UTC]` antes de empezar.
4. Hazlo con su criterio «Terminado:». Pruebas en src/**/*.test.ts.
5. Corre npm test y npm run build (y las pruebas SQL si tocaste la base).
6. Márcalo `[hecho AAAA-MM-DD]` y agrega la entrada en PROGRESS.md.
7. Un commit `Bloque N: título` y push. Un bloque por agente: al terminar, detente.

Estados: `[todo]` · `[en curso desde …]` · `[hecho …]` · `[necesita a <dueño>: motivo]`

---
#### Etapa A — <nombre>
0. [todo] **Base del proyecto.** <…> Terminado: <prueba>.
```

## PROGRESS.md
La entrada más nueva va arriba. Es lo primero que lee quien retoma.

```markdown
# Bitácora

## AAAA-MM-DD UTC — Bloque N (Etapa X): título
- Qué se hizo, con los archivos y funciones nuevas (`domain/x.ts` `funcion`), y por qué si hubo una decisión.
- Qué NO se hizo o quedó pendiente, y por qué.
- Paquetes instalados y su licencia, si hubo.
- Resultados: `npm test` N pasan, `npm run build` OK, lint 0 errores; e2e/SQL si aplica; enlace a la corrida de CI.
```

## docs/RETOMAR.md
Para otra cuenta u otra herramienta: qué leer y en qué orden, dónde estamos, el orden de los próximos bloques, las reglas que
no se negocian y **lo que costó descubrir del entorno**. Por ejemplo: «en Windows con la unidad Z: `npm test` va en
PowerShell» o «las pruebas SQL necesitan un cluster ICU es-PE». Mantenerla al día cuando cambia una regla, porque una
regla vieja en RETOMAR confunde más que una que falta.
