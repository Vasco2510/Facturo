# 1. Etapas y bloques

## Etapas
Una etapa es un conjunto de funciones que el dueño puede usar al terminar, como «Cuentas», «Granel» o «Catálogo base». En
Facturo fueron de 4 a 10 bloques cada una. Hay detalle en [`docs/ROADMAP.md`](../ROADMAP.md) § Etapas.

- **Primero lo que permite trabajar a la primera tienda (MVP):** vender, cargar productos rápido, vender sin código, saber qué pedir. Lo vistoso va después.
- **Cada etapa termina con su bloque SQL:** una migración nueva que repite en Postgres las reglas nuevas de la app, sus pruebas en `supabase/tests/` y una fila en `supabase/README.md`. Así la nube nunca queda atrás de la app local.
- **Cada etapa grande tiene su repaso:** un bloque que recorre todo de punta a punta, por ejemplo `src/data/stageSJourney.test.ts`, con roles distintos y en los dos backends.
- **Las etapas de forma van al final:** rediseño, CI y playbook se hicieron con la app ya completa. Un rediseño temprano se rehace dos veces.

## Bloques
Un bloque es lo que un agente termina en 20–60 minutos sin ayuda. Tiene:

```markdown
123. [todo] **Título corto en lenguaje del dueño.** Qué se hace, con los nombres de archivos o funciones si se sabe
     (`domain/purchaseDocs.ts`, pantalla Cuentas › Comprobantes). Qué NO entra si hay duda.
     Terminado: pruebas de X e Y; la pantalla en la prueba de humo.
```

### Cómo escribir un buen «Terminado:»
| Bien | Mal |
|---|---|
| «pruebas de `shiftCash` con devoluciones y anuladas» | «la caja funciona bien» |
| «e2e `pedidos.e2e.ts` pasa en los 4 proyectos» | «probado» |
| «la migración pasa `sql-test.sh` y está en `db-check.sql`» | «subido a Supabase» |
| «capturas en 3 temas sin hallazgos nuevos de axe» | «se ve bonito» |

### Estados
`[todo]` · `[en curso desde AAAA-MM-DD HH:MM UTC]` · `[hecho AAAA-MM-DD]` · `[necesita a <dueño>: motivo]`

- Un bloque `[en curso]` con más de 50 minutos sin avance se considera abandonado y otro agente lo retoma.
- `[necesita a …]` es para lo que de verdad requiere al dueño: pagar, elegir entre proveedores o probar en su celular. Se marca, se anota en PROGRESS y se sigue con el siguiente bloque. No se espera.

### Qué tamaño
- **Más de 60 minutos:** se parte. Por ejemplo, «Comprobantes» fue 123 (datos), 124 (pantalla), 125 (aplicar a stock), 126 (leer texto), 127 (por pagar) y 128 (lista y CSV).
- **Menos de 20 minutos:** se junta con otro de la misma pantalla.
- **Investigación** (precios de proveedores de IA, OCR, SUNAT): es un bloque propio que termina en un documento con la decisión recomendada, no en código.

### Pedidos del dueño en medio
Cuando el dueño pide algo nuevo, se escribe como bloque en su lugar del orden; normalmente va primero si lo pidió. No
se hace «al paso» dentro de otro bloque, porque rompe el criterio de terminado y la bitácora.
