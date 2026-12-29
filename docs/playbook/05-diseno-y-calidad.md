# 5. Diseño y calidad

## Lista de revisión por pantalla
Se copia en PROGRESS al rediseñar una pantalla. Sale de Norman, Nielsen y Shneiderman, aterrizados en la tienda:
[`docs/UX.md`](../UX.md).

- [ ] ¿Se entiende en 5 segundos para qué es? Título y una línea de ayuda (`PageHeader`).
- [ ] ¿Hay un solo botón principal y dice qué hace?
- [ ] ¿Cada campo tiene etiqueta visible y el teclado correcto en el celular?
- [ ] ¿Cada acción responde (cargando, éxito con detalle, error con solución)?
- [ ] ¿Se puede cancelar o volver sin perder lo escrito? ¿Lo destructivo pide confirmación nombrando el objeto?
- [ ] ¿Los vacíos explican y ofrecen la acción (`EmptyState`)?
- [ ] ¿Funciona con una mano en 360 px y sin internet, o dice qué no se puede hacer?
- [ ] ¿Contraste, foco visible y lector de pantalla en orden, en claro y en oscuro y con varios temas?
- [ ] ¿Las palabras son las de la tienda («fiado», «vuelto», «por reponer»), no las del sistema?

## Sistema de diseño
- **Tokens, no colores fijos:** [`docs/DISENO.md`](../DISENO.md). El dueño elige su tema en Apariencia; cada color de
  texto se calcula para que se lea (≥ 4.5:1) y una prueba lo verifica con cada tema, en claro y en oscuro.
- **Componentes propios sobre primitivas accesibles:** `src/components/facturo/` (PageHeader, Section, StatCard,
  EmptyState…) sobre shadcn/ui y Radix, con un catálogo de desarrollo (`diseno.html`) que pasa axe.
- **Auditoría antes de rediseñar:** [`docs/AUDITORIA-UI.md`](../AUDITORIA-UI.md) puntúa cada pantalla en 7 criterios.
  El rediseño va pantalla por pantalla, con capturas antes y después, y vuelve a puntuar.

## Barreras automáticas
| Qué | Dónde | Falla si |
|---|---|---|
| Pruebas de dominio y contrato | `npm test` (vitest, entorno node) | cambia una regla |
| Prueba de humo | `src/smoke.test.tsx` (render en servidor de cada pantalla) | una pantalla no renderiza o pierde un texto clave |
| Navegador real | `npm run e2e` (Playwright: pc/celular × claro/oscuro) | un flujo se rompe o hay errores en consola |
| Accesibilidad | axe en cada pantalla, con línea base por proyecto | aparece un hallazgo NUEVO |
| Estilo de código | `npm run lint` (ESLint, react-hooks, jsx-a11y) | hay errores; los avisos tienen tope |
| Tamaño | plugin del build (`domain/bundleBudget.ts`) | la carga inicial pasa del tope acordado |
| CSS muerto | `tooling/unusedCss.test.ts` | una clase de `styles.css` ya no se usa |
| Emojis en la interfaz | `tooling/noEmoji.test.ts` | aparece un emoji (se usan íconos) |
| Licencias y vulnerabilidades | `depsPolicy.test.ts` + `npm audit` | un paquete tiene una licencia no permitida o una vulnerabilidad alta |
| Rendimiento web | Lighthouse CI (`lighthouserc.json`) | se bajan los puntajes o crece el peso |
| SQL | `scripts/sql-test.sh` | una migración, regla o permiso de la base se rompe |
| Todo lo anterior | `.github/workflows/ci.yml` | cualquiera falla, en cada push y PR |

Subir un tope (tamaño, avisos de lint, línea base de axe) es una decisión explícita, con el motivo en PROGRESS.
Nunca es un efecto secundario.
