# AGENTS.md

Instrucciones para agentes de código (Codex y otros). Son las mismas que usa Claude Code.

1. **Lee primero [`CLAUDE.md`](CLAUDE.md) completo**: comandos, arquitectura, convenciones y reglas. Todo lo que dice
   aplica igual a cualquier agente.
2. Luego [`docs/RETOMAR.md`](docs/RETOMAR.md): dónde está el trabajo, qué sigue y cómo retomar.
3. El trabajo está en bloques numerados en [`BACKLOG.md`](BACKLOG.md): toma el **primer** `[todo]` y sigue las reglas
   de arriba de ese archivo. Bitácora en [`PROGRESS.md`](PROGRESS.md) (entrada nueva arriba).

Lo esencial, por si solo lees esto:
- Todo en **español** (interfaz, comentarios, docs, commits).
- `npm test` y `npm run build` deben pasar antes de dar algo por hecho; `bash scripts/sql-test.sh` si tocas `supabase/`.
- Git: rama `desarrollo`, un commit `Bloque N: título` por bloque, `git push origin desarrollo`. Nunca a `main`, nunca
  `--force`, nunca merge del PR.
- Paquetes npm: se pueden instalar si cumplen `docs/PAQUETES.md` (licencia permitida, motivo, lockfile en el commit).
  No crear cuentas, no poner claves en el repo (es público), no pagar servicios, no publicar: marca el bloque
  `[necesita a V45C0: motivo]` y sigue con el siguiente.
- Dinero en céntimos enteros con IGV incluido; días de Lima con `localDayKey`; datos persistidos nuevos con migración y
  prueba.
