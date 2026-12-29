# Playbook: cómo se construye una plataforma como Facturo

Para quien quiera repetir este proceso. Puede ser otro negocio, otro rubro o el mismo Facturo en una tienda nueva.
Resume lo que funcionó en más de 270 bloques de trabajo con agentes de IA (Claude Code y Codex) y un dueño que decide,
pero no programa.

| Parte | Para qué |
|---|---|
| [1. Etapas y bloques](01-etapas.md) | Cómo se parte el trabajo: etapas que dejan la app usable y bloques de 20–60 minutos con su «Terminado:» |
| [2. Plantillas](02-plantillas.md) | Esqueletos de `CLAUDE.md`, `BACKLOG.md` y `PROGRESS.md` listos para copiar |
| [3. Scheduler](03-scheduler.md) | El ciclo automático: un agente por bloque, revisado cada 10 minutos |
| [4. Datos y migraciones](04-datos-y-migraciones.md) | Las reglas para no perder nunca los datos del dueño |
| [5. Diseño y calidad](05-diseno-y-calidad.md) | La lista de revisión por pantalla y las barreras automáticas (pruebas, axe, CI, presupuestos) |
| [6. Facturo en un negocio nuevo](06-negocio-nuevo.md) | La lista para instalarlo: datos, marca, equipo, catálogo y capacitación |

## Las cinco ideas que sostienen todo
1. **El repositorio es la memoria.**
   - Ningún agente recuerda la conversación anterior. Todo lo que importa está en archivos: `CLAUDE.md` (cómo es el código), `BACKLOG.md` (qué sigue), `PROGRESS.md` (qué pasó) y `docs/RETOMAR.md` (cómo retomar en otra cuenta).
   - Si algo no está escrito, se pierde.
2. **Bloques chicos con criterio verificable.** Cada bloque deja la app funcionando y dice cuándo está terminado, casi siempre con una prueba. «Mejorar la caja» no es un bloque; «la caja muestra el vuelto y hay una prueba de `change()`» sí lo es.
3. **La lógica vive en funciones puras.**
   - `src/domain/` no conoce React ni el navegador: recibe datos y devuelve datos, con su `*.test.ts` al lado.
   - Así un agente puede probar casi todo en segundos y la pantalla queda como una capa delgada.
4. **Dos backends con el mismo contrato.**
   - La app funciona sin internet (local) y, cuando se activa, contra la nube (Supabase).
   - Las mismas pruebas de contrato corren contra los dos y la base repite las reglas en SQL. Se puede vender el primer día y migrar después.
5. **El dueño decide; las barreras protegen.**
   - Al agente se le da mucha libertad: publicar, migrar, instalar paquetes. Lo único prohibido es pagar.
   - A cambio hay protecciones automáticas: respaldo antes de tocar datos, migraciones que solo agregan, revisión de fugas de claves antes de cada commit, y CI con pruebas, accesibilidad y presupuestos.

## Orden sugerido para empezar de cero
1. Escribe `docs/SPEC.md` (qué vende el negocio, cómo cobra, qué le duele) y `docs/ROADMAP.md` (módulos y etapas).
2. Copia las [plantillas](02-plantillas.md) y llena el bloque 0: base del proyecto, una pantalla que funcione y su prueba.
3. Prepara las barreras antes de crecer: pruebas, build, lint, `migrationSafety` y CI ([5](05-diseno-y-calidad.md)).
4. Escribe la primera etapa en bloques ([1](01-etapas.md)) y prende el [scheduler](03-scheduler.md).
5. Cierra cada etapa con su bloque SQL y una ronda de revisión con el dueño.
