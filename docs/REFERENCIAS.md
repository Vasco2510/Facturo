# Referencias de diseño para Facturo

Es para quien rediseña una pantalla (Etapa W, bloques 204–213), sea persona o agente. Antes de dibujar, mira cómo lo
resuelven otros. Luego toma **un patrón concreto**, nunca el aspecto de una marca: los colores, el logotipo y las
ilustraciones son de cada empresa. La norma de uso es `docs/UX.md` y los libros están en `docs/LIBROS.md`.

Investigado el 2026-12-25 (bloque 203). Todo lo de esta lista es gratis salvo que diga lo contrario.

## 1. Galerías de pantallas reales

| Recurso | Costo | Qué tiene | Para qué sirve en Facturo |
|---|---|---|---|
| [Mobbin](https://mobbin.com) | De pago. El plan gratis es limitado y el completo necesita una cuenta de V45C0 (`[necesita a V45C0: pago]`) | Capturas y recorridos de apps reales publicadas (iOS, Android, web), buscables por patrón («checkout», «empty state», «onboarding») | La mejor fuente de flujos completos. Sin cuenta se usan las alternativas de abajo |
| [Page Flows](https://pageflows.com) | Mayormente de pago | Recorridos grabados de apps reales; absorbió a Screenlane | Ver un flujo entero, por ejemplo cómo otra app registra un producto |
| [Refero](https://refero.design) | Plan gratis pequeño | Pantallas de apps web y móviles, buscables por patrón | Tablas, filtros y formularios de back office |
| [The Component Gallery](https://component.gallery) | Gratis | El mismo componente (tabs, toast, tabla, stepper…) en decenas de sistemas de diseño | Antes de crear un componente nuevo: ver nombres, estados y accesibilidad |
| [Dribbble](https://dribbble.com) / [Behance](https://www.behance.net) | Gratis | Conceptos de diseñadores | **Con cuidado**: son ideas, no productos probados con usuarios. Sirven para el ánimo visual, no para el flujo |

Las comparativas de alternativas a Mobbin ([Mobbin](https://mobbin.com/compare/best-mobbin-alternatives),
[Toolworthy](https://www.toolworthy.ai/blog/mobbin-alternatives), [21st.dev](https://21st.dev/blog/mobbin-alternatives))
las escriben empresas que compiten entre sí. Se leen como pistas, no como un ranking.

## 2. Puntos de venta y back office

| Producto | Fuente | Qué se toma | Dónde va en Facturo |
|---|---|---|---|
| **Square for Retail** | [Item grid (Visual Browse)](https://squareup.com/ca/en/townsquare/visual-browse) · [Navegar la app](https://my.squareup.com/help/us/en/article/7751) | Cuadrícula de mosaicos editable: un mosaico de producto lo agrega con un toque y no abre su ficha; hay mosaicos de categoría y de atajo (descuento, cliente, vaciar). Las páginas se renombran. Fotos grandes, porque se reconocen más rápido que el texto. Los atajos clave van arriba de la cuadrícula | Caja: teclas rápidas (`quickKeys`) y «Sin código» (`BulkCash`) como mosaicos con foto; los atajos (descuento, fiado, cliente) en una fila fija arriba. Bloque 209 |
| **Shopify POS** | [POS UI extensions](https://shopify.dev/docs/api/pos-ui-extensions/latest) · [Polaris web components](https://shopify.dev/docs/api/pos-ui-extensions/latest/polaris-web-components) | Un catálogo corto de componentes para la tienda: Button, Tile, Banner, Modal y campos de fecha, número y elección. El estilo sale del contexto y no de cada pantalla | Lo mismo que el bloque 202: pocas piezas (`components/facturo`), cada pantalla las combina y nadie pinta a mano. El «Tile» de Shopify equivale a los mosaicos de Inicio |
| **Shopify Polaris (admin)** | [polaris.shopify.com](https://polaris.shopify.com) | Back office: tablas con filtros arriba y acciones por lote, páginas de detalle con columnas principal y lateral, estados vacíos que dicen qué hacer | Vitrina › Productos (bloque 207), Comprobantes y Por pagar (bloque 211) |
| **Loyverse** (gratis, muy usado en bodegas y minimarkets) | [Funciones](https://loyverse.com/features) · [Ordenar la pantalla de venta](https://help.loyverse.com/help/how-arrange-sale-screen-loyverse) · [Manual (PDF)](https://help.loyverse.com/sites/default/files/loyverse-pos-manual-en.pdf) | En tablet, página «Todos» alfabética más páginas propias; en el celular, «Favoritos» en lugar de páginas. Vende sin internet y sincroniza después. El back office web tiene reportes (ingreso, ticket promedio, ganancia, más vendidos) y exporta todo a CSV | Confirma dos decisiones de Facturo: offline primero y CSV en todas las listas. En el celular, Caja con favoritos y no con páginas. El reporte del día imita sus 4 cifras |
| **Toast** (restaurantes, equipo de mano) | [Toast Go](https://pos.toasttab.com/blog/why-we-built-toast-go) · [Opciones de la pantalla](https://doc.toasttab.com/doc/platformguide/adminUiOptionsReference.html) | Pensado para usar con una mano y de pie. Los atajos de la pantalla de pedido se activan o desactivan desde la administración. Aviso al mesero cuando algo está listo | El dueño elige qué atajos ve el vendedor (ya existe con los permisos; falta en la Caja, bloque 209). Aviso visible y vibración cuando cambia algo que la persona espera |

Las cifras de velocidad que publican Square y Toast las da el propio fabricante. No se citan como prueba.

## 3. Sistemas de diseño abiertos

| Sistema | Qué se toma | Dónde |
|---|---|---|
| [shadcn/ui](https://ui.shadcn.com) y sus [blocks](https://ui.shadcn.com/blocks) (gratis; `npx shadcn add dashboard-01`, `sidebar-07`…) | Las primitivas que ya usamos (bloque 201) y secciones armadas: panel con cifras y gráfico, barra lateral, inicio de sesión. Se copian al repositorio y se adaptan a los tokens `--sh-*` | Finanzas (panel, bloque 212), Equipo (213), entrada y CloudGate (210). Los sitios de terceros ([shadcnblocks.com](https://shadcnblocks.com), [shadcnstudio](https://shadcnstudio.com)…) tienen bloques de pago: **no** se usan sin revisar la licencia (`docs/PAQUETES.md`) |
| [GOV.UK Design System](https://design-system.service.gov.uk) | Los formularios más probados con usuarios que existen: una pregunta por pantalla cuando es complejo, error arriba con un resumen que enlaza al campo, etiquetas siempre visibles, «Continuar» en vez de «Enviar» | Registrar producto (bloque 208), Comprobantes (211), PIN y recuperación (210). `Field` del bloque 202 ya sigue su orden: etiqueta → control → error → ayuda |
| [Material Design 3](https://m3.material.io) | Tamaños táctiles (48 dp), estados (hover, foco, presionado, desactivado) y movimiento | Revisión de los tokens del bloque 205 |
| [Nielsen Norman Group](https://www.nngroup.com/articles/) | Artículos con estudios sobre tablas, estados vacíos, mensajes de error y confirmaciones | Para justificar una decisión en la auditoría (bloque 204) |

## 4. Cómo se usa este documento
1. Antes de rediseñar una pantalla, busca su patrón en §1–§3 y anota en el bloque qué tomaste y de dónde.
2. Toma el **comportamiento** (qué pasa al tocar, qué se ve vacío, cómo avisa) y no la apariencia de la marca.
3. Si el patrón choca con `docs/UX.md` («la persona apurada con una mano»), gana UX.md.
4. Si un recurso cambia de precio o desaparece (UX Archive ya cerró), actualiza la tabla.
