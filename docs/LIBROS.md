# Libros que guían Facturo

Es para quien diseña o programa Facturo. Cada libro se reduce a **reglas concretas** y al **lugar exacto de Facturo
donde se aplican**. No es una lista de lecturas. Las reglas de uso que ya están en `docs/UX.md` (Norman, Nielsen,
Shneiderman) no se repiten aquí: aquí va lo que esos tres no cubren. Las referencias de productos están en
`docs/REFERENCIAS.md`.

Bloque 203, 2026-12-25. Las ediciones citadas son las vigentes al escribirlo.

## Diseño de interfaz

### Refactoring UI — Adam Wathan y Steve Schoger (autoeditado, 2018)
Lo publican los autores de Tailwind, no una editorial, pero es el manual práctico más citado para quien programa y diseña.

| Regla | Dónde se aplica en Facturo |
|---|---|
| La jerarquía se marca con peso y color antes que con tamaño: lo secundario va en `muted-foreground`, no más chico | `StatCard`: la etiqueta en gris y la cifra fuerte. Revisar las listas de Vitrina, donde todo tiene el mismo peso (bloque 207) |
| Una escala fija de espacios y tamaños, sin valores sueltos | Bloque 205: espacios en múltiplos de 4 y escala tipográfica. Las pantallas nuevas solo usan `gap-*` de Tailwind |
| Menos bordes: separar con espacio, fondo o sombra | Tablas y tarjetas de Cuentas (bloque 211); ya lo hace `--surface-*` de `domain/surface.ts` |
| El botón principal es uno por vista; los demás, secundarios o de texto | Formularios de Registrar y Comprobantes: «Guardar» lleno y el resto `outline` o `ghost` (bloques 208 y 211) |
| Los estados vacíos son una oportunidad: dicen qué hacer | `EmptyState` (bloque 202) con un título, una frase y una acción; se usa en cada lista vacía |

### Don't Make Me Think, Revisited — Steve Krug (New Riders, 3.ª ed., 2014)
| Regla | Dónde |
|---|---|
| La gente no lee, escanea: títulos cortos, frases cortas, la palabra clave primero | Ayudas de `Field`: una línea. Mensajes de error «El código debe tener 8, 12 o 13 dígitos», no «Error de validación» |
| Lo que se puede tocar debe verse tocable sin pensar | Ningún texto suelto hace de botón; los enlaces de la cabecera llevan subrayado (`header button.link`) |
| Quitar la mitad de las palabras, y luego la mitad de lo que queda | Auditoría (bloque 204): todo texto de más de 2 líneas en una pantalla de trabajo es un hallazgo |
| Prueba de usabilidad barata: 3 personas, una mañana, tareas reales | Con V45C0 y su vendedor, cuando la Caja rediseñada esté lista (bloque 209): vender 3 productos, uno sin código, y cobrar con fiado. `[necesita a V45C0: en persona]` |

### Laws of UX — Jon Yablonski (O'Reilly, 2.ª ed., 2024)
| Ley | Regla en Facturo |
|---|---|
| **Fitts** (lo grande y cercano se toca más rápido) | Botones de la Caja de al menos 44 px (`--tap`); «Cobrar» abajo y al alcance del pulgar en el celular (bloque 209) |
| **Hick** (más opciones, más tiempo para decidir) | Inicio muestra solo los mosaicos que el permiso deja (`domain/home.ts`); los ajustes avanzados van en `<details>` |
| **Jakob** (la gente espera que funcione como las apps que ya usa) | Atrás del celular cierra el diálogo primero (`backNav.ts`); el carrito funciona como en Square y Loyverse (ver REFERENCIAS) |
| **Doherty** (responder en menos de 400 ms mantiene el ritmo) | Escanear → producto en el carrito sin espera visible; si algo pasa de 1 s, «Guardando…». Se mide en el e2e de la Caja (bloque 209) |
| **Miller / chunking** | Códigos y montos agrupados al mostrarlos; el PIN es corto (6 dígitos) y la casilla dice cuántos faltan (`PinField`, `PIN_HINT`) |
| **Ley de la región común / proximidad** | `Section` y `Field` agrupan etiqueta, campo y ayuda; el error va pegado al campo |
| **Peak-end** | El final de la venta (ticket, pitido, «Venta B001-120 guardada») es lo que se recuerda: tiene que ser claro y amable |

### Designing Interfaces — Jenifer Tidwell, Charles Brewer y Aynne Valencia (O'Reilly, 3.ª ed., 2020)
| Patrón | Dónde |
|---|---|
| **Lista y detalle** (*two-panel selector*) | Vitrina › Productos en pc: lista a la izquierda y ficha a la derecha; en el celular, la ficha en un panel (`Sheet`) (bloque 207) |
| **Asistente por pasos** (*wizard*) solo cuando el orden importa | Registrar (escanear → dictar → revisar) ya lo es; Comprobantes no, porque se llena en cualquier orden |
| **Tabla con filtros y acciones en lote** | Comprobantes y Productos: filtros arriba, selección y «Cambiar precio a 12» (bloques 207 y 211) |
| **Edición en el lugar** | Precio y stock editables en la fila, con `MoneyInput`, sin abrir la ficha |
| **Paneles de cifras** (*dashboard*) con pocas cifras y su comparación | Movimiento del día y Finanzas: hoy contra ayer y la semana pasada, ya existe; se pasa a `StatCard` (bloques 211–212) |

### Inclusive Components — Heydon Pickering (Smashing Magazine, 2019)
| Regla | Dónde |
|---|---|
| Un interruptor es un `button` con `aria-pressed` o un `switch`, nunca un `div` con clic | Primitivas `Switch` y `Checkbox` de Radix (bloque 201); revisar los botones-pestaña viejos (`.tabs button.selected`) en la auditoría |
| Pestañas de verdad (`tablist`/`tab`) solo si cambian de panel en el sitio; si navegan, son enlaces | Las sub-pestañas de los módulos navegan: revisar el rol en el bloque 210 |
| Notificaciones en una región `aria-live`, sin robar el foco | Toaster «Avisos» (Sonner, bloque 201); el aviso de código repetido de la Caja tiene que anunciarse |
| Tablas ordenables: el botón dentro del `th` y `aria-sort` en el `th` | `DataTable` (bloque 202) |
| No ocultar el foco; el anillo es parte del diseño | `--focus-ring` de `surface.ts`, probado ≥ 3:1 |

### Atomic Design — Brad Frost (autoeditado, 2016)
| Regla | Dónde |
|---|---|
| Átomos → moléculas → organismos → plantillas → páginas | Primitivas (`components/ui`) → componentes de Facturo (`components/facturo`) → pantallas. Una pantalla no usa Tailwind suelto para algo que ya es un componente |
| La biblioteca viva es la fuente de verdad | `diseno.html` (bloque 202): un componente nuevo entra primero al catálogo con todos sus estados y luego a la pantalla |

### Form Design Patterns — Adam Silver (Smashing Magazine, 2018)
| Regla | Dónde |
|---|---|
| Etiqueta siempre visible, arriba del campo; el *placeholder* no es etiqueta | `Field` (bloque 202). Hallazgo para la auditoría: buscadores con solo *placeholder* |
| Validar al salir del campo y al enviar, no a cada tecla | `MoneyInput`: avisa al salir (`touched`), no mientras se escribe |
| Al enviar con errores: un resumen arriba que enlaza a cada campo y el foco en el resumen | Comprobantes y Registrar (bloques 208 y 211): hoy los errores salen sueltos |
| Pedir lo mínimo; lo opcional se marca «(opcional)», no lo obligatorio con * | «Costo (opcional)» en el catálogo; aplicarlo en la ficha de producto |
| Un campo, un dato: no partir el teléfono, la fecha o el PIN en varias casillas | Ya se cumple: `PinField` es una sola casilla numérica de 6 (`maxLength`), que también pega bien desde el portapapeles |
| Botones con verbo y objeto: «Guardar producto», «Anular venta» | `ConfirmDialog`: el botón repite la acción del título, nunca «Aceptar» |

## Ingeniería

### The Pragmatic Programmer — David Thomas y Andrew Hunt (Addison-Wesley, ed. 20.º aniversario, 2019)
| Regla | Dónde |
|---|---|
| **DRY**: cada conocimiento en un solo lugar | Las reglas de negocio viven en `src/domain/` y se reflejan en SQL con pruebas que comparan los dos lados (p. ej. `openAccess.test.ts` contra la migración 0038) |
| **Ortogonalidad**: cambiar una cosa no rompe otra | `repository.ts` como contrato; las mismas pruebas corren sobre el backend local y el de la nube (`*Contract.test.ts`) |
| **Balas trazadoras**: un camino de punta a punta antes que capas perfectas | Cada bloque es dominio + prueba + pantalla + e2e, y se publica |
| **No vivir con ventanas rotas** | El lint es deuda contada (`eslint.config.js`): el número de avisos solo puede bajar |
| **Programar con intención**: no depender de la suerte | Ejemplo del bloque 202: el estilo de la pestaña «funcionaba» por una regla global vieja; al aislarla salió el contraste real y se corrigió con un token probado |

### Accelerate — Nicole Forsgren, Jez Humble y Gene Kim (IT Revolution, 2018)
| Regla | Dónde |
|---|---|
| Las 4 métricas: frecuencia de despliegue, tiempo de entrega, tasa de fallos de cambio y tiempo de recuperación | Bloque 215 (CI): medirlas desde los runs de GitHub y los builds de Cloudflare; anotarlas en PROGRESS cada etapa |
| Lotes pequeños e integración continua al tronco | Un commit por bloque en `desarrollo`, PR a `main` cuando pasan las pruebas; Workers Builds publica cada push |
| Pruebas automáticas confiables como base, no como extra | `npm test` + build + e2e antes de «hecho»; un e2e inestable se arregla, no se repite hasta que pase |
| Arquitectura con poco acoplamiento para desplegar sin pedir permiso | Backend elegible (`VITE_BACKEND`), app sin conexión primero, Worker de precios independiente |
| Cultura generativa: el error se cuenta y se aprende | PROGRESS registra lo que falló y por qué, no solo lo que salió bien |
