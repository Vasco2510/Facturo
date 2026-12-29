# Auditoría de la interfaz (bloque 204)

Es para quien hace los bloques de rediseño de la Etapa W (207–213) y el nuevo 248. La auditoría dice qué está peor,
por qué y en qué orden conviene arreglarlo.

**Cómo se hizo (2026-12-25):** las 31 pantallas que recorre `e2e/pantallas.e2e.ts`, capturadas en pc/celular ×
claro/oscuro (`.cache/capturas/`, 124 imágenes, el backend local con los datos de prueba). Se usaron tres insumos:
- los hallazgos de axe guardados en `e2e/axe-base/*.json`;
- una medición del ancho de la página en cada pantalla (`scrollWidth` contra el ancho visible);
- la revisión de cada captura con `docs/UX.md` y `docs/LIBROS.md`.

**Escala:** 1 = roto o confuso · 2 = funciona pero cuesta · 3 = correcto sin más · 4 = bien · 5 = no hay nada que mejorar.

**Los 7 criterios** (`docs/PLAN-REDISENO.md`):

| Sigla | Criterio | Qué mira |
|---|---|---|
| **J** | Jerarquía visual | ¿Se ve primero lo importante? |
| **C** | Consistencia | ¿El mismo problema se resuelve igual en todas partes? |
| **E** | Espaciado | ¿Hay ritmo o hay valores sueltos? |
| **T** | Tipografía | Tamaños, pesos y largo de línea |
| **Co** | Contraste | Hallazgos de axe y lectura en oscuro |
| **S** | Estados | Vacío, error, desactivado y foco |
| **M** | Identidad de marca | ¿Se reconoce Facturo? |

## 1. Lo que se repite en muchas pantallas (arreglar una vez)

| # | Prioridad | Hallazgo | Dónde | Causa / arreglo |
|---|---|---|---|---|
| T1 | **P1** | **Radios y casillas gigantes y centrados**, con la etiqueta debajo y lejos | Promociones, Etiquetas, Importar, Plantilla, Porciones, Registros (y donde haya `type=radio/checkbox` sin clase propia) | `input:where(:not([data-slot])) { width: 100%; padding… }` también alcanza a radio y checkbox, y no hay ninguna regla para ellos. Arreglo: `input[type=radio], input[type=checkbox] { width: auto; padding: 0; min-height: 0 }` más el patrón «control + etiqueta en la misma fila» (Form Design Patterns). Mientras tanto, `Checkbox` de las primitivas |
| T2 | **P1** | **Finanzas › Reportes desborda en el celular: 948 px en una pantalla de 390.** La página entera se encoge y no se lee nada | 4a | La barra de 11 tipos de reporte (`nav.tabs.small`) no se envuelve ni se desplaza. Arreglo: el mismo desplazamiento en una fila que ya tienen las pestañas de módulo bajo 900 px, o un `Select` «Ver por…» en el celular |
| T3 | P2 | Importar desborda 16 px en el celular | 2g | La lista de columnas en `<code>` no se corta. Arreglo: `overflow-wrap: anywhere` en `code` |
| T4 | **P1** | **El aviso «11 productos tienen datos por completar» sale arriba de TODAS las pantallas**, también en Equipo, Finanzas y Respaldo. En el celular ocupa media pantalla | Las 29 pantallas de módulo | Fatiga de alarmas: la persona aprende a no verlo (Nielsen 8, diseño minimalista). Arreglo: solo en Inicio y en Vitrina › Productos/Cargar mi tienda; en el resto, un punto en el mosaico o pestaña. Con «Ocultar hoy» |
| T5 | P2 | Vitrina tiene **13 pestañas** en 2 filas (pc) o en una tira que se desplaza (celular); en el celular la pestaña activa queda fuera de la vista | Vitrina | Ley de Hick. Agrupar: **Productos** (Productos, Registrar, Importar, Plantilla, Cargar mi tienda, Catálogo base, Registros) · **Precios** (Precios y ofertas, Promociones, Mercado, Etiquetas, Porciones) · **Apariencia**. En el celular, desplazar la tira hasta la pestaña activa |
| T6 | P2 | Selector de archivo nativo en inglés («Choose File / No file chosen») | Precios y ofertas, Mercado | Es el texto del navegador. Arreglo: input oculto más un `Button` «Elegir foto/archivo» y el nombre elegido al lado (como ya hace Importar) |
| T7 | P2 | Fechas en formato de EE. UU. («mm/dd/yyyy», «December 2026») | Promociones, Registros, Turnos, Actividad, Para el contador | Es el idioma del navegador del e2e. En un equipo en español sale bien, pero el mes del contador debe formatearse con `es-PE` y no depender del equipo |
| T8 | P2 | Las cifras de la cabecera de cada pantalla (StatCards) salen con borde izquierdo de color y etiquetas en MAYÚSCULAS en unas y en minúsculas en otras | Movimiento del día, Cierre, Por pagar, Reportes, Para el contador | Consistencia: pasar a `StatCard` (bloque 202) |
| T9 | P2 | Títulos de pantalla con tres estilos: «Movimiento del día» partido en 2 líneas junto a la fecha, «Flujo de caja» centrado, el resto a la izquierda | Movimiento del día, Cierre, Flujo de caja | Pasar a `PageHeader` con la fecha en `actions` |
| T10 | P2 | Contraste: 19 pantallas con hallazgos en claro (sobre todo texto gris sobre fondo suave y botones desactivados) y 10 en oscuro | Registros 33, Productos 16, Movimiento del día 16, Apariencia 15, Configuración 13 | Llevar `--muted` a los tokens probados (`mutedText`) y que los desactivados no bajen de 3:1 en el texto |
| T11 | P3 | «Dueño – Dueño» en la cabecera cuando el nombre de la persona es igual a su rol | Cabecera | Mostrar el rol solo si es distinto del nombre |
| T12 | P3 | `nested-interactive` (17): casilla dentro del `summary` de cada categoría | Plantilla | La casilla va al lado del `summary`, no dentro (Inclusive Components) |
| T13 | P3 | Botones de acción de distinto tamaño y peso en la misma vista (Descargar plantilla en 3 columnas separadas; Exportar CSV suelto a la derecha) | Importar, Turnos, Actividad, Reportes | Un primario por vista; los secundarios juntos (Refactoring UI) |

## 2. Calificación por pantalla

Las filas tachadas (~~T…~~) se arreglaron en el bloque 248 y se recalificaron con sus capturas de antes/después.

| Pantalla | J | C | E | T | Co | S | M | Lo más importante |
|---|---|---|---|---|---|---|---|---|
| 0a Inicio | 4 | 4 | 3 | 3 | 4 | 3 | 4 | En pc los mosaicos son chicos y queda media pantalla vacía; «Cambiar el segundo botón» es un texto diminuto. En el celular, bien |
| 0b Menú | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Bien. «Cambiar de usuario» se lee como acción común; va separado y abajo |
| 0c Entrada (¿Quién entra? y PIN) | 4 | 4 | 4 | 4 | 4 | 4 | 4 | **Bloque 210:** el rol solo si es distinto del nombre («Dueño · Dueño» no; «sin PIN: lo creas al entrar»); el campo de PIN tiene etiqueta visible (antes solo el placeholder, que se borra al escribir), dígitos grandes y espaciados, placeholder «······». Pestañas de módulo con `aria-current="page"` y la activa centrada al deslizar (T5 en el celular). Capturas `0-entrada-*` (antes en `.cache/capturas/antes-210/`) |
| 1a Caja | 4 | 4 | 3 | 3 | 4 | 4 | 3 | **Bloque 209:** la venta vacía es una tarjeta con icono, el saludo y qué hacer (lector, «Escanear» o el nombre); «Cancelar venta» solo con productos; los botones desactivados usan los tokens `--st-deshabilitado-*` (texto legible, borde punteado) en vez de opacidad 0.5, en toda la app. Escanear → línea sin cambio (ver PROGRESS). Antes: 4 · 3 · 3 · 3 · 3 · 3 · 3 (`.cache/capturas/antes-209/`) |
| 2a Productos | 4 | 4 | 4 | 3 | 3 | 3 | 4 | **Bloque 207:** título con el total y «Nuevo producto» (primario único); el formulario solo al abrirlo o al editar; búsqueda y lista arriba; «¿Cómo registrar?» y las herramientas de precios al final; cada tarjeta con 2 acciones y el resto en «Más». Antes: 2 · 3 · 2 · 3 · 2 · 3 · 3 (`.cache/capturas/antes-207/`) |
| 2b Registrar | 4 | 4 | 3 | 4 | 4 | 3 | 4 | **Bloque 208:** título «Registrar productos» con lo registrado en la sesión; en la PC la cámara espera a que la pidan (con lector de pistola o de mesa no hace falta). Antes: 4 · 3 · 3 · 4 · 3 · 3 · 3 (`.cache/capturas/antes-208/`) |
| 2c Promociones | 3 | 3 | 3 | 3 | 3 | 3 | 3 | ~~T1~~ (248: radios en fila con su texto). Queda: fechas mm/dd/yyyy |
| 2d Precios y ofertas | 4 | 3 | 3 | 3 | 3 | 3 | 3 | T6: selector de archivo en inglés; el texto de ayuda es largo |
| 2e Etiquetas | 2 | 3 | 3 | 3 | 3 | 3 | 2 | ~~T1~~ (248). Queda: los dos radios no tienen título que diga qué se elige |
| 2f Porciones | 3 | 3 | 3 | 3 | 3 | 3 | 3 | La casilla «Con foto del producto» flota a la derecha (T1) |
| 2g Importar | 3 | 2 | 3 | 3 | 3 | 3 | 3 | ~~T1, T3~~ (248). Queda: 3 botones de descarga repartidos en 3 columnas |
| 2h Plantilla | 4 | 4 | 4 | 3 | 4 | 4 | 4 | **Bloque 208:** ~~T12~~: la casilla del grupo va al lado de «Ver los N productos» (con estado intermedio); «Crear N inactivos» es el primario del título y de una barra fija al marcar; vacío de búsqueda con salida. Antes: 3 · 3 · 3 · 3 · 3 · 3 · 3 |
| 2i Cargar mi tienda | 4 | 4 | 4 | 4 | 4 | 4 | 4 | **Bloque 208:** avance grande arriba; pasos numerados con el siguiente destacado (`aria-current=step`) y su botón como primario; botones «Ir a…» de 44 px. Antes: 4 · 3 · 3 · 3 · 3 · 4 · 3 |
| 2j Catálogo base | 4 | 4 | 3 | 3 | 4 | 4 | 3 | **Bloque 208:** sin nube, `EmptyState` que explica qué es y qué usar mientras; «Agregar uno a mano» salió de la fila de pestañas (en `role=tablist` solo hay pestañas); crédito ODbL al pie. Antes: 3 · 3 · 3 · 3 · 4 · 2 · 3 |
| 2k Registros | 4 | 4 | 4 | 3 | 4 | 4 | 3 | **Bloque 208:** «Descargar CSV» en el título; chips por persona (`aria-pressed`, «sin dato» como texto, no botón desactivado); filtros en una grilla de una fila; vacío con «Quitar filtros»; axe 0 (antes 33). Antes: 2 · 2 · 2 · 3 · 1 · 3 · 3 |
| 2l Mercado | 3 | 3 | 3 | 3 | 3 | 2 | 3 | T6; el comando `npm run precios:mercado` en la pantalla no es para el dueño |
| 2m Apariencia | 4 | 3 | 3 | 3 | 2 | 4 | 4 | Vista previa de Caja y ticket, muy bien. 15 hallazgos de contraste dentro de la vista previa |
| 3a Movimiento del día | 4 | 4 | 4 | 3 | 4 | 3 | 3 | **Bloque 211:** ~~T8, T9~~: `PageHeader` con el día a la derecha y las 6 cifras con `StatCard` en una fila; la tabla «Contra ayer» en `ScrollRegion` (210). Antes: 3 · 2 · 3 · 3 · 2 · 3 · 3 (`.cache/capturas/antes-211/`) |
| 3b Historial | 3 | 3 | 3 | 3 | 4 | 3 | 3 | Correcta; «Exportar» en un desplegable arriba de la búsqueda distrae |
| 3c Cierre | 3 | 2 | 3 | 3 | 3 | 3 | 3 | T8, T9; dos formularios de fondo inicial casi iguales (turno y arqueo) confunden |
| 3d Turnos | 3 | 3 | 3 | 3 | 3 | 3 | 3 | «Exportar CSV» desactivado y solo a la derecha |
| 3e Inventario | 4 | 4 | 3 | 3 | 4 | 3 | 3 | **Bloque 212:** título; las 9 tareas con `SubViews`: botones con `aria-pressed` en la PC y una lista «Tarea» en el celular (T5). Antes: 3 · 3 · 3 · 3 · 3 · 3 · 3 |
| 3f Comprobantes | 4 | 4 | 4 | 3 | 4 | 4 | 3 | **Bloque 211:** `PageHeader` con «Nuevo comprobante»; el vacío dice cómo empezar (foto + datos al lado, o pegar el texto) con «Registrar el primero». Antes: 4 · 4 · 3 · 3 · 4 · 3 · 3 |
| 3g Por pagar | 4 | 4 | 4 | 3 | 4 | 3 | 3 | **Bloque 211:** ~~T8~~: `StatCard` (vencido en rojo, por vencer en aviso); tablas en `ScrollRegion`. Antes: 4 · 3 · 3 · 3 · 3 · 3 · 3 |
| 3h Clientes y fiado | 4 | 4 | 3 | 3 | 4 | 4 | 3 | **Bloque 211:** título; vistas Clientes/Fiado/Dejaron de venir con `aria-pressed`; vacíos con de dónde salen los clientes y cómo fiar; «Por cobrar» con `StatCard`; carga visible en vez de un vacío falso. Antes: 3 · 3 · 3 · 3 · 4 · 2 · 3 |
| 4a Reportes | 4 | 4 | 3 | 3 | 4 | 3 | 3 | **Bloque 212:** título; los 11 tipos en una lista «Ver ventas» en el celular (`SubViews`); ~~T8~~: cifras con `StatCard`. Antes: 3 · 3 · 3 · 3 · 3 · 3 · 3 |
| 4b Para el contador | 4 | 4 | 3 | 3 | 4 | 3 | 3 | **Bloque 212:** ~~T7~~: el mes en una lista con los nombres en español (`monthLabel`, `recentMonths`), no depende del idioma del navegador; título. Antes: 4 · 3 · 3 · 3 · 3 · 3 · 3 |
| 4c Flujo de caja | — | — | — | — | — | — | — | **Bloque 212:** quitada del menú hasta la Etapa E (Nielsen 8): una pestaña que solo decía «Pronto». |
| 5a Usuarios | 4 | 4 | 4 | 3 | 4 | 4 | 3 | Bien. Bloque 213: título de pantalla y «Nuevo usuario» como acción principal con ícono |
| 5b Actividad | 4 | 3 | 4 | 3 | 4 | 4 | 3 | Bloque 213: título de pantalla; cada registro es una tarjeta separada |
| 5c Configuración | 4 | 4 | 4 | 4 | 4 | 4 | 4 | Bloque 213: secciones plegables (Datos abierta, Yape abierta si ya tiene datos), etiquetas de 16 px, botón «Elegir foto del QR» en español, barra «Guardar» fija y lo de «En este equipo» bajo su propio título. Axe limpio con 3 temas |
| 5d Respaldo | 4 | 3 | 4 | 3 | 3 | 4 | 4 | Bloque 213: título de pantalla; la tarjeta queda alineada a la izquierda (máx. 48 rem) como las demás |

**Promedios:** J 3.2 · C 2.9 · E 2.7 · T 3.0 · Co 3.1 · S 3.0 · M 3.1.

Lo más débil es **espaciado y consistencia**. Casi todo eso sale de los hallazgos transversales T1, T4, T5, T8 y T9. La
marca está pareja pero sin carácter propio, y eso lo trabaja el bloque 206.

**Las que mejor están:** Menú, Registrar, Cargar mi tienda, Comprobantes, Apariencia (vista previa).

**Las que peor están:** Reportes en el celular, Plantilla, Registros y Productos.

### Después del bloque 248
Hechos: T1 (radio y casilla), T2 y T3 (desbordes), T4 (el aviso solo en Registrar, Importar, Plantilla, Cargar mi
tienda, Catálogo base y Registros, con «Ocultar hoy») y T11 (cabecera). `pantallas.e2e.ts` ahora falla si una pantalla
es más ancha que la vista. La base de axe se reescribió: en pc claro quedan 4 hallazgos (antes 19) y en celular oscuro 5
(antes 10). Los demás ya se habían corregido en bloques anteriores, pero la base nunca se había bajado.

## 3. Orden de la Etapa W, ajustado

1. **Bloque nuevo 248, «Arreglos transversales de la auditoría»**, antes de 205. Son arreglos chicos que mejoran casi
   todas las pantallas de una vez y no dependen de los tokens:
   - T1 (radios y casillas);
   - T2 y T3 (desbordes), con la medición del ancho agregada a `pantallas.e2e.ts` para que un desborde nuevo falle;
   - T4 (aviso solo donde corresponde);
   - T11 (nombre repetido en la cabecera).
2. 205 tokens y 206 identidad, sin cambios.
3. **207 Productos** sigue primero: es la pantalla con más carga (2a). Va con la agrupación de Vitrina (T5).
4. **208 Registrar…** incluye Plantilla y Registros, que son las peores del grupo.
5. **209 Caja**, **210 Login y navegación** (T5 en el celular: la pestaña activa a la vista; T11).
6. **211 Cuentas** (T8, T9, T6 en Comprobantes) y **212 Finanzas** (T7; ocultar Flujo de caja mientras diga «Pronto»).
7. **213 Equipo** (Configuración con secciones plegables, T10).

Cada bloque W cierra con:
- su fila de la §2 recalificada (con la captura de antes y la de después);
- los hallazgos de axe de esa pantalla bajados en `e2e/axe-base/*.json` (`AXE_ACTUALIZAR=1`), nunca subidos.
