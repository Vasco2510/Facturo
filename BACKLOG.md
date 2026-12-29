# Backlog — bloques de trabajo

Cada bloque dura entre 20 y 60 minutos y deja la app funcionando. Están en orden: se toma siempre el
primero disponible.

## Cómo tomar un bloque (para cada sesión o agente)
1. Lee `CLAUDE.md`, `docs/ROADMAP.md`, este archivo y la entrada más nueva de `PROGRESS.md`.
2. Elige el **primer** bloque con estado `[todo]`, o uno `[en curso desde …]` con más de 50 minutos sin
   avance (la sesión anterior se cortó). Salta los `[hecho …]` y los `[necesita a V45C0 …]`.
3. Cámbiale el estado a `[en curso desde AAAA-MM-DD HH:MM UTC]` **antes** de empezar (el scheduler puede
   hacerlo por ti al lanzarte; si ya está en curso con tu bloque, sigue).
4. Haz el bloque con su criterio de terminado. Agrega o ajusta pruebas en `src/**/*.test.ts`.
5. Corre `npm test` y `npm run build` (y `bash scripts/sql-test.sh` si tocaste `supabase/`). Deben pasar.
6. Marca `[hecho AAAA-MM-DD]`, agrega una entrada arriba en `PROGRESS.md` y actualiza README/ROADMAP si cambió
   algo que el usuario ve.
7. **Git:** trabaja en la rama `desarrollo`. Al terminar, un commit `Bloque N: título` con todo el bloque
   (incluidos BACKLOG y PROGRESS) y `git push origin desarrollo`. Desde el 2026-12-25 se puede unir el PR
   `desarrollo → main` cuando pasan las pruebas y el build; evita `--force`.
8. **Paquetes npm:** se pueden instalar si cumplen `docs/PAQUETES.md` (licencia permitida, motivo en PROGRESS, lockfile
   en el commit).
9. **Permisos (V45C0, 2026-12-25): todo está permitido menos pagar servicios.** Se puede publicar la app, cargar
   secretos desde `.env.local`, aplicar migraciones al proyecto real (con respaldo), usar planes y cuentas gratis.
   Si un paso cuesta dinero, o necesita de verdad una decisión o la presencia del dueño: márcalo
   `[necesita a V45C0: motivo]`, anótalo en `PROGRESS.md`, haz commit y pasa al siguiente. Ninguna clave en el repo
   (es público). Un bloque por agente: al terminarlo, detente (el scheduler lanza el siguiente).

Estados posibles: `[todo]` · `[en curso desde AAAA-MM-DD HH:MM UTC]` · `[hecho AAAA-MM-DD]` · `[necesita a V45C0: …]`

---

0. [hecho 2026-12-16] **Base del proyecto.** Spec, esquema SQL, caja con escaneo, cobro, DNI, registro de ventas y kardex.

1. [hecho 2026-12-16] **Sección Admin.** Botón "Admin" en la cabecera que abre una sección con su propio menú:
   Productos, Inventario, Configuración del negocio (y luego Reportes). Mover ahí la pestaña Productos actual;
   la caja queda solo con Caja e Historial. Mientras no haya login, proteger Admin con un PIN de 4 a 6 dígitos
   guardado como hash SHA-256 en la configuración (PIN inicial `0000`, pedir cambiarlo la primera vez). Dejar
   claro en el código que el PIN es solo una barrera local y que el control real llega con el login (bloque 28).
   Terminado: pruebas del hash y la verificación del PIN.

2. [hecho 2026-12-16] **Productos (ERP básico).** En Admin › Productos: crear, editar, desactivar (nunca borrar si tiene
   ventas), categoría, costo opcional y búsqueda. Cada cambio de precio guarda un historial
   (`priceChanges`: producto, precio anterior, nuevo, usuario, fecha) visible en la ficha. Añadir al contrato
   `PosRepository` (`listPriceChanges`) e implementarlo en `LocalRepository`, con migración de datos guardados.
   Terminado: pruebas del historial de precios y de la desactivación.

3. [hecho 2026-12-16] **Inventario: ingreso y ajustes por escaneo.** En Admin › Inventario: una hoja de recepción donde se
   escanean varios productos seguidos con su cantidad (como la caja, pero sumando stock), con proveedor y
   número de guía/factura opcionales; al confirmar, un movimiento `purchase` por línea. También ajuste por
   conteo físico con motivo obligatorio (movimiento `adjustment`). Reusar `ScanInput` y `CameraScanner`.
   Terminado: función pura de la hoja de recepción con pruebas.

4. [hecho 2026-12-16] **Configuración del negocio (datos).** Modelo `Settings` en `src/domain/settings.ts` con valores por
   defecto: nombre del negocio, RUC, dirección, teléfono, pie del ticket, moneda. `getSettings` /
   `saveSettings` en `PosRepository` y `LocalRepository` (con migración: datos viejos reciben los valores por
   defecto). Formulario en Admin › Configuración. Terminado: pruebas de valores por defecto, validación (RUC)
   y migración.

5. [hecho 2026-12-16] **Marca: colores.** En Admin › Configuración › Apariencia: color principal, fondo, texto y acento,
   aplicados en toda la app como variables CSS (`--accent`, `--bg`, `--text`…) al cargar y al guardar, con vista
   previa en vivo, aviso si el contraste texto/fondo es bajo (WCAG AA, 4.5:1) y botón "Restaurar". También
   actualizar `theme-color`. Terminado: pruebas de la función de contraste y de la conversión a variables CSS.

6. [hecho 2026-12-16] **Marca: logo e íconos.** Subir el logo desde el celular o la PC; redimensionarlo con canvas a máx.
   256 px y guardarlo como data URL en la configuración (en Supabase irá a Storage, bloque 27). Mostrarlo en la
   cabecera y en el ticket, y usarlo como favicon. Validar tipo (PNG, JPG, SVG, WebP) y tamaño (máx. 1 MB antes
   de reducir). Terminado: pruebas de la validación.

7. [hecho 2026-12-16] **Marca: tipografía.** Elegir la fuente desde una lista de pilas seguras que no requieren internet
   (sistema, serif, redondeada, monoespaciada) y el tamaño base (pequeño, normal, grande), aplicados en toda la
   app. Dejar anotado como bloque futuro el uso opcional de Google Fonts. Terminado: pruebas del mapeo opción → CSS.

8. [hecho 2026-12-16] **Carrito persistente.** Si se recarga o se cierra la pestaña a media venta, el carrito vuelve.
   Guardar en `localStorage` (`pos-app/cart`), limpiar al confirmar o cancelar. Terminado: prueba del helper
   de serialización + comportamiento descrito en PROGRESS.

9. [hecho 2026-12-16] **Pagos mixtos.** En el diálogo de cobro, permitir varias líneas de pago (p. ej. S/ 20 efectivo +
   resto Yape) con "Agregar otro medio"; el vuelto solo aplica al efectivo. El dominio ya acepta varios pagos
   (`paymentsCover`). Terminado: helper `buildPayments` con pruebas (suma exacta, vuelto, error si falta o sobra).

10. [hecho 2026-12-16] **Anular venta.** `voidSale(saleId, reason, user)` en `PosRepository` y `LocalRepository`: estado
   `voided`, motivo, quién y cuándo, y un movimiento `void` (+cantidad) por línea que devuelve el stock.
   Botón "Anular" en Historial con confirmación y motivo obligatorio. No se puede anular dos veces.
   Terminado: pruebas de stock devuelto, kardex y doble anulación.

11. [hecho 2026-12-16] **Devolución parcial.** Devolver algunas unidades de una venta: movimientos `return`, registro de
   la devolución con monto a reembolsar, y no permitir devolver más de lo vendido. Terminado: pruebas.

12. [hecho 2026-12-16] **Cierre de caja del día.** Pantalla "Cierre": número de ventas, total, total por medio de pago,
   efectivo esperado (ventas en efectivo, sin vueltos), anuladas aparte, por cajero. Función pura
   `dailySummary(sales, fecha)` con pruebas.

13. [hecho 2026-12-16] **Exportar CSV.** Descargar ventas (una fila por línea vendida) y kardex por rango de fechas, en
   CSV con `;` y UTF-8 con BOM para que abra bien en Excel. Funciones puras con pruebas.

14. [hecho 2026-12-16] **Búsqueda por nombre en la caja.** Para productos sin código legible: buscar por nombre desde la
   caja y agregar al carrito con un toque. Terminado: función de búsqueda (sin tildes, sin mayúsculas) con pruebas.

15. [hecho 2026-12-16] **Producto no registrado → registrarlo ahí mismo.** Al escanear un código desconocido, ofrecer
   "Registrar" con el código ya puesto (nombre, precio, stock inicial) y agregarlo al carrito al guardar.

16. [hecho 2026-12-16] **Atajos de teclado en PC.** F2 = cobrar, Esc = cerrar diálogo, F4 = cantidad del último producto,
   Supr = quitar el último, Enter en el diálogo = confirmar. Mostrar los atajos en un pie pequeño.

17. [hecho 2026-12-16] **Ticket imprimible.** Vista de ticket de 80 mm (nombre de tienda, #, fecha, cajero, líneas,
    op. gravada, IGV, total, pagos, vuelto, documento del cliente) con `window.print()` y CSS `@media print`.
    Datos de la tienda en una configuración simple (`src/config.ts`).

18. [hecho 2026-12-16] **Stock mínimo y reposición.** Campo `minStock` por producto, aviso en Productos y vista
    "Por reponer". Migrar los datos guardados que no tengan el campo. Pruebas de la migración.

19. [hecho 2026-12-16] **Respaldo y restauración.** Exportar todo el estado local a un `.json` e importarlo (con
    confirmación y validación básica de la forma). Pruebas de validación.

20. [hecho 2026-12-16] **Importar productos desde CSV.** Columnas `codigo;nombre;precio;stock`. Vista previa con
    errores por fila (código duplicado, precio inválido) antes de guardar. Parser con pruebas. El stock
    inicial entra como movimiento `purchase`.

21. [hecho 2026-12-16] **Productos a granel y balanza.** Unidad `kg` con cantidades decimales; leer códigos de balanza
    EAN-13 con prefijo 2x que traen el peso o el precio embebido (formato configurable). Pruebas del parser.

22. [hecho 2026-12-16] **Descuentos con motivo.** Descuento por línea o por venta (monto o %), con motivo y usuario
    guardados en la venta para auditoría; se recalcula IGV sobre el total final. Pruebas.

23. [hecho 2026-12-16] **PWA sin conexión.** Service worker propio (sin paquetes nuevos) que guarde los archivos de la
    app para abrir sin internet; registrar solo en producción. Verificar con `npm run build`.

24. [hecho 2026-12-16] **Completar SQL de Supabase (sin ejecutar).** Políticas RLS por rol (cajero lee y vende solo con
    `register_sale`; admin edita productos), funciones `add_stock_movement` y `void_sale`, vista de cierre
    diario, tablas `settings` (una fila: nombre, colores, fuente, URL del logo) y `price_changes`, bucket de
    Storage `branding` para el logo, y un `supabase/seed.sql` con los productos de ejemplo. Revisar `register_sale` contra RLS
    (probablemente `security definer` con `search_path` fijo y chequeo de rol).

25. [hecho 2026-12-16] **Revisión de calidad.** Repasar errores y textos, accesibilidad (etiquetas, foco tras cada
    escaneo), tamaños táctiles en celular, y limpiar código duplicado. Sin cambiar comportamiento.

---

## Segunda tanda (agregada el 2026-12-16 al terminar los bloques 0 a 25; no necesitan a V45C0)

33. [hecho 2026-12-16] **Reportes (Admin › Reportes).** Rango de fechas; ventas por producto y por categoría (unidades,
    monto cobrado ya con descuentos y devoluciones, margen cuando hay costo), los 10 más vendidos y ventas por
    hora del día. Botón para exportar a CSV. Terminado: pruebas de los cálculos (descuentos repartidos,
    devoluciones restadas, anuladas fuera).

34. [hecho 2026-12-16] **Turnos de caja.** Abrir turno con fondo inicial y cerrarlo con el conteo; se guarda el cierre
    (esperado, contado, diferencia, usuario, hora) y queda en un historial de turnos dentro de Cierre. Migración
    de datos guardados. Terminado: pruebas del cálculo y de la migración.

35. [hecho 2026-12-16] **Etiquetas de góndola con código de barras.** Codificador EAN-13 propio que dibuja SVG (sin
    paquetes), hoja A4 imprimible con nombre, precio y código; elegir productos o "los que cambiaron de precio
    desde una fecha". Terminado: pruebas del codificador contra códigos conocidos.

36. [hecho 2026-12-16] **Aviso de respaldo.** Guardar la fecha del último respaldo descargado y avisar en Admin si pasaron
    más de 7 días o si nunca se hizo. Terminado: pruebas del aviso.

37. [hecho 2026-12-16] **SQL de la segunda tanda.** Llevar a `supabase/migrations/0003_*.sql` lo de los bloques 33 y 34
    (vistas de reportes, tabla de turnos con RLS) y probarlo con `supabase/tests/run_local.sh`.

---

## Tercera tanda (agregada el 2026-12-16 14:57 UTC al terminar la segunda; no necesitan a V45C0)

38. [hecho 2026-12-16] **Clientes (Admin › Clientes).** Buscar por DNI, CE, RUC o nombre; ver sus compras (fecha, #, total,
    estado) y lo que lleva gastado; corregir el nombre. Terminado: pruebas de la búsqueda y del historial.

39. [hecho 2026-12-16] **Promociones por cantidad.** En Admin, reglas por producto: "lleva N, paga M" y "N por S/ X", con
    fechas de vigencia. La caja las aplica sola como descuento de línea con motivo (se ve en el ticket) y no se
    suman a un descuento manual. Terminado: pruebas del cálculo (varias unidades, granel excluido, vigencia).

40. [hecho 2026-12-16] **Espacio del navegador.** Mostrar en Respaldo cuánto ocupan los datos y avisar al acercarse al límite
    de `localStorage`, con el respaldo como salida. Medir cuánto ocupa cada venta y probar la caja con 20 000
    ventas guardadas (tiempo de registrar una venta). Terminado: pruebas del cálculo y la medición anotada.

41. [hecho 2026-12-16] **Inventario valorizado y sin rotación.** En Reportes: valor del stock al costo y a precio de venta,
    productos sin ventas en N días y productos con stock negativo, exportable a CSV. Terminado: pruebas.

42. [hecho 2026-12-16] **Compras por proveedor.** Historial de ingresos de mercadería agrupado por proveedor y documento
    (fecha, productos, cantidades, costo cuando lo hay), desde el kardex. Terminado: pruebas del agrupado.

43. [hecho 2026-12-16] **SQL de la tercera tanda.** Migración `0004_*.sql`: promociones aplicadas en `register_sale` (mismo
    cálculo que la app), vistas de clientes, inventario valorizado y compras por proveedor, con pruebas en
    `run_local.sh`.

44. [hecho 2026-12-16] **Guardar en IndexedDB.** El bloque 40 midió que `localStorage` (≈5 MB) alcanza para unas 2 000
    ventas. Pasar el almacenamiento local a IndexedDB (sin paquetes; cientos de MB) manteniendo el contrato
    `PosRepository`: carga al abrir, escritura de una sola transacción por operación, migración automática
    desde `localStorage` y vuelta atrás si falla. Terminado: pruebas con un IndexedDB falso en memoria y
    la migración probada.

## Cuarta tanda (agregada el 2026-12-16 15:14 UTC al terminar la tercera; no necesitan a V45C0)

45. [hecho 2026-12-16] **Ventas en espera.** Dejar la venta actual "en espera" (por ejemplo, el cliente fue por otro
    producto), atender a otro y retomarla después, como en una caja de supermercado. Varias a la vez, con
    hora y una nota corta; sobreviven a recargar la página. Terminado: pruebas de guardar, retomar y descartar.

46. [hecho 2026-12-16] **Varios códigos por producto.** Un producto puede tener códigos extra (por ejemplo, la unidad y
    el empaque con otro código, o un código viejo del proveedor). Escanear cualquiera encuentra el producto;
    no se permite el mismo código en dos productos. Terminado: pruebas de búsqueda y de choque de códigos.

47. [hecho 2026-12-16] **Bitácora de actividad.** En Admin, una lista de quién hizo qué y cuándo: cambios de precio,
    ajustes de stock, anulaciones, devoluciones, descuentos, promociones, restauraciones y cambios de
    configuración, con filtros por fecha, usuario y tipo, exportable a CSV. Terminado: pruebas.

48. [hecho 2026-12-16] **Unir ventas guardadas aparte.** Si un día la base del navegador no abrió y se vendió igual
    (bloque 44), traer esas ventas y sus movimientos a la base principal sin duplicar (por id), con número
    nuevo y el número original anotado, y recalcular el stock. Terminado: pruebas de la unión.

49. [hecho 2026-12-16] **SQL de la cuarta tanda.** Migración `0005_*.sql`: códigos extra por producto (únicos) y la
    bitácora como vista sobre las tablas existentes, con pruebas en `run_local.sh`.

---

## Quinta tanda (agregada el 2026-12-16 15:29 UTC al terminar la cuarta; no necesitan a V45C0)

50. [hecho 2026-12-16] **Resumen para el contador.** En Admin > Reportes, un resumen por mes con una fila por día: ventas
    válidas, base imponible, IGV, total, anuladas, devoluciones y cobros por medio de pago, más el total del mes.
    Exportable a CSV. Es un resumen interno, no reemplaza la boleta electrónica (bloque 30). Terminado: pruebas
    de los montos (que base + IGV = total y que las devoluciones restan).

51. [hecho 2026-12-16] **Proveedores y pedido sugerido.** Una lista de proveedores (nombre, teléfono, nota) armada con los que
    ya aparecen en las recepciones y editable en Admin. Cada producto puede tener un proveedor habitual. Desde
    "Por reponer", un pedido sugerido por proveedor que se puede copiar como texto o bajar en CSV (no se envía
    nada solo). Terminado: pruebas del pedido sugerido.

52. [hecho 2026-12-16] **Precio por mayor.** Un producto puede tener precios por cantidad (por ejemplo, desde 12 unidades a
    S/ 4.20 c/u). La caja lo aplica sola y lo muestra en la línea y el ticket. No se suma a una promoción: se
    usa lo que le convenga más al cliente. Terminado: pruebas del carrito y del ticket.

53. [hecho 2026-12-16] **Guardado por partes.** Con muchas ventas, cada cobro reescribe todo el estado (bloque 40 midió unos
    420 ms con 20 000 ventas). Guardar las ventas y movimientos por mes en registros separados de la base del
    navegador, para que un cobro solo escriba el mes en curso. Respaldos, restauración y unión siguen iguales.
    Terminado: pruebas de que se lee lo mismo que antes, y la medición repetida.

54. [hecho 2026-12-16] **SQL de la quinta tanda.** Migración `0006_*.sql`: proveedores, proveedor habitual del producto,
    precios por mayor en `register_sale` y la vista del resumen para el contador, con pruebas en `run_local.sh`.

## Sexta tanda (agregada el 2026-12-16 15:50 UTC al terminar la quinta; no necesitan a V45C0)

55. [hecho 2026-12-16] **Arqueo por billetes y monedas.** Al cerrar un turno, contar el efectivo por denominación (billetes de 200, 100,
    50, 20 y 10; monedas de 5, 2, 1, 0.50, 0.20 y 0.10) y que el total llene "contado". El conteo queda guardado con el turno
    y sale en el reporte del turno. Terminado: pruebas del cálculo y de que el turno guarda el conteo.

56. [hecho 2026-12-16] **Ganancia por producto.** En Admin › Reportes, por período: unidades vendidas, venta neta (sin IGV), costo y
    ganancia por producto y por categoría, con el costo que tenía el producto al momento de vender (guardarlo en la línea
    de la venta desde ahora). Los productos sin costo se muestran aparte. Exportar CSV. Terminado: pruebas del cálculo.

57. [hecho 2026-12-16] **Vencimientos.** En la recepción de mercadería, fecha de vencimiento opcional por línea. En Inventario, una lista
    "Vence pronto" (próximos 30 días, configurable) y "Vencidos", con el stock que podría quedar de esa recepción
    (aproximado: lo recibido menos lo vendido después, primero lo más antiguo). Terminado: pruebas del cálculo.

58. [hecho 2026-12-16] **Fiado (cuentas por cobrar).** Medio de pago "Fiado" que pide cliente con documento y nombre; el cliente
    acumula saldo. En Admin › Clientes: quién debe y cuánto, registrar abonos (con medio de pago; el efectivo entra al turno)
    y el estado de cuenta. Tope de fiado opcional por cliente. Terminado: pruebas de saldo, abonos y tope.

59. [hecho 2026-12-16] **SQL de la sexta tanda.** Migración `0007_*.sql`: conteo por denominación del turno, costo en la línea de venta y
    vista de ganancia, vencimientos de recepción y vista "vence pronto", fiado (saldos, abonos y tope), con pruebas en
    `run_local.sh`.

## Séptima tanda (agregada el 2026-12-16 16:07 UTC al terminar la sexta; no necesitan a V45C0)

60. [hecho 2026-12-16] **Fiado en el cierre y comprobante de abono.** El cierre del día muestra lo fiado y los abonos del día (por medio
    de pago), aparte de lo cobrado. Al registrar un abono se puede imprimir un comprobante simple con el saldo que queda.
    Terminado: pruebas del cierre con fiado y abonos, y del texto del comprobante.

61. [hecho 2026-12-16] **Antigüedad de lo fiado.** En Admin › Clientes › Fiado, cuántos días tiene la deuda más vieja de cada cliente (los
    abonos pagan primero lo más antiguo), con filtro "más de 15 / 30 / 60 días" y orden por antigüedad. Terminado: pruebas
    del reparto de abonos y de los días.

62. [hecho 2026-12-16] **Mermas con motivo.** En Inventario, registrar salidas por merma con motivo fijo (vencido, roto, robo, consumo
    interno, otro + nota) y un reporte por período con cantidad y costo perdido por motivo y producto, exportable a CSV.
    Terminado: pruebas del registro y del reporte.

63. [hecho 2026-12-16] **Cambio de precios en lote.** En Admin › Productos, subir o bajar precios de una categoría o proveedor en % o en
    monto, redondeando a 10 céntimos, con vista previa antes de aplicar; cada cambio queda en el historial de precios.
    No toca precios por mayor que dejarían de ser menores (los avisa). Terminado: pruebas del cálculo, del redondeo y del aviso.

64. [hecho 2026-12-16] **SQL de la séptima tanda.** Migración `0009_*.sql`: motivo de merma en los movimientos y vista del reporte,
    función de cambio de precios en lote (solo admin, todo o nada), antigüedad de lo fiado en `credit_accounts`, con
    pruebas en `run_local.sh`.

## Octava tanda (agregada el 2026-12-16 16:18 UTC al terminar la séptima; no necesitan a V45C0)

65. [hecho 2026-12-16] **Entradas y salidas de efectivo del turno.** En el turno abierto se registra dinero que entra o sale sin ser venta
    (pago a un proveedor en efectivo, compra menor, cambio que se trae del banco), con motivo y monto. El esperado del
    turno y del cierre del día los suma o resta, y cada uno queda en la bitácora. Terminado: pruebas del esperado y del cierre.
66. [hecho 2026-12-16] **Devolución a proveedor.** Desde Inventario se devuelve mercadería a un proveedor (vencida o fallada) con documento:
    sale del stock con su costo, queda en las compras del proveedor como devolución y suma aparte en el reporte de mermas.
    Terminado: pruebas del stock, del costo y del reporte.
67. [hecho 2026-12-16] **Productos más importantes (ABC).** En Reportes, los productos del período ordenados por venta neta, con el % que
    suman: A hasta el 80 %, B hasta el 95 %, C el resto; con margen si hay costo y exportable a CSV. Terminado: pruebas de los cortes.
68. [hecho 2026-12-16] **Combos.** Un producto puede ser un combo de otros (por ejemplo, 1 gaseosa + 1 galleta): al venderlo descuenta el stock
    de sus partes, no el suyo, y avisa si alguna parte no alcanza. Terminado: pruebas de la venta, la devolución y la anulación.
69. [hecho 2026-12-16] **SQL de la octava tanda.** Migración `0010_*.sql`: movimientos de efectivo del turno en `close_shift`, devolución a
    proveedor, vista ABC y combos en `register_sale`, con pruebas en `run_local.sh`.

## Novena tanda (agregada el 2026-12-16 16:34 UTC al terminar la octava; no necesitan a V45C0)

70. [hecho 2026-12-16] **Conteo por categoría.** En Inventario, un conteo de toda una categoría (inventario cíclico): la lista muestra el stock del
    sistema, se escribe lo contado, la vista previa da las diferencias con su costo y se aplica todo junto con un motivo; lo que no se
    contó no cambia. Terminado: pruebas de las diferencias y del ajuste en lote.
71. [hecho 2026-12-16] **Comparar con el período anterior.** En Reportes, el período elegido contra el anterior del mismo largo: venta, tickets,
    ticket promedio y ganancia, con el % de cambio. Terminado: pruebas de las fechas y los porcentajes.
72. [hecho 2026-12-16] **Precio programado.** Un precio nuevo con fecha de inicio (hora de Lima): desde ese día la caja lo usa y queda en el
    historial de precios; se puede cancelar antes. Terminado: pruebas del cambio en su fecha y de la cancelación.
73. [hecho 2026-12-16] **Meta de venta del día.** En Configuración, una meta diaria opcional; la caja y el cierre muestran cuánto falta.
    Terminado: pruebas del avance.
74. [hecho 2026-12-16] **SQL de la novena tanda.** Migración `0011_*.sql`: conteo por categoría, precio programado y meta del día, con pruebas en
    `run_local.sh`.

## Décima tanda (agregada el 2026-12-16 16:43 UTC al terminar la novena; no necesitan a V45C0)

75. [hecho 2026-12-16] **Teclas rápidas en la caja.** Una grilla de hasta 24 botones configurables en Admin (productos sin código, como pan o
    bolsas, o los más vendidos) que agregan el producto al carrito con un toque; con kg pide el peso. Terminado: pruebas de la
    configuración y del agregado.
76. [hecho 2026-12-16] **Margen bajo.** En Admin › Productos, un aviso y un filtro para los productos con precio menor o igual al costo, o con
    margen bajo un mínimo que se elige en Configuración. Terminado: pruebas de los cortes.
77. [hecho 2026-12-16] **Ventas por cajero en Reportes.** Para un período: ventas, monto neto, ticket promedio, descuentos, anulaciones y
    devoluciones de cada cajero, exportable a CSV. Terminado: pruebas de los totales.
78. [hecho 2026-12-16] **Lista de precios imprimible.** Desde Admin › Productos, la lista de precios por categoría para imprimir o guardar en
    PDF (nombre, código y precio; precio por mayor si hay), con filtro por categoría. Terminado: pruebas del armado de la lista.
79. [hecho 2026-12-16] **SQL de la décima tanda.** Migración `0012_*.sql`: teclas rápidas, margen mínimo y vista de ventas por cajero, con
    pruebas en `run_local.sh`.

## Undécima tanda (agregada el 2026-12-16 16:55 UTC al terminar la décima; no necesitan a V45C0)

80. [hecho 2026-12-16] **Pedido sugerido por ventas.** En Admin › Inventario, por proveedor, cuánto pedir para cubrir N días (7 por defecto) según
    la venta diaria promedio de los últimos 28 días, sin bajar del stock mínimo; exportable a CSV e imprimible. Terminado: pruebas del
    cálculo (sin ventas, combos fuera, por kg con 3 decimales).
81. [hecho 2026-12-16] **Productos sin movimiento.** En Admin › Reportes › Inventario, los productos activos con stock que no se venden hace N días
    (30 por defecto), con el valor del stock al costo, de mayor a menor. Terminado: pruebas del corte de días y del valor.
82. [hecho 2026-12-16] **Ventas por día de la semana.** En Admin › Reportes › Ventas, una pestaña con ventas, neto y ticket promedio de cada día de
    la semana del período, y el mejor día marcado. Terminado: pruebas de los totales y del orden lunes a domingo.
83. [hecho 2026-12-16] **Reporte de cambios de precio.** En Admin › Productos, los cambios de precio de un período (producto, antes, después, % de
    cambio, quién y cuándo), con filtro por producto y CSV. Terminado: pruebas del filtro y del CSV.
84. [hecho 2026-12-16] **SQL de la undécima tanda.** Migración `0013_*.sql`: pedido sugerido, productos sin movimiento, ventas por día de la semana y
    reporte de cambios de precio, con pruebas en `run_local.sh`.

## Duodécima tanda (agregada el 2026-12-16 17:06 UTC al terminar la undécima; no necesitan a V45C0)

85. [hecho 2026-12-16] **Cliente conocido en caja.** Al cobrar, tras escribir el DNI o RUC de un cliente que ya compró, se
    ven sus compras previas, cuánto lleva gastado y su última visita. Terminado: pruebas del resumen de un cliente.
86. [hecho 2026-12-16] **Exportar catálogo a CSV.** En Admin › Productos, un botón que baja todos los productos con las columnas de la importación primero
    (codigo;nombre;precio;stock;categoria;costo;minimo) y luego unidad, activo, proveedor, códigos extra y margen. Terminado: pruebas del CSV.
87. [hecho 2026-12-16] **Productos que se venden juntos.** En Admin › Reportes › Ventas, los pares de productos que más aparecen en el mismo ticket, con
    cuántas veces y en qué % de los tickets; CSV. Terminado: pruebas del conteo (combos como un producto, anuladas fuera).
88. [hecho 2026-12-16] **Aviso de stock bajo en caja.** En el carrito, una marca en la línea cuyo stock quedará en el mínimo o debajo tras la venta, para
    reponer a tiempo. Terminado: pruebas del cálculo (por kg y combos).
89. [hecho 2026-12-16] **SQL de la duodécima tanda.** Migración `0014_*.sql`: resumen de un cliente para la caja, productos que se venden juntos y vista del
    catálogo para exportar, con pruebas en `run_local.sh`.

## Decimotercera tanda (agregada el 2026-12-16 17:15 UTC al terminar la duodécima; no necesitan a V45C0)

90. [hecho 2026-12-16] **Mapa de calor por día y hora.** En Admin › Reportes › Ventas, una tabla de lunes a domingo por hora con
    el neto de cada casilla, más intensa donde más se vende, para planear turnos. Terminado: pruebas del cruce día × hora.
91. [hecho 2026-12-16] **Clientes que dejaron de venir.** En Admin › Clientes, los que compraron 2 o más veces y no vuelven hace N días (30 por defecto), con lo
    que gastaron y su última compra; CSV. Terminado: pruebas del corte de días.
92. [hecho 2026-12-16] **Historial de la meta diaria.** En Admin › Reportes › Ventas, los días del período con su neto frente a la meta, cuántos la
    alcanzaron y la mejor racha. Terminado: pruebas del conteo y la racha.
93. [hecho 2026-12-16] **Devoluciones y anulaciones por motivo.** En Admin › Reportes, los motivos agrupados con cuántas veces y cuánto, y los productos más
    devueltos; CSV. Terminado: pruebas del agrupado (mayúsculas y espacios no separan motivos).
94. [hecho 2026-12-16] **SQL de la decimotercera tanda.** Migración `0015_*.sql`: mapa de calor, clientes que dejaron de venir, historial de la meta y
    motivos de devoluciones y anulaciones, con pruebas en `run_local.sh`.

## Decimocuarta tanda (agregada el 2026-12-16 17:23 UTC al terminar la decimotercera; no necesitan a V45C0)

95. [hecho 2026-12-16] **Buscar ventas.** En Historial, un buscador por número de ticket, documento o nombre del cliente,
    producto o monto, sobre todas las ventas (no solo las últimas 100). Terminado: pruebas de cada tipo de búsqueda.
96. [hecho 2026-12-16] **Turnos y diferencias de caja.** En Admin › Reportes, los turnos cerrados del período con esperado, contado y diferencia, por
    cajero, con el total que faltó y sobró; CSV. Terminado: pruebas de los totales por cajero.
97. [hecho 2026-12-16] **Revisión del catálogo.** En Admin › Productos, la lista de productos activos con datos por completar: sin costo, sin categoría,
    código EAN-13 con dígito de control mal, nombres repetidos. Terminado: pruebas de cada aviso.
98. [hecho 2026-12-16] **Ventas por proveedor.** En Admin › Reportes › Ventas, el neto, la cantidad y la ganancia agrupados por el proveedor habitual de cada
    producto (combos por sus partes no: cuentan como el combo); CSV. Terminado: pruebas del agrupado.
99. [hecho 2026-12-16] **SQL de la decimocuarta tanda.** Migración `0016_*.sql`: búsqueda de ventas, reporte de turnos, revisión del catálogo y ventas por
    proveedor, con pruebas en `run_local.sh`.

---

## Decimoquinta tanda (agregada el 2026-12-16 17:33 UTC al terminar la decimocuarta; no necesitan a V45C0)

100. [hecho 2026-12-16] **Ventas por fecha.** En Admin › Reportes › Ventas, una pestaña con cada día del período: tickets, neto, ticket promedio, artículos por
    ticket y ganancia (días sin ventas en cero); CSV. Terminado: pruebas de los totales por día.
101. [hecho 2026-12-16] **Stock negativo.** En Admin › Inventario, la lista de productos con stock bajo cero (se vendió sin registrar el ingreso), con desde
    cuándo y cuánto falta; tocar uno abre su ajuste. Terminado: pruebas de la lista y la fecha.
102. [hecho 2026-12-16] **Días de inventario por categoría.** En Admin › Inventario, por categoría: valor del stock al costo, costo vendido por día en los
    últimos 30 días y cuántos días alcanza; CSV. Terminado: pruebas del cálculo y de categorías sin ventas.
103. [hecho 2026-12-16] **Exportar la búsqueda de ventas.** En Historial, un botón que exporta a CSV las ventas que muestra la búsqueda (mismo formato que el
    CSV de ventas). Terminado: pruebas de que sale solo lo encontrado.
104. [hecho 2026-12-16] **SQL de la decimoquinta tanda.** Migración `0017_*.sql`: ventas por fecha, stock negativo y días de inventario por categoría, con
    pruebas en `run_local.sh`.

---

## Plan Facturo (agregado el 2026-12-16 18:45 UTC; ver docs/ROADMAP.md). Sprints en orden.

### Sprint 1 — Etapa A: Equipo y permisos
105. [hecho 2026-12-16] **Roles y permisos (dominio).** `src/domain/permissions.ts`: roles `owner`, `admin`, `vendedor`; catálogo de
    permisos (id, módulo, etiqueta y explicación corta en español: vender, consultar precios, ver historial, anular y devolver,
    descuentos, ver/editar productos, cambiar precios, ajustar stock, importar en lote, registrar compras, ver movimiento del
    día, ver finanzas, registrar finanzas, ver reportes, configuración, respaldo, gestionar equipo); permisos por defecto de
    cada rol (admin = todos; vendedor = vender, consultar precios, ver historial); `can(user, permiso)` (owner siempre sí).
    Reglas: siempre queda un owner activo; solo un owner crea o cambia admins; nadie da permisos que no tiene.
    Terminado: pruebas de los valores por defecto, de `can` y de cada regla.
106. [hecho 2026-12-16] **Usuarios con PIN.** `User` {id, nombre, rol, permisos, pinHash, activo, creado}. `listUsers`, `saveUser`,
    `setUserPin`, `deactivateUser` en `PosRepository` y `LocalRepository`, con bitácora. Migración: el PIN de admin
    guardado pasa a un usuario owner «Dueño» con ese mismo hash; los nombres de cajero ya usados en ventas pasan a
    vendedores sin PIN (deben ponerlo al entrar). Terminado: pruebas de la migración y de las reglas al guardar.
107. [hecho 2026-12-16] **Entrar con usuario y PIN.** Pantalla de ingreso (elegir usuario con botones grandes y PIN), sesión en
    `sessionStorage`, «Cambiar de usuario», bloqueo de 1 minuto tras 5 PIN errados, poner PIN la primera vez. Reemplaza el
    selector de cajero (las ventas guardan el nombre del usuario) y la puerta de Admin. Terminado: pruebas del bloqueo y la
    sesión; la prueba de humo dibuja la pantalla de ingreso.
108. [hecho 2026-12-16] **Pantalla Equipo.** El owner crea y edita usuarios: nombre, rol, PIN inicial y la lista de casillas de permisos
    agrupadas por módulo, cada una con su explicación; «Volver a los permisos del rol»; desactivar. Un admin con «gestionar
    equipo» solo maneja vendedores. Terminado: pruebas de qué casillas puede tocar cada rol.
109. [hecho 2026-12-16] **Permisos en toda la app.** Menús, pestañas y botones según `can`: anular/devolver, descuentos, precios, stock,
    reportes, configuración, respaldo. Donde antes se pedía el PIN de admin (descuento, anulación, registrar producto en caja)
    ahora autoriza un usuario con ese permiso (elige usuario + su PIN) y queda quién autorizó. Terminado: pruebas de la
    autorización y la prueba de humo con un vendedor y un admin.
110. [hecho 2026-12-16] **Navegación por módulos.** Cabecera con Caja · Vitrina · Cuentas · Finanzas · Equipo (solo lo que el usuario
    puede ver). Repartir lo de Admin: Vitrina (productos, promociones, etiquetas, importar), Cuentas (historial, cierre,
    turnos, inventario, proveedores, clientes, fiado), Finanzas (por ahora reportes y contador), Configuración y Respaldo
    dentro de Equipo/ajustes. Finanzas sin contenido nuevo muestra «Pronto». Terminado: prueba de humo de cada módulo.
111. [hecho 2026-12-16] **SQL Etapa A.** Migración `0018_*.sql`: rol `owner` y `vendedor` en `profiles`, permisos (jsonb) con
    `has_permission(perm)`, funciones para que el owner cree/cambie usuarios con las mismas reglas, y RLS de lo existente
    usando permisos donde hoy dice admin (sin romper las pruebas anteriores). Pruebas en `tests/16_*.sql`.

### Sprint 2 — Etapa B: Vitrina
112. [hecho 2026-12-16] **Fotos de productos.** Subir o tomar foto (input con `capture`), reducir a máx. 512 px (reusar
    `resizeLogo`), validar tipo y tamaño, guardar aparte del estado (clave `pos-app/photos/<id>` en IndexedDB) para no
    agrandar cada guardado; quitar foto; el respaldo incluye las fotos. Terminado: pruebas de validación y del guardado aparte.
113. [hecho 2026-12-16] **Vitrina en tarjetas.** Grilla con foto, nombre, precio, stock y avisos; filtros por categoría, estado y
    búsqueda; edición rápida en la tarjeta: nombre, precio (con historial) y stock (con motivo, como movimiento de ajuste).
    Terminado: pruebas de la edición rápida (stock solo por movimiento, precio con historial).
114. [hecho 2026-12-16] **Importar que crea y actualiza.** El CSV acepta productos que ya existen (por código): vista previa con
    nuevo / cambia (qué campo, antes → después) / igual / error; el stock elige «es lo que hay» (ajuste) o «llegó» (ingreso).
    Todo o nada. Terminado: pruebas del cálculo de diferencias y del aplicar.
115. [hecho 2026-12-16] **Leer Excel (.xlsx) sin paquetes.** Lector propio: ZIP con `DecompressionStream('deflate-raw')`, la primera
    hoja, textos compartidos, números y fechas; filas al mismo flujo de importación. Terminado: pruebas con un .xlsx mínimo
    armado en la prueba (texto, número, celda vacía, tildes).
116. [hecho 2026-12-16] **Plantilla de importación.** «Descargar plantilla» en CSV y en .xlsx (ZIP sin compresión escrito a mano) con
    las columnas y una fila de ejemplo, y una ayuda corta de cada columna. Terminado: pruebas de que la plantilla se vuelve a
    leer sin errores.
117. [hecho 2026-12-16] **SQL Etapa B.** Migración `0019_*.sql`: `products.photo_path` y bucket `products` en Storage (lee el
    personal, escribe quien edita productos), `import_products(jsonb, modo)` que crea y actualiza con las mismas reglas.
    Pruebas en `tests/17_*.sql`.

### Sprint 2b — Vitrina › Apariencia (CMS de la marca, sin programar)
Ya existe (bloques 5–7): logo, 4 colores con aviso de contraste, tipografía, tamaño de letra y vista previa en
Admin › Configuración › Apariencia. Estos bloques lo vuelven un panel completo para cambiar la cara del sistema.
140. [hecho 2026-12-16] **Panel Apariencia en Vitrina.** Mover Apariencia a Vitrina › Apariencia (con el permiso «configuración») con
    secciones claras: Marca (nombre visible y logo), Colores, Letras, Estilo, Textos, Ícono; vista previa en vivo de la
    Caja, un ticket y una tarjeta de producto lado a lado; «Guardar», «Descartar cambios» y «Restaurar todo».
    Terminado: prueba de humo y pruebas de descartar/restaurar.
141. [hecho 2026-12-16] **Temas listos y modo oscuro.** 6 temas de partida (paletas que pasan WCAG AA) para elegir con un toque y luego
    ajustar; modo claro, oscuro o automático (según el celular), cada uno con sus colores. Terminado: pruebas de contraste
    de todos los temas y del modo automático.
142. [hecho 2026-12-16] **Más colores y estilo.** Color de la cabecera, de los botones y de los avisos (éxito, alerta, error), texto
    sobre botones elegido solo para que se lea, esquinas (rectas, suaves, redondas), densidad (compacta, normal, amplia) y
    tamaño de los botones de la Caja; todo como variables CSS. Terminado: pruebas del mapeo opción → CSS y del texto legible.
143. [hecho 2026-12-16] **Letras por parte.** Fuente para títulos y otra para el texto (de las pilas sin internet), grosor de títulos,
    tamaño del total en la Caja; dejar listo el lugar para Google Fonts (bloque 32). Terminado: pruebas del mapeo.
144. [hecho 2026-12-16] **Textos editables.** Nombre que se ve en la cabecera, saludo de la Caja, encabezado y pie del ticket, mensaje
    de agradecimiento, redes o WhatsApp en el ticket, y los nombres de los módulos (Caja, Vitrina, Cuentas, Finanzas,
    Equipo) con largo máximo y vuelta al nombre por defecto. Terminado: pruebas de valores por defecto y validación.
145. [hecho 2026-12-16] **Ícono de la app.** Desde el logo (o un ícono con la inicial y el color principal), generar los íconos
    192 y 512 px con canvas y un manifest propio, para que al instalar la app en el celular se vea la marca del negocio.
    Terminado: pruebas del armado del manifest.
146. [hecho 2026-12-16] **Versiones de la apariencia.** Cada «Guardar» deja una versión (últimas 15, con quién y cuándo) para volver a
    una anterior; exportar e importar la apariencia en .json para pasarla a otra tienda. Queda en la bitácora.
    Terminado: pruebas del historial y de la validación al importar.
147. [hecho 2026-12-16] **SQL de la apariencia.** La siguiente migración libre: columnas nuevas de apariencia en `settings` (o jsonb
    validado), historial de versiones y bucket para los íconos. Pruebas en el siguiente `tests/NN_*.sql`.

### Sprint 3 — Etapa C: Caja móvil
118. [hecho 2026-12-16] **Consultar precio.** En la Caja, un modo «Consultar» que al escanear muestra foto, nombre, precio, precio por
    mayor, promoción vigente y stock, sin tocar el carrito; un toque lo agrega. Terminado: pruebas de la ficha del producto.
119. [hecho 2026-12-16] **Caja táctil para el celular.** En pantallas angostas: botón Cobrar fijo abajo con total y cantidad de
    productos, carrito compacto con +/− grandes, búsqueda a un toque, diálogo de cobro a pantalla completa. Terminado: prueba
    de humo y revisión de tamaños táctiles (mín. 44 px) anotada.
120. [hecho 2026-12-16] **Cámara con productos apilados.** Cámara a pantalla completa que sigue escaneando: cada código suma al carrito
    con vibración y sonido, contador y total en vivo, «deshacer el último», y evita doble lectura del mismo código en
    1.5 s salvo que se confirme. Terminado: pruebas de la regla de doble lectura y del deshacer.
121. [hecho 2026-12-16] **Fotos en la caja.** Miniatura en el carrito, la búsqueda por nombre y las teclas rápidas (carga perezosa).
    Terminado: prueba de humo con un producto con foto.

### Sprint 4 — Etapa D: Cuentas
122. [hecho 2026-12-16] **Movimiento del día.** Inicio de Cuentas: ventas, neto, cobros por medio, fiado y abonos, entradas y salidas de
    efectivo, compras registradas y gastos del día, contra ayer y el mismo día de la semana pasada. Terminado: pruebas.
123. [hecho 2026-12-16] **Comprobantes de compra (modelo).** `PurchaseDoc`: tipo (factura, boleta, nota de venta, guía), RUC y razón
    social del proveedor, serie-número, fecha, condición (contado/crédito con vencimiento), base, IGV, total, líneas
    (producto, cantidad, costo unitario), foto, estado (borrador, aplicado, anulado). Validaciones: RUC, base + IGV = total
    (±1 céntimo), suma de líneas, serie-número repetido del mismo proveedor. Repositorio con migración. Terminado: pruebas.
124. [hecho 2026-12-16] **Registrar comprobante con foto.** Tomar o subir la foto y llenar la plantilla al lado (foto con zoom); líneas
    con escaneo o búsqueda; guardar borrador. El respaldo incluye las fotos de los comprobantes (pendiente del 123).
    Terminado: pruebas del armado del borrador y del respaldo con fotos.
125. [hecho 2026-12-16] **Revisar y aplicar.** Pantalla de revisión con cada chequeo en verde o rojo; «Aplicar» registra la recepción
    (ingreso con costo y proveedor), ofrece actualizar el costo de cada producto y deja el comprobante aplicado (no se aplica
    dos veces; anular revierte con movimientos). Terminado: pruebas del aplicar y del anular.
126. [hecho 2026-12-17] **Leer el texto de la boleta.** `parseInvoiceText(texto)`: RUC, razón social, tipo y serie-número (F001-123,
    B001-…), fecha, op. gravada, IGV, total y líneas probables, con confianza por campo; en la pantalla, «Pegar texto»
    llena la plantilla para revisar. Deja la interfaz lista para un lector de fotos (bloque 139). Terminado: pruebas con
    textos de facturas y boletas reales anonimizadas.
127. [hecho 2026-12-17] **Cuentas por pagar.** Comprobantes a crédito con vencimiento, pagos parciales (medio de pago; el efectivo sale
    del turno), saldo por proveedor y aviso de vencidos y por vencer. Terminado: pruebas de saldos y avisos.
128. [hecho 2026-12-17] **Lista de comprobantes.** Buscar por proveedor, número, fecha o estado; totales del período; CSV para el
    contador (con base e IGV). Terminado: pruebas del filtro y del CSV.
129. [hecho 2026-12-17] **SQL Etapa D.** Migración `0021_*.sql`: `purchase_docs` y líneas, `apply_purchase_doc`, `void_purchase_doc`,
    pagos a proveedores y vista de cuentas por pagar, bucket `purchase-docs`. Pruebas en `tests/19_*.sql`.

<!-- Etapa S: base de datos real (agregada el 2026-12-17 a pedido del dueño: «el MVP es poder registrar y poblar la BD
     y probarla»). Reemplaza a los bloques 27 y 28 de «Necesitan a V45C0». El dueño ya creó el proyecto Supabase y dejó
     en `.env.local` (ignorado por git; el repo es PÚBLICO): VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (publishable,
     `sb_publishable_…`) y SUPABASE_DB_URL (session pooler, con la clave de la BD). Autorizó instalar
     `@supabase/supabase-js` y aplicar las migraciones a su proyecto. Reglas extra de esta etapa:
     · NUNCA imprimir, registrar ni commitear SUPABASE_DB_URL, la clave de la BD ni ninguna clave: leerlas de
       `.env.local` a variables de entorno del proceso (p. ej. PGPASSWORD / la URL pasada a psql) sin mostrarlas.
     · SUPABASE_DB_URL no lleva prefijo VITE_ y jamás se usa en `src/` (llegaría al navegador).
     · No cargar `supabase/seed.sql` (datos de demo) en el proyecto real: la BD es para los datos de verdad.
     · Datos de prueba contra el proyecto real: con un prefijo reconocible (p. ej. `zz-prueba-`) y borrarlos al final.
     · Para el MVP el backend Supabase funciona con internet; el modo local sigue siendo el de por defecto y el respaldo.
       Trabajar sin conexión con sincronización queda para después del MVP. -->

### Etapa S — Base de datos real (Supabase)
172. [hecho 2026-12-17] **Crear la base en Supabase.** `scripts/db-apply.sh` (o .ps1) aplica `supabase/migrations/*.sql` en orden al
    proyecto de SUPABASE_DB_URL con `psql` (PostgreSQL 16 en `C:\Program Files\PostgreSQL\16\bin`), cada archivo en una
    transacción, y anota las aplicadas en una tabla `public.schema_migrations` para no repetirlas. Si una migración choca
    con lo que Supabase ya trae (`auth`, `storage`, extensiones, versión de Postgres), corregirla de forma que
    `bash scripts/sql-test.sh` siga pasando. Terminado: las 21 migraciones aplicadas al proyecto real, un
    `scripts/db-check.sql` que lista tablas, funciones, políticas RLS y buckets esperados y no da faltantes, y la guía
    en `supabase/README.md` (cómo aplicar, cómo ver qué falta).
173. [hecho 2026-12-17] **Conexión y login con Supabase.** Instalar `@supabase/supabase-js`; `src/data/supabaseClient.ts`;
    `.env.example` (solo nombres, sin valores); `VITE_BACKEND=local|supabase` elige el backend en `src/data/index.ts`
    (por defecto `local`). Con Supabase: login con correo y contraseña (Supabase Auth) antes del PIN; el primer
    usuario que entra a un negocio vacío queda como OWNER (perfil en la tabla de perfiles de las migraciones); los
    demás usuarios del Equipo se crean desde la app. Sesión vencida o sin internet → mensaje claro, nunca pantalla en
    blanco. Terminado: pruebas con un cliente falso de Supabase (sin red) y el build pasa con ambos backends.
174. [hecho 2026-12-17] **SupabaseRepository I: negocio y catálogo.** Implementar `PosRepository` con Supabase para configuración y
    apariencia (logo en Storage), productos (códigos, fotos, combos, precios por mayor y programados), categorías,
    proveedores, clientes y promociones. Lo que falte aún lanza un error claro «todavía no disponible en la nube».
    Pruebas de contrato: un mismo juego de pruebas corre contra `LocalRepository` y contra `SupabaseRepository` con
    cliente falso. Terminado: esas pruebas y `scripts/supabase-smoke.ts` (o equivalente) que, contra el proyecto real,
    crea, lee y borra un producto `zz-prueba-`.

<!-- Etapa R: registro rápido por voz (agregada el 2026-12-17 a pedido del dueño: «desde el celular leer el código,
     dictar las características y que una IA complete la ficha del producto nuevo en la BD»). Va aquí, justo después
     de que el catálogo se guarde en la nube (174), porque es lo que el dueño necesita para poblar la base. Adelanta
     parte del bloque 154 (marca y contenido en la ficha) y la base del 168 (capa de IA). Funciona con los dos backends. -->
182. [hecho 2026-12-17] **Del dictado a la ficha (sin IA).** `domain/productDictation.ts`: `parseProductDictation(texto, { categories,
    suppliers })` → borrador de producto con cada campo y su confianza (alta/media/baja): nombre, marca, contenido
    (500 ml, 1 kg, 6 unidades, «medio litro», «un cuarto»), unidad (unidad/kg), categoría (la más parecida de las
    existentes o una nueva propuesta), precio de venta y costo («a tres cincuenta», «S/ 3.50», «tres soles con
    cincuenta», «cuesta 2.80 y lo vendo a 3.50»), stock inicial, stock mínimo, proveedor, vencimiento y nota. Números en
    palabras y en cifras, coma o punto decimal, palabras de relleno del habla («eh», «este»). `productFromDraft` arma el
    producto (nombre con marca y contenido mientras no exista el bloque 154) y lo valida como el alta normal.
    `codeFromScan(texto)`: un EAN/UPC queda igual; un QR con GS1 Digital Link (`…/01/<GTIN>…`) da el GTIN; otro QR se
    guarda como código interno (y si es una URL, se avisa). Terminado: ≥ 30 frases de prueba reales de bodega peruana
    con lo que debe salir de cada una, más las del código.
183. [hecho 2026-12-18] **Pantalla «Registrar productos» (celular).** En Vitrina, pensada para una mano y el pulgar: 1) escanear
    (cámara existente, que también lee QR) o «sin código»; si el código ya existe, abre ese producto para completarlo;
    2) «🎤 Dictar»: Web Speech API (`SpeechRecognition`, es-PE, texto parcial en vivo, sin paquetes); donde no exista,
    un cuadro de texto para usar el micrófono del teclado; el texto siempre se puede corregir; 3) la plantilla se
    llena sola con colores por confianza, cada campo editable, foto opcional (la existente); 4) «Guardar y siguiente»
    vuelve al escáner. Aviso de posible duplicado (mismo código o nombre parecido). Contador de productos registrados en
    la sesión. Permiso: el mismo que crear productos. Con `VITE_BACKEND=supabase` esta pantalla guarda directo en la
    nube con `cloudRepo` (el catálogo ya funciona ahí desde el 174), aunque `repo` siga local hasta el 176: es la vía del
    dueño para poblar la BD ya. Terminado: prueba de humo (con y sin reconocimiento de voz) y
    pruebas de la lógica de la pantalla (estado del paso a paso, duplicados).
184. [hecho 2026-12-18] **IA que completa la ficha.** Base del bloque 168: `AiAssistant` con proveedores intercambiables; «Sin IA»
    (por defecto) usa `parseProductDictation`. Proveedor Anthropic a través de una función de Supabase
    `supabase/functions/ai-proxy/` (Deno): exige sesión de Supabase, lee la clave de `ANTHROPIC_API_KEY` (secreto de
    Supabase, nunca en el navegador ni en el repo), modelo `claude-haiku-4-5` por defecto (configurable), salida
    estructurada con un esquema JSON de la ficha, tope de consultas por mes por negocio. Se envían solo el dictado, el
    código y la lista de categorías/proveedores (nada de clientes). La respuesta se valida con el mismo validador; si
    falla, no hay internet o se pasa el tope, se usa «Sin IA» y se avisa. Antes de escribir el código de la API, cargar
    el skill `claude-api`. Terminado: pruebas con proveedor falso (sin red): armado del pedido, validación, respaldo a
    «Sin IA» y tope; la función se puede probar localmente con un fetch falso.
185. [necesita a V45C0: clave de Anthropic como secreto de Supabase y un access token para desplegar] **Encender la IA.**
    Desplegar `ai-proxy` en el proyecto (`npx supabase functions deploy`, con SUPABASE_ACCESS_TOKEN de `.env.local`),
    probar un dictado real y elegirla en Configuración › Asistente. Cubre también el bloque 171 para Anthropic.
175. [hecho 2026-12-18] **SupabaseRepository II: caja.** Ventas vía `rpc('register_sale')`, anular, devolver, ventas en espera,
    turnos, entradas y salidas de efectivo, fiado y abonos, historial y búsqueda de ventas. Terminado: pruebas de
    contrato de la caja y la prueba contra el proyecto real (venta `zz-prueba-` que mueve stock y luego se anula).
176. [hecho 2026-12-18] **SupabaseRepository III: inventario, compras y equipo.** Ingresos, ajustes, mermas, conteos, vencimientos,
    devoluciones a proveedor, comprobantes de compra (fotos en el bucket `purchase-docs`), aplicar/anular, pagos a
    proveedores, usuarios, permisos y bitácora. Terminado: `PosRepository` completo en Supabase (ningún «todavía no
    disponible»), pruebas de contrato y la prueba contra el proyecto real.
177. [hecho 2026-12-18] **Subir mis datos a la nube.** En Vitrina › Respaldo (solo OWNER, con backend Supabase): «Subir los datos de
    este equipo a la nube» toma el estado local (o un respaldo `.json`) y lo carga en Supabase por partes, con avance,
    sin duplicar si se repite (por id) y con resumen al final (productos, ventas, movimientos… subidos, saltados,
    con error). Terminado: pruebas de la lógica de carga con cliente falso y una carga real de prueba `zz-prueba-`
    que luego se borra.
178. [hecho 2026-12-18] **Revisión de la Etapa S.** Recorrer con el backend Supabase el flujo completo (login → producto → ingreso →
    venta → cierre → comprobante de compra → pago), anotar y corregir lo que falle; RLS: un VENDEDOR no puede leer ni
    escribir lo que su rol no permite (probado contra el proyecto real con un usuario de prueba que luego se borra).
    Actualizar CLAUDE.md, docs/RETOMAR.md y docs/GUIA.md (cómo cambiar de backend). Terminado: la lista del recorrido en
    PROGRESS.md sin pendientes graves.

### Etapa T — Diseño (después de la Etapa S; solo CSS, sin paquetes nuevos)
179. [hecho 2026-12-18] **Base visual.** Sistema de profundidad y superficie con las variables del tema (sombras suaves en capas,
    bordes redondeados según `settings.style`, vidrio difuminado `backdrop-filter` solo en la cabecera y los diálogos,
    separadores de sección con curvas en SVG o `clip-path`, degradados sutiles, transiciones cortas). Respetar
    `prefers-reduced-motion`, contraste ≥ 4.5:1 (`readableOn`) y los temas claro/oscuro del dueño; nada de difuminado en
    listas largas ni en la Caja (celulares baratos). Terminado: prueba de que los nuevos tokens salen de `deriveTheme` /
    `styleToCssVars` para cada tema de `THEME_PRESETS` y la prueba de humo pasa.
180. [hecho 2026-12-18] **Diseño de Login, cabecera y Caja.** Aplicar la base: pantalla de entrada cuidada, cabecera de módulos,
    carrito y total legibles a distancia, botones de cobro claros. Terminado: prueba de humo y revisión de contraste.
181. [hecho 2026-12-18] **Diseño de Vitrina, Cuentas y Equipo.** Tablas, tarjetas de resumen, formularios y estados vacíos con la
    misma base. Terminado: prueba de humo y revisión de contraste.

<!-- MVP de la tienda (agregado el 2026-12-17; ver docs/ROADMAP.md, etapas H a K). Va antes de Finanzas a pedido del
     dueño: es lo que necesita el primer cliente (una tienda) para empezar a usar Facturo. Ya existen y se reutilizan:
     expiry.ts (vencimientos por recepción), velocity.ts y restock.ts (pedido sugerido), abc.ts, inventoryDays.ts,
     margin.ts, scale.ts (granel en kg y códigos de balanza), promotions.ts, suppliers.ts (pedido por WhatsApp). -->

### Sprint 7 — Etapa H: Granel y productos sin código de barras
150. [hecho 2026-12-18] **Formas de vender a granel (modelo).** Cada producto sin código puede venderse de una o varias formas:
    **por peso** (kg o g, escrito o leído de la balanza), **por monto** («S/ 0.50 de apio»: la cantidad se calcula con el
    precio por kg y se guarda el monto exacto) y **por porciones** fijas con nombre, precio y cantidad aproximada
    (`atado chico S/ 0.50 ≈ 3 tallos`, `ramita S/ 0.20`), con un monto mínimo por venta. Control de stock elegible por
    producto: exacto, aproximado (descuenta lo estimado y el conteo corrige) o sin control (solo dinero). Migración de
    datos (lo actual en `kg` queda «por peso», como hoy). Terminado: pruebas del cálculo por monto y por porción, del
    redondeo y del descuento de stock aproximado.
151. [hecho 2026-12-18] **Granel en la Caja.** Botón «Sin código» en la Caja: cuadrícula con foto de los productos sin código
    (verduras, queso, carnes, pan…), al elegir uno se escoge la forma (peso, monto o porción) con teclado numérico grande;
    las formas que permite el producto y la última usada aparecen primero. El vendedor ve qué entregar: «S/ 2.00 de queso =
    167 g» o «Porción chica ≈ 3 tallos». Funciona también en la caja táctil del celular. Terminado: prueba de humo y
    pruebas de lo que se muestra al elegir cada forma.
152. [hecho 2026-12-18] **Guía de porciones para el mostrador.** Por producto: precio por kg, equivalencias (S/ 0.50, S/ 1, S/ 2 →
    gramos o unidades aproximadas) con foto de referencia opcional; hoja imprimible para pegar en el mostrador. Si hay
    balanza, con «por monto» la Caja indica hasta cuántos gramos pesar. Terminado: pruebas de la tabla de equivalencias.
153. [hecho 2026-12-18] **Merma y margen del granel.** Lo vendido estimado contra lo comprado y lo contado: merma real por producto,
    margen por kg y aviso si las porciones dan de más (lo vendido en dinero no alcanza al costo de lo que salió).
    Terminado: pruebas del cálculo.

### Sprint 8 — Etapa I: Catálogo base (cargar la tienda sin teclear producto por producto)
154. [hecho 2026-12-18] **Ficha de producto más completa.** Campos nuevos, todos opcionales: marca, contenido (500 ml, 1 kg),
    unidades por caja del proveedor (caja x 12) para pedir y recibir por caja, afectación del IGV (gravado, exonerado
    —p. ej. verduras y frutas frescas— o inafecto), perecible y vida útil típica en días, ubicación (pasillo/estante),
    stock máximo, alias de búsqueda y unidad SUNAT (NIU, KGM). En el proveedor: días que tarda en entregar. Migración,
    importación/exportación CSV-Excel con las columnas nuevas. Terminado: pruebas de la migración y del import.
154b. [hecho 2026-12-18] **Nombre completo en todas partes.** Desde el 154 la marca y el contenido van en su campo, así que un producto dictado se llama «Gaseosa». Usar `productLabel` (nombre + marca + contenido) en la Caja (carrito, búsqueda, teclas rápidas, granel), el ticket, las etiquetas, la lista de precios, los reportes, el kardex, los comprobantes y los CSV de ventas, sin cambiar los datos guardados. Las ventas guardan el nombre que se vio al vender (snapshot): revisar que use `productLabel` en los dos backends (y en `register_sale` si el nombre lo arma la base: siguiente migración libre, con prueba). Terminado: prueba de que cada pantalla y reporte usa `productLabel` (prueba de humo con un producto con marca y contenido) y prueba de contrato de la venta.
155. [hecho 2026-12-18] **Plantilla de bodega peruana.** Un catálogo inicial incluido en la app (~300 productos comunes) por
    categoría: gaseosas, aguas, fideos, insumos de cocina (arroz, azúcar, aceite, sal, conservas), embutidos, lácteos,
    limpieza, golosinas y galletas, y verduras a granel. Cada uno con nombre, marca, contenido, categoría, afectación del
    IGV, perecible; **sin códigos ni precios inventados**: el código se asocia al escanear el producto real (paso 157) y
    el precio sale del costo (paso 156) o de la factura. Pantalla «Elegir de la plantilla»: marcar categorías o productos
    y crearlos inactivos hasta tener precio. Terminado: pruebas de la plantilla (sin duplicados, campos válidos) y del alta.
156. [hecho 2026-12-18] **Precio sugerido desde el costo.** Margen objetivo por categoría (editable), precio sugerido = costo ×
    (1 + margen) redondeado a terminaciones de la tienda (.10, .50, .90); aplicar en lote a productos sin precio o con
    margen bajo, con vista previa y nota en la bitácora. Terminado: pruebas del redondeo y del lote.
157. [hecho 2026-12-20] **Alta por escaneo con base pública de productos.** Interfaz `ProductLookup` (código → nombre, marca, contenido,
    categoría, foto) con un adaptador para Open Food Facts (gratis, sin clave ni cuenta; licencia ODbL, cita la fuente)
    **apagado por defecto** en Configuración, con aviso de que solo se envía el código de barras. Al escanear un código
    desconocido: buscar primero en la plantilla y luego afuera, mostrar la ficha propuesta para confirmar o corregir, y
    asociar el código a un producto de la plantilla. Sin conexión no se rompe. Pruebas con un lookup falso (sin red).
    Terminado: pruebas del armado de la ficha y del cruce con la plantilla.
158. [hecho 2026-12-20] **Asistente «Cargar mi tienda».** Paso a paso: 1) elegir de la plantilla, 2) recorrer el estante escaneando
    (cada código se asocia o crea), 3) importar la lista de precios del distribuidor (Excel/CSV, ya existe) o las facturas,
    4) revisar lo que falta (sin precio, sin costo, sin código) y activar. Muestra el avance. Terminado: pruebas del
    cálculo de lo pendiente y prueba de humo.
159. [hecho 2026-12-20] **SQL Etapas H e I.** Siguiente migración libre (la 0029 la tomó el bloque 150 y la 0030 el 151; usar la siguiente libre): formas de venta a granel y porciones,
    campos nuevos del producto y del proveedor (el bloque 150 ya hizo `products.bulk` en la 0029: no repetirlo), margen por categoría. **Ya hecho en el bloque 151 (migración 0030, `tests/29_granel_en_la_caja.sql`): `register_sale` con venta por monto y porción (clave `bulk` por línea, recalculada con el catálogo por `pos_bulk_line`), `sale_items.no_stock` y el stock «sin control» en `pos_move_stock`: no repetirlo.** **Ya hecho en el bloque 154 (migración 0031, `tests/30_ficha_de_producto.sql`): `products` con marca, contenido, nota, unidades por caja, `igv_kind`, perecible y vida útil, ubicación, stock máximo, alias y unidad SUNAT; `suppliers.lead_days`; `pos_profile_problem` + `products_profile_guard`, `catalog_products`, `save_products` y `products_activity` actualizados: no repetirlo.** **Ya hecho en el bloque 156 (migración 0033, `tests/32_precio_sugerido.sql`): `settings.pricing` (margen general, margen por categoría y terminaciones) con `pos_pricing_problem`, `save_settings` y `settings_activity` actualizados, y `apply_suggested_prices` (precio sugerido en lote, también a inactivos): no repetirlo.** **Ya hecho en el bloque 157 (migración 0034, `tests/33_base_publica.sql`): `settings.lookup` con `pos_lookup_problem`, `save_settings` y `settings_activity`; asociar el código real a un producto de la plantilla es un `save_products` normal: no repetirlo.** Queda de este bloque: nada de margen por categoría; solo lo que traiga el bloque 158. **Del granel el 153 no necesitó SQL** (el reporte `domain/bulkShrink.ts` se calcula en la app con ventas, movimientos y productos de los dos backends); una vista en la base del margen del granel queda opcional, solo si hace falta para reportes pesados.
    Pruebas en el siguiente `tests/NN_*.sql` (el 29 es del bloque 151, el 30 del 154, el 31 del 154b, el 32 del 156 y el 33 del 157).

### Etapa I2 — Catálogo base propio (agregada el 2026-12-20, aprobada por V45C0; va antes del Almacén)
<!-- Decisión: en vez de consultar Open Food Facts en vivo en cada escaneo, tener en NUESTRA base una copia limpia de los
     productos de Perú (descargas públicas oficiales de Open Food Facts, Open Products Facts y Open Beauty Facts; sin cuenta,
     sin usar su API para extraer en masa) más la plantilla de bodega, corregible y común a todas las tiendas (de solo
     lectura para ellas). Licencias: datos ODbL (citar la fuente; si se publica la base derivada, va con ODbL), fotos
     CC BY-SA (se guarda el enlace; se copia solo al usarla en un producto). Los datos descargados y generados viven en
     `.cache/off/` (no van al repo). La consulta en vivo (bloque 157) queda como respaldo opcional. -->
186. [hecho 2026-12-20] **Catálogo base (modelo y migración).** Tabla común `catalog_base`: código (único si hay), nombre, marca,
    contenido, categoría (la nuestra, en español), unidad, IGV, perecible y vida útil, enlace de foto, fuente
    (`off`, `opf`, `obf`, `plantilla`, `manual`) e id de origen, `edited` (corregido a mano: una importación nueva no lo
    pisa), `hidden`. Lectura para usuarios activos, sin escritura directa; `import_catalog_base(jsonb)` (solo el rol de
    la base, para el script) hace upsert por fuente + id respetando `edited`; `save_catalog_base_item`/`hide…` para el
    dueño. Dominio `domain/catalogBase.ts` (tipo, limpieza y validación). Terminado: pruebas del dominio y `tests/35_*.sql`.
187. [hecho 2026-12-20] **Importador desde las descargas públicas.** `scripts/off-extract.mjs` (Node, sin paquetes): baja en streaming
    la descarga CSV oficial y guarda solo lo de Perú (código 775… o «vendido en Perú») en `.cache/off/`. Limpieza pura en
    `domain/offImport.ts`: nombre/marca/contenido con las reglas del 157, **categorías inglés → las nuestras** (tabla),
    descarta lo incompleto, junta duplicados y suma los ítems de la plantilla; se corre con `npm run catalog:build` (genera
    el SQL por partes en `.cache/off/`) y se carga con `bash scripts/db-apply.sh --catalogo` (misma conexión segura, sin
    imprimirla). Repetible: correrlo de nuevo actualiza sin duplicar ni pisar lo corregido. Terminado: pruebas con filas de
    ejemplo y el resumen de la carga real anotado en PROGRESS.
188. [hecho 2026-12-20] **Escanear contra el catálogo base.** Orden al escanear un código desconocido: tus productos → catálogo base
    (copia en el celular, sin internet; se actualiza por cambios desde la última vez) → plantilla → Open Food Facts en
    vivo (si está encendido) → a mano. Repositorio `listCatalogBase(since)`/`findCatalogBase(code)` en los dos backends
    (local: vacío, sin error). Registrar, la Caja y «Cargar mi tienda» lo usan. Terminado: pruebas del orden y del caché.
189. [hecho 2026-12-20] **Corregir el catálogo base.** Pantalla para el dueño (Vitrina › Catálogo base): buscar, corregir nombre,
    marca, contenido, categoría, IGV y perecible (queda `edited`), ocultar y unir duplicados; cita de la fuente visible.
    Terminado: pruebas del dominio, de los permisos (la vendedora no edita) y prueba de humo.

### Etapa I3 — Registro de productos claro, por voz y con trazabilidad (pedido de V45C0 el 2026-12-21; va antes del Almacén)
Criterio de diseño de la etapa: `docs/UX.md` (Norman, Nielsen, Shneiderman). Cada pantalla tocada se revisa con su lista.
190. [hecho 2026-12-22] **Norma de experiencia de uso.** `docs/UX.md`: principios de Don Norman (affordances, significantes, mapeo,
    retroalimentación, restricciones, modelo conceptual, errores), las 10 heurísticas de Nielsen y las 8 reglas de oro
    de Shneiderman, traducidas a reglas concretas de Facturo (textos, botones, estados, errores, accesibilidad) y una
    lista de revisión por pantalla. Aplicarla a Vitrina › Productos: tarjeta «Cómo registrar productos» que explica las
    vías (escanear y dictar, formulario, plantilla, importar CSV, comprobante) y cuándo conviene cada una.
    Terminado: `docs/UX.md`, la tarjeta en Productos y la prueba de humo.
191. [hecho 2026-12-22] **Pitido de caja al leer un código, en todas partes.** Sonido corto tipo supermercado (onda cuadrada ~2.7 kHz con
    entrada y salida suaves, sin chasquido) y vibración en cada lectura correcta, por cámara o lector USB, en todas las
    pantallas que escanean (Caja, Registrar, alta rápida, Productos, Inventario, Comprobantes, Etiquetas…); un tono
    grave distinto si el código no es válido. Parámetros puros en `scanner/beep.ts` (probados); se puede apagar en
    Equipo › Configuración (por dispositivo). Terminado: pruebas de los parámetros y de que toda pantalla con escáner
    llama a la señal.
192. [hecho 2026-12-22] **Guía para dictar y dictado en el formulario.** Al dictar (Registrar y Productos › Nuevo producto) se ve una
    plantilla con lo que conviene decir —nombre, marca, contenido, precio de venta, costo, stock, categoría, proveedor,
    vencimiento— y cada dato se marca ✓ en vivo cuando se entendió (`parseProductDictation` sobre lo dictado), con un
    ejemplo. Botón 🎤 «Dictar» en el formulario Nuevo producto que llena sus campos con «Sin IA» o la IA configurada
    (la misma `AiAssistant`; con IA, Claude Haiku vía `ai-proxy`, bloque 185). Terminado: pruebas de la guía (qué datos
    faltan/están) y del llenado del formulario.
193. [hecho 2026-12-22] **Quién registró cada producto y cuándo.** `Product.audit` {createdAt, createdBy, createdVia (formulario, voz,
    plantilla, importación, comprobante, caja, nube), updatedAt, updatedBy}; los datos viejos lo reciben vacío (migración
    con prueba, SCHEMA_VERSION 21). Lo llenan los dos repositorios (en la nube, la base con el usuario de la sesión).
    Ficha del producto: «Registrado por X el …, por voz · Último cambio por Y el …» y su historial (cambios de precio y
    notas de actividad). Reporte Vitrina › «Registros de productos» (admin): filtros por persona, fechas y vía, CSV.
    Terminado: pruebas del dominio, contrato en los dos backends y prueba de humo.
194. [hecho 2026-12-22] **Avisos de datos incompletos para el admin.** Ampliar `catalogReview`: sin precio, sin costo, sin categoría,
    sin proveedor, sin marca o contenido (envasados), código interno pendiente, perecible sin vida útil, sin stock
    mínimo, código con dígito mal, nombre repetido; cada aviso con su peso (impide vender / daña reportes /
    recomendado) y quién registró el producto (193). Aviso al entrar para quien tiene «productos» («12 productos con
    datos por completar» → lista agrupada por aviso con «Completar»), y resumen por persona. Terminado: pruebas.
195. [hecho 2026-12-22] **Bloque SQL de la etapa.** Migración `0036`: `products.created_by`, `created_via`, `updated_by` (la base pone
    el usuario de la sesión, no lo que mande la app), `catalog_products` y `save_products`/`quick_register_product` los
    llenan; revoke a anon; `db-check.sql`; `tests/36_*.sql` en `run_local.sh`; fila en `supabase/README.md`. Solo
    agrega columnas (la guardia de migraciones lo exige). Terminado: `bash scripts/sql-test.sh`.

### Etapa C2 — Escaneo de caja, sesión y pantalla principal (pedido de V45C0 el 2026-12-23; va antes del bloque 199)
<!-- Lo que el dueño vio al usar la app. Orden: lo más chico y lo que más se usa primero. La pantalla de referencia
     (una app de banco) está en .cache/referencias/ y NO se sube: se imita la organización, no la marca. -->
220. [hecho 2026-12-23] **Pitido grabado de caja.** El sonido de lectura es el pitido real que consiguió el dueño: recortado de su
    grabación (780 Hz, 135 ms, fundidos de 3 y 20 ms, 19 KB) en `public/sounds/pitido-caja.wav`, precargado una vez y
    tocado con Web Audio (sin demora); funciona sin internet (precache del service worker). Si no carga, suena el pitido
    sintético. En Equipo › Configuración: «Caja de supermercado» (por defecto), «Pitido agudo» o «Sin sonido» (la
    preferencia vieja on/off se lee igual). Terminado: pruebas de la preferencia (3 valores y los viejos), del plan de
    sonido y de que el precache incluye el archivo.
221. [hecho 2026-12-23] **La sesión no se pierde.** Si se cierra la app o el navegador, al volver se entra directo y en la misma
    pantalla (módulo, sección), sin volver a escribir el PIN, mientras el equipo esté «recordado»: sesión en
    `localStorage` con vencimiento por inactividad (por defecto 12 h, el dueño la cambia o la apaga; «Bloquear» o
    «Cambiar de usuario» la cierran). En la nube la sesión de Supabase ya queda; solo se salta el paso del PIN dentro del
    plazo. El carrito en curso tampoco se pierde. Terminado: pruebas puras de la sesión (vence, se renueva, se cierra) y
    de la ruta guardada; e2e: recargar la página y seguir en la misma pantalla con el mismo carrito.
222. [hecho 2026-12-23] **Una lectura por producto y cantidad rápida.** La cámara no suma dos veces el mismo código mientras siga a la
    vista (se vuelve a contar solo si sale del cuadro o pasan 1,5 s sin verlo); el lector USB mantiene su regla. Tras leer,
    el último producto muestra su cantidad con **dos flechas ▲ ▼** (cada toque suma o resta 1) y, sin saturar, un solo
    atajo plegable con ×5 y ×10 (5 cajas iguales = una lectura + «×5»). Respuesta de V45C0 del 2026-12-23. Lógica pura en
    `domain/scanDedupe.ts`. Terminado: pruebas de la deduplicación (mismo código seguido, otro código, vuelve tras salir)
    y de la cantidad (no baja de 1; a granel no aplica).
223. [hecho 2026-12-23] **Pantalla Escanear.** Pantalla propia: arriba una franja rectangular de cámara que ocupa como máximo el 20 % del
    alto visible, con guía de dónde poner el código; debajo, en letra pequeña, la lista de lo leído (nombre, precio,
    «registrado» o «no registrado» con botón «Registrar»). Lectura continua como en caja: leer, pitar, seguir. Modos:
    vender (pasa a la Caja), consultar precio y registrar productos nuevos. Terminado: prueba de humo, prueba pura del
    tamaño de la franja y e2e con códigos simulados.
224. [hecho 2026-12-23] **Pantalla principal en vino y blanco.** Inicio de Facturo inspirado en la referencia: cabecera con degradado vino
    (burdeos/granate) y saludo, menú rápido de íconos en cuadrícula (accesos según permisos: Vender, Productos, Registrar,
    Comprobantes, Reportes, Equipo, «Ver todo»), tarjetas de resumen debajo (ventas de hoy, datos por completar, por
    vencer) y dos botones grandes fijos abajo: «Escanear» (principal) y un segundo de uso frecuente que aún no se define (V45C0, 2026-12-23): queda **configurable** por el dueño entre Vender, Consultar precio y Registrar, con «Vender» por defecto. Tema «Vino y blanco» nuevo en
    `THEME_PRESETS` (claro y oscuro, contraste ≥ 4.5:1) y por defecto para negocios nuevos; los temas ya guardados no
    cambian. Íconos lucide (paquete). Terminado: pruebas del tema y de los accesos por permiso, prueba de humo, capturas e2e.
225. [hecho 2026-12-23] **Dictado con IA gratuita primero; Claude al final.** (V45C0, 2026-12-23: «Claude debe ser la última bala».)
    El 🎤 graba audio (MediaRecorder) y la función `ai-proxy` recorre una cadena; si un proveedor falla, se pasó de su
    cuota (HTTP 429) o responde algo inválido, sigue el siguiente y ese queda en pausa unos minutos.
    Voz → texto: Groq `whisper-large-v3-turbo` → Groq `whisper-large-v3` (otra cuota) → Gemini (audio, capa gratis, si
    hay clave) → el dictado del navegador (gratis). Texto → ficha (JSON): Groq `openai/gpt-oss-20b` → Groq
    `qwen/qwen3.8-27b` → Groq `openai/gpt-oss-120b` → Gemini Flash (capa gratis) → OpenRouter modelos `:free` → **Claude
    Haiku** → reglas «Sin IA». Un solo adaptador compatible con OpenAI sirve para Groq, Gemini y OpenRouter. Cada
    proveedor se activa solo si su clave existe; la respuesta dice quién contestó. Las claves solo como secretos de
    Supabase (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`); `backend.test.ts` falla si
    alguna aparece en `src/`. Terminado: pruebas de la cadena con fetch falso (Groq ok; Groq 429 → siguiente; todo cae →
    Claude; sin Claude → reglas), del orden y de la pausa; prueba real local con la clave de Groq de `.env.local`.
226. [hecho 2026-12-25: ai-proxy desplegada con GROQ_API_KEY durante el bloque 241] **Encender la IA del dictado.**
    La clave de Groq ya está en `.env.local` como `GROQ_API_KEY` (probada el 2026-12-23: 11 modelos, Whisper incluido).
    Falta: `supabase secrets set GROQ_API_KEY=…` (y si quiere, cuentas gratis de Gemini y OpenRouter; Anthropic al
    final), `supabase functions deploy ai-proxy` y probar un dictado real. Terminado: un producto dictado de verdad con
    Groq y otro forzando cada respaldo.
227. [hecho 2026-12-23] **Precios de la competencia (recolector).** Script local `node scripts/precios-mercado.mjs` (no corre en el
    navegador): busca cada código de barras de la tienda en Plaza Vea, Metro, Wong (catálogo público VTEX) y Tottus, y
    guarda solo nombre, precio, precio de oferta, fecha y enlace en `.cache/precios/`. Respeta `robots.txt`, va despacio
    (1 consulta cada 2 s por tienda), se identifica y guarda caché; uso interno, no se republica. Lógica pura de lectura
    y emparejamiento en `domain/marketPrices.ts`. Terminado: pruebas con respuestas guardadas de ejemplo (sin red).
228. [hecho 2026-12-23] **Comparar con el mercado.** En Vitrina › Productos y en el precio sugerido: «Plaza Vea S/ 4.90 · Tottus S/ 5.10
    (hace 3 días)», alerta si estás muy por encima o por debajo, y reporte de los productos con más diferencia. Carga con
    `bash scripts/db-apply.sh --precios`. Terminado: pruebas de la comparación y prueba de humo.
229. [hecho 2026-12-23] **Bloque SQL de la etapa.** Migración `0037`: tabla `market_prices` (producto, tienda, precio, oferta, fecha,
    enlace; solo lectura para el equipo, carga solo por el rol del script), vista de la última lectura por tienda,
    y lo necesario del 222–225 (el plazo de la sesión recordada quedó como preferencia de cada equipo: no va a la base). Test SQL, `db-check.sql` y README.

### Etapa C3 — Aspecto profesional y precio del producto que no tienes (pedido de V45C0 el 2026-12-24; va antes del 199)
230. [hecho 2026-12-24] **Íconos de un color, sin emojis.** («No podemos tener "camarita" y que sea un emoji».) Los
    botones y avisos usan íconos de línea de un solo color (`lucide-react`, ISC, ya instalado; van dentro de la app, no
    de una CDN, para que funcionen sin internet) que toman el color del texto (`currentColor`): nunca se pierden contra
    el fondo, en claro ni en oscuro. Un componente `Ico` con los nombres usados. Terminado: una prueba que falla si una
    pantalla vuelve a tener un emoji, smoke y capturas.
231. [hecho 2026-12-24] **Destello verde al leer.** Cuando la cámara lee un código, el borde de la franja brilla verde (2–3 px de
    difuminado) por menos de medio segundo; respeta «reducir movimiento». Terminado: prueba de la duración y del estado.
232. [hecho 2026-12-24] **Precio de mercado del producto que no tienes.** Al escanear un código que no está registrado: se toma el
    nombre y la presentación sugeridos (catálogo base / Open Food Facts) y se buscan en vivo Plaza Vea, Metro y Wong (por
    código y, si no, por «nombre + presentación») y Tottus (por nombre). Se muestra lo antes posible: «Chocolate Sublime
    30 g — Tottus S/ 2.30 · Plaza Vea S/ 2.10 · Wong S/ 2.40». Las tiendas no aceptan llamadas del navegador (CORS):
    pasa por `/api/precios` del Worker de Cloudflare (y del servidor de Vite en desarrollo), que respeta `robots.txt`,
    se identifica y corta a los 4 s por tienda. Terminado: pruebas con respuestas de ejemplo, smoke y una prueba real.

233. [hecho 2026-12-24] **Diseño minimalista: lo de todos los días a la vista, lo demás en el menú.** Pedido de V45C0 el 2026-12-24.
    La franja superior ocupa una sola línea: «Nombre – Rol» y el menú (hamburguesa). Fuera de ella: el ícono de persona,
    el correo, «Salir de la nube» y los textos de dónde se guarda. Mi PIN, Bloquear o Cambiar de usuario y la cuenta de
    la nube pasan a un menú de cuenta y configuración (como en las apps populares: el perfil y las preferencias no
    están en el feed). Las opciones complejas o poco usadas de cada pantalla van detrás de un desplegable. Plan de
    secciones escrito en docs/UX.md antes de tocar pantallas. Terminado: smoke + e2e de pantallas sin hallazgos nuevos
    de axe, capturas revisadas y la franja en una línea en celular.

234. [hecho 2026-12-25] **«Más opciones» en cada pantalla.** Siguiendo el mapa de docs/UX.md (bloque 233): en cada pantalla queda a
    la vista la acción principal y 3–4 secundarias; lo complejo o poco usado (p. ej. en la Caja: Poner en espera,
    Descuento a la venta, atajos; en Productos: importar/exportar, cambios masivos) pasa a un desplegable «Más opciones».
    Terminado: smoke + e2e de pantallas sin hallazgos nuevos, capturas revisadas pantalla por pantalla.

235. [hecho 2026-12-24] **Más fuentes de precio: Makro y la web.** Pedido de V45C0 el 2026-12-24: no limitarse a
    las 4 tiendas. Se suma Makro (precio mayorista) y la búsqueda web «nombre + presentación + precio» con Brave Search
    (clave `BRAVE_SEARCH_API_KEY` como secreto del Worker; sin ella solo tiendas). Terminado: pruebas con respuestas de
    ejemplo, smoke y prueba real.

236. [hecho 2026-12-24] **«Completar ficha» y movimiento suave.** Pedido de V45C0 el 2026-12-24 (flujo
    del producto no registrado, puntos b–e): botón verde pequeño en el cuadro de precios que llena el alta rápida con
    nombre, presentación y el precio promedio; la ficha no se guarda sin nombre, precio y presentación; al cambiar de
    sección la pantalla entra suave desde abajo o desde arriba. Terminado: pruebas, smoke y prueba real.

237. [hecho 2026-12-25] **Cadena de buscadores web.** Pedido de V45C0 el 2026-12-24: la búsqueda «… precio» no depende de un solo
   servicio. Tavily → Serper → Brave → SerpApi, cada uno solo si su clave existe (secreto del Worker / .env.local); si uno
   se queda sin cupo, rechaza la clave, se cae o responde raro, se pausa y se pasa al siguiente sin gastar todo el tiempo.
   Precios web absurdos frente a las tiendas se descartan. Terminado: `webSearch.test.ts` y `livePrices.test.ts` cubren
   cadena, pausas, proveedor colgado, respuesta vacía y valores atípicos; prueba real con Brave.

238. [hecho 2026-12-25] **Proteger /api/precios y cabeceras de seguridad.** Pedido de V45C0 el 2026-12-25 («enfoquemos en la
   seguridad de la app»): la ruta de precios es pública y podría gastar el cupo de los buscadores. Solo desde la app,
   caché de 24 h por producto, 30 consultas por minuto por IP (binding de Cloudflare), cabeceras de seguridad en
   `public/_headers`, wrangler fijado en el proyecto (aviso de Cloudflare). Terminado: `apiGuard.test.ts`, la política
   de licencias pasa, `wrangler deploy --dry-run` muestra el binding, prueba real 403/200/429.

239. [hecho 2026-12-25] **Tope de créditos y caché web larga.** Pedido de V45C0 el 2026-12-25: Tavily «pay as you go» sin pasar
   nunca de los 1.500 gratis, y guardar más tiempo lo que ya se buscó. Tope por buscador bajo su cuota gratis, gastado a
   ritmo durante el mes; caché web de 7 días; contador exacto en un Durable Object. Terminado: `webBudget.test.ts`
   (ritmo, topes, mes de Lima, caché, contador caído, objeto), wrangler dev real con el contador en 1 tras 3 consultas.

240. [hecho 2026-12-25] **Lista de la venta, vibración y «atrás».** Pedido de V45C0 el 2026-12-25: un código se escanea una sola vez por
   venta (repetido = aviso y +1 a la vista); en la lista, nombre (código solo sin nombre), papelera con confirmación al
   centro en 16 px con el nombre abreviado, +1 siempre, −1 solo con 2 o más; papelera roja «Desechar» para un código no
   registrado leído por casualidad; más vibración y un destello con más cuerpo (bajo 1 s); flecha «Atrás» y el botón
   atrás del celular dentro de la app (en Inicio, dos veces para salir). Terminado: `cartRules`, `backNav`, `scanFlash`
   tests y `e2e/lista.e2e.ts`.

241. [hecho 2026-12-25] **Costos unitarios desde la foto de la factura.**
   Pedido de V45C0 el 2026-12-25. Decisiones: (1) lector = IA con visión por `ai-proxy`: Groq (Llama 4 ya no está:
   `qwen/qwen3.8-27b` lee imágenes, plan gratis) primero y Gemini Flash gratis de respaldo; nada de pago. (2) Alcance = **solo calcular costos**: la foto da la
   lista de productos con su costo unitario y permite actualizar el costo de cada producto; **nunca toca el stock**.
   (3) Calibrar con 3–5 facturas reales de distintos proveedores (solo en `.cache/facturas/`, nunca al repo).
   Cálculo: costo unitario (con IGV) = monto de la línea ÷ (cantidad × unidades por paquete); unidades por paquete del
   texto («x12», «PQ 12», «DISPLAY 24») o de `Product.caseUnits`; cuidar valor unitario sin IGV vs con IGV, descuentos y
   bonificaciones (unidades gratis bajan el costo). Reusar `domain/invoiceText.ts` (`InvoicePhotoReader`,
   `matchInvoiceLine`), la foto de Comprobantes y `costUpdateOffers`/`costChangeText`. Terminado: pruebas con las
   facturas reales (respuestas de la IA guardadas, sin red), prueba de humo y un recorrido real con una foto.

242. [hecho 2026-12-25] **Precio de venta razonable con justificación.** Pedido de V45C0 el 2026-12-25: por cada producto, un precio
   competitivo calculado con una fórmula de pesos (costo unitario + margen objetivo de la categoría, precios de mercado
   guardados, precio actual para no dar saltos, rotación y días de stock), con piso de margen mínimo, tope de cambio por
   vez y terminaciones de la tienda; cada sugerencia trae al menos 3 líneas de justificación y una confianza. Módulo
   puro `domain/priceAdvisor.ts`. Terminado: pruebas de la fórmula, el piso, el tope y los textos.
243. [hecho 2026-12-25] **Planificación de ofertas.** Con los costos y las ventas: productos con mucho stock o poca rotación →
   propuestas de precio por mayor («lleva 3 a S/ X c/u»), N×M si el margen alcanza y combos con productos que se
   venden juntos (o de rotación alta); nunca por debajo del margen mínimo, con el efecto esperado (unidades, días de
   stock que se liberan, margen que queda) y su justificación. Módulo puro `domain/offerPlanner.ts`; aplicar = crear la
   promoción o el combo con los métodos que ya existen. Terminado: pruebas.
244. [hecho 2026-12-25] **Sección «Precios y ofertas».** Pantalla dedicada en Vitrina (permiso `cambiar_precios`) con tres partes:
   Costos desde factura (foto o texto), Precio sugerido (tabla con justificación, aplicar uno por uno o varios) y Plan
   de ofertas (aplicar como promoción/combo). Prueba de humo, e2e y documentación.
245. [hecho 2026-12-25] **Acceso abierto temporal y entrar sin confirmar el correo.** Pedido de V45C0 el 2026-12-25 (no tiene el
    celular del dueño y nadie podía entrar): Supabase Auth sin confirmación por correo (`mailer_autoconfirm`) y, mientras
    `settings.open_access` esté prendido, quien cree una cuenta entra activo como vendedor con vender, consultar
    precios, historial, productos y cambiar precios (nada de anular, descuentos, stock, finanzas ni equipo). Solo cuentas
    nuevas y una vez (`open_access_reviewed`); el dueño lo apaga en Equipo › Configuración. Migración 0038 + prueba 38.
    Terminado: pruebas SQL, prueba real de alta en el proyecto (cuenta de prueba borrada) y el interruptor del dueño.
246. [hecho 2026-12-25] **PIN de 6 dígitos, «Ver PIN» y «¿Olvidaste tu PIN?».** Pedido de V45C0 el 2026-12-25: el PIN nuevo es de
    6 números (se dice en pantalla; la casilla solo acepta números), los de antes sirven para entrar y se cambian en el
    acto; casilla «Ver PIN» / «Ver contraseña» apagada hasta que la persona la marque; «¿Olvidaste tu PIN?»: en la nube
    con la contraseña de la cuenta, en local con el PIN de quien gestiona el equipo. Base: `set_user_pin` con
    `pos_pin_problem` (0038). Terminado: pruebas de dominio, SQL y `e2e/pin.e2e.ts`.
247. [hecho 2026-12-25] **Estrategia de precios de las cadenas → asesor de precios.** Pedido de V45C0 el 2026-12-25: investigar cómo
    fijan y actualizan precios los supermercados y grandes cadenas (estrategias, frecuencia, roles por categoría, precios
    psicológicos, KVI…) y escribir en `docs/ESTRATEGIA-PRECIOS.md` qué conviene imitar en una bodega y qué no; luego
    ajustar `domain/priceAdvisor.ts` (pesos, roles por categoría, frecuencia de revisión) con pruebas.

### Etapas U a Y — Rediseño, herramientas y proceso replicable (pedido de V45C0 el 2026-12-21; van antes del Almacén)
<!-- Plan completo y su porqué: docs/PLAN-REDISENO.md. Desde aquí se pueden instalar paquetes según docs/PAQUETES.md. -->

#### Etapa U — Herramientas (fundaciones)
196. [hecho 2026-12-22] **Regla nueva de paquetes.** `docs/PAQUETES.md` (licencias, mantenimiento, dev antes que app, lockfile) y las
    reglas actualizadas en CLAUDE.md, AGENTS.md, docs/RETOMAR.md y este archivo. `src/tooling/depsPolicy.ts`: lee
    `package-lock.json` y clasifica cada licencia (permitida, con condición, prohibida, sin licencia; expresiones
    `OR`/`AND`). Terminado: `depsPolicy.test.ts` revisa el lockfile real y `npm run deps:check` lo corre solo.
197. [hecho 2026-12-22] **Navegador real con Playwright.** `@playwright/test` (solo Chromium, navegadores fuera del repo). `e2e/`: la app
    con backend local y datos de ejemplo, entrar con PIN y recorrer cada pantalla de `APP_MODULES`; capturas en celular
    (390×844) y PC (1280×800), claro y oscuro, en `.cache/capturas/`. Una prueba de punta a punta: escanear → cobrar →
    venta en el historial. `npm run e2e`. Terminado: `npm run e2e` pasa y deja las capturas.
198. [hecho 2026-12-22] **Accesibilidad automática.** `@axe-core/playwright` en cada pantalla recorrida; los errores de hoy quedan en una
    línea base (`e2e/axe-base.json`) y la prueba falla con cualquier error **nuevo**. Terminado: e2e en verde y la base anotada en PROGRESS.
199. [hecho 2026-12-25] **Lint.** ESLint (configuración plana) con typescript-eslint, react-hooks y jsx-a11y; si typescript-eslint no
    soporta TypeScript 7, usar el analizador sin tipos y anotarlo. Lo que falla hoy queda como advertencia con número;
    lo nuevo es error. `npm run lint`. Terminado: `npm run lint` sin errores.
200. [hecho 2026-12-25] **Tailwind v4 conectado al tema.** `tailwindcss` + `@tailwindcss/vite` **sin preflight** (los estilos actuales no
    cambian), alias `@/` → `src/`, `cn()` con clsx + tailwind-merge. Puente de tokens: las variables de shadcn
    (`--background`, `--primary`, `--ring`, `--radius`…) salen de las que ya pone `applyTheme`/`applyStyle`, así el tema del
    dueño sigue mandando. Terminado: prueba del puente para cada tema de `THEME_PRESETS` (claro y oscuro, contraste ≥ 4.5:1),
    capturas sin cambios visibles.
201. [hecho 2026-12-25] **Primitivas shadcn/ui.** `components.json` y, con la CLI de shadcn, en `src/components/ui/`: Button, Input, Label,
    Textarea, Select, Checkbox, Switch, Card, Badge, Dialog, Sheet, Tabs, Tooltip, Table, Skeleton, Sonner (avisos) e íconos
    lucide. Textos en español y respetando `prefers-reduced-motion`. Terminado: prueba de humo SSR de cada primitiva y axe sin errores.
202. [hecho 2026-12-25] **Componentes de Facturo y su catálogo.** Sobre las primitivas: PageHeader, Section, Field (etiqueta + ayuda + error),
    MoneyInput (céntimos con `parsePEN`), EmptyState, StatCard, ConfirmDialog, DataTable sencilla, StatusBadge. Catálogo
    visual (Storybook si es compatible con Vite 8; si no, una pantalla `/diseno` solo en desarrollo) con cada estado.
    Terminado: pruebas de la lógica (MoneyInput, Field) y capturas del catálogo.

#### Etapa V — Sistema de diseño (los 7 criterios)
203. [hecho 2026-12-25] **Referencias y libros.** Investigar en línea: Mobbin (de pago: necesita cuenta de V45C0) y alternativas libres,
    patrones de POS y back office (Square, Shopify POS, Toast, Loyverse), shadcn blocks. `docs/REFERENCIAS.md` con enlaces
    y qué se toma de cada uno. `docs/LIBROS.md`: libros de editoriales reconocidas (Refactoring UI, Don't Make Me Think, The
    Design of Everyday Things, Laws of UX — O'Reilly, Designing Interfaces — O'Reilly, Inclusive Components, Atomic Design,
    Form Design Patterns — Smashing, y de ingeniería: The Pragmatic Programmer, Accelerate) → regla concreta → dónde se
    aplica en Facturo. Terminado: los dos documentos, enlazados desde `docs/UX.md`.
204. [hecho 2026-12-25] **Auditoría de la interfaz.** Con las capturas del 197, calificar cada pantalla del 1 al 5 en los 7 criterios y
    anotar hallazgos con prioridad. `docs/AUDITORIA-UI.md`. Terminado: el documento y el orden de la Etapa W ajustado si hace falta.
248. [hecho 2026-12-25] **Arreglos transversales de la auditoría** (va antes del 205: lo pide `docs/AUDITORIA-UI.md` §3). T1: radio y
    checkbox con ancho y relleno propios, control y etiqueta en la misma fila. T2/T3: Finanzas › Reportes y Importar sin desborde
    en el celular, y `pantallas.e2e.ts` mide `scrollWidth` en cada pantalla y falla si alguna es más ancha que la vista.
    T4: el aviso «N productos tienen datos por completar» solo en Inicio y Vitrina (con «Ocultar hoy»). T11: la cabecera no
    repite el nombre cuando es igual al rol. Terminado: e2e de desborde en los 4 proyectos, capturas antes/después de
    Promociones, Plantilla y Reportes, y sus filas de la auditoría recalificadas.
205. [hecho 2026-12-25] **Tokens del sistema de diseño.** Escala tipográfica (con la fuente del dueño), espacios en múltiplos de 4,
    radios, elevación y tokens de estado (hover, activo, foco, deshabilitado, cargando, error, éxito, vacío), en
    `domain/designTokens.ts` y en Tailwind. `docs/DISENO.md` con ejemplos. Terminado: pruebas de los tokens (contraste de
    cada estado ≥ 3:1 en bordes y ≥ 4.5:1 en texto, para cada tema).
249. [hecho 2026-12-25] **Boleta de venta electrónica con QR al confirmar la venta.** Pedido de V45C0 el 2026-12-25: al confirmar la
    venta sale la boleta, mínima, con el QR de SUNAT, en JPG o PDF, del alto de la pantalla, y un QR para que el cliente se
    la lleve. RUC de prueba de SUNAT (20000000001), serie B001, correlativo = número de la venta. Sello «PRUEBA · SIN VALOR
    LEGAL» y marca de agua mientras no se envíe a SUNAT. El QR del cliente lleva la boleta comprimida en el #fragmento del
    enlace: sin servidor, sin costo, el DNI no pasa por ningún servidor. Terminado: pruebas de dominio (QR que se vuelve a
    leer con zxing, monto en letras, enlace de ida y vuelta, enlaces tocados rechazados), humo, e2e en los 4 proyectos con
    axe sin hallazgos.
250. [hecho 2026-12-25] **Calibrar la factura → costo unitario con las 13 fotos reales** (`.cache/facturas/`, nunca al repo: traen nombre, DNI y
    dirección del dueño). Lo que mostraron las fotos (2026-12-25): cantidad «cajas-unidades» («1-», «-6», «2-3»: Bebidas)
    y «cajas.unidades» («0.15» con CAX30: Cynkat; «0.016»: CMS); unidad NIU/UND = 1 aunque la descripción diga X12/X48
    (Gloria, Jandy); líneas de bonificación a S/ 0.00 («BONIF.», «B.», 100 %, promo) que bajan el costo del mismo
    producto; precio unitario con IGV e importe sin IGV en la misma línea (Bimbo) y al revés (Cynkat); ISC dentro del
    valor final (Gloria); percepción que no es costo (Bebidas, Cynkat); «500MLX12» y «CAX30» sin detectar; docenas en
    fracción («0.25 DOC» = 3: librería); pollo por kilo con unidades y kilos (Rico). Lector: Groq gratis no alcanza
    (límite de 1000 tokens de salida por minuto: «Request too large»); pedir JSON compacto (líneas como listas), max_tokens
    por proveedor, «Request too large» no es «cuota», y recomendar a V45C0 una clave gratis de Gemini (AI Studio).
    Terminado: pruebas con fixtures anónimos de cada patrón y la corrida real comparada con lo transcrito a mano.
251. [en curso desde 2026-12-25 18:04 UTC] **Enviar la boleta al ambiente de pruebas (beta) de SUNAT.** XML UBL 2.1 de la boleta, firma XML con un certificado de
    prueba propio, zip y `sendBill` al servicio beta (gratis, usuario de pruebas de SUNAT), CDR guardado con la venta, el
    resumen (hash) de la firma en el QR. En el Worker o en una función de Supabase, nunca la clave del certificado en el
    navegador ni en el repo. Terminado: pruebas del XML contra el esquema y una boleta aceptada por el beta.
    (2026-12-26: XML canónico, firma XMLDSig, zip y `sendBill` hechos; la boleta B001-1 fue ACEPTADA por el beta. Falta
    la fase 4: endpoint en el Worker que firme y envíe, CDR guardado con la venta y su estado en la pantalla de la boleta.)
252. [necesita a V45C0: pago — certificado digital u OSE/PSE, ambos con costo] **Boletas con valor legal.** Con el RUC real del
    negocio: certificado digital propio (SEE del contribuyente) o un OSE/PSE, alta en SUNAT de la emisión electrónica, quitar
    el sello de prueba (`BOLETA_CONFIG.test = false`), serie propia. Decidir proveedor y pagarlo es de V45C0.
253. [hecho 2026-12-27] **Unir las líneas del proveedor con los productos de Facturo, por orden de confianza.** (Parte 1 hecha el 2026-12-25: `domain/productMatch.ts` con los niveles 1, 3 y 4, el 2 recibe el mapa por parámetro, y el lector con esta cuenta de Claude: skill `/leer-facturas` + «abre la lectura (.json)». Parte 2 hecha el 2026-12-27: los códigos se aprenden de las facturas del almacén ya confirmadas, sin migración.) Pedido de V45C0 el 2026-12-25
    («COCA COLA 500 ML.», «COCA COLA PET 0.5 LT.», «GASEOSA COCA COLA 500ML» pueden ser el mismo producto o no). Orden:
    1) código de barras GTIN/EAN (ya existe: `barcode` y `altBarcodes`); 2) código del proveedor ya asociado (NUEVO: se
    guarda RUC del proveedor + su código → producto cuando la persona confirma una línea, y la próxima factura lo une
    solo); 3) marca + producto + presentación con el contenido normalizado (500 ML = 0.5 LT = 500ML; NUEVO: hoy solo se
    comparan palabras del nombre, sin la marca ni el contenido de la ficha); 4) nombre normalizado y similitud (ya existe:
    `matchInvoiceLine`, `looseMatch`); 5) IA solo como sugerencia, nunca une sola. Una presentación distinta (PERSONAL vs
    500 ML, 3 L vs 500 ML) nunca se une por nombre. Cada línea muestra por qué se unió y con qué confianza. Necesita dato
    nuevo guardado (códigos del proveedor) → migración de datos y SQL. Terminado: pruebas de cada nivel con los casos de
    arriba y de las 13 facturas reales.
254. [hecho 2026-12-26] **Almacén › Pedidos: facturas de proveedores leídas con IA en dos pasos y sumadas al inventario.**
    Pedido de V45C0 el 2026-12-26 («un tipo ERP para el admin y el dueño donde se controle el stock»; esta es su primera
    sección). Módulo Almacén en la cabecera (Caja · Vitrina · Almacén · Cuentas · Finanzas · Equipo; adelanta parte del
    bloque 160) con la pantalla Pedidos (permiso `registrar_compras`): lista de cada pedido con buscador y estado, detalle
    al tocarlo (foto guardada, datos, productos con su stock de hoy) y «Nuevo pedido»: la foto pasa a texto con una IA
    con visión (`ai-proxy` tarea `transcribir`) y otra más simple lo ordena en productos (`ordenar`, gpt-oss-20b
    primero); sin IA que ordene, lo ordenan las reglas; sin texto, la lectura en un paso; siempre queda a mano. Lo
    identificado se revisa en la plantilla y al aplicarlo sube el stock (lógica de Cuentas › Comprobantes). Migración
    0039 (nombres de módulos). `ai-proxy` con las tareas nuevas publicada el 2026-12-26. Pendiente fuera del bloque:
    guardar el texto copiado con el pedido.
255. [hecho 2026-12-26] **Carrito en vivo: QR para que el cliente vea su compra mientras se pasa.**
    Pedido de V45C0 el 2026-12-26. En Caja, con productos en la lista, aparece un QR pequeño (se agranda al tocarlo); el
    cliente lo escanea y ve en su celular cada producto, el descuento y el total, al instante (consulta cada 2,5 s solo
    con la página visible). Dura 60 min si la venta no se confirma; al confirmarla queda 7 días con el número de venta y
    el enlace a su boleta. Sin datos del cliente; el enlace es un id aleatorio de 128 bits y solo la caja que lo creó
    puede escribirlo (token guardado como SHA-256). Servidor: ruta `/api/vivo` del Worker con un Durable Object SQLite
    por carrito que se borra solo con una alarma al vencer (`LiveCartStore`, `VIVO_DB`); en `npm run dev` una copia en
    memoria. Publicado por Workers Builds al subir el commit (2026-12-26 16:37 UTC).
256. [hecho 2026-12-26] **Distribución responsive como las apps del mercado.** Pedido de V45C0 el 2026-12-26 («el sistema
    debe ser responsive en todas sus secciones; apliquemos una distribución de apps que ya están en el mercado»).
    PC (≥ 1024 px): barra lateral fija con la marca, Inicio, los módulos con ícono y las pantallas del módulo abierto
    (como Shopify o Square); el contenido usa el ancho que queda (hasta 1320 px) y las pestañas del módulo se ocultan.
    Celular y tableta: franja superior corta y barra inferior de 5 botones (Inicio + 4 módulos, el abierto siempre
    visible; el resto en el menú), oculta en Caja y Registrar, que tienen su barra de acción abajo. Lógica en
    `domain/appShell.ts`, dibujo en `components/AppNav.tsx`. Arreglos: el nombre largo (correo) ya no se sale de su
    tarjeta en «¿Quién entra?»; en el celular la tarjeta de producto va en fila con foto chica (la lista mide la mitad);
    la sesión recordada en Almacén volvía a Caja (`MODULE_IDS` sin `almacen`). Siguiente paso de diseño: bloques 207–213.
257. [hecho 2026-12-26] **Lector de facturas de pago barato (Fireworks) con foto chica y salida estructurada.** Pedido de
    V45C0 el 2026-12-26 (puso `FIREWORKS_API_KEY` con créditos): «que no gastemos más de la cuenta»: la foto va a la IA
    a 1280 px en JPG al 80 % (la guardada sigue en 1600 px) y la respuesta se pide con JSON Schema estricto. Medido con
    las 13 fotos reales contra lo transcrito a mano: Hy4 Flash 20/26 líneas bien, ~2 s y ~US$0.0002 por factura (13
    fotos ≈ US$0.003); Groq gratis 12/25; GLM 5.3 Flash rechaza imágenes; Inkling 2 Mini se corta. Hy4 Flash va primero
    en la cadena de visión de `ai-proxy`, y Pedidos lee primero en un solo paso (los dos pasos quedan de respaldo).
258. [hecho 2026-12-26] **Pasar la factura al inventario paso a paso.** Pedido de V45C0 el 2026-12-26: el proveedor
    escribe «0.15» para 15 unidades sueltas y «CAX30» para la caja de 30; la IA lo interpreta y el encargado lo revisa
    campo por campo. Almacén › Pedidos › «Pasar al inventario paso a paso»: 2 productos a la vez; por cada uno, lo leído
    en la factura y luego producto del catálogo → unidades por caja → unidades que llegan → costo por unidad con IGV,
    con flechas atrás/adelante, lápiz mostaza para corregir y check verde para confirmar; resumen y «Registrar en BD»
    (guarda la línea en el borrador del pedido) con «Borrar registro» para quitarla si luego se ve un error; al final
    «Revisar y sumar al inventario» abre la revisión de siempre (el stock se suma una sola vez). Terminado:
    `domain/guidedIntake.test.ts`, prueba de humo y e2e de Pedidos.
259. [hecho 2026-12-26] **Caja: un solo «Escanear», buscador único y varias ventas a la vez.** Pedido de V45C0 el 2026-12-26:
    «Agregar» y «Cámara» pasan a ser un botón «Escanear» con ícono de escáner; el campo de código también busca por
    nombre, categoría o presentación (1 L, gramos…) y se quita el otro buscador; varias ventas abiertas en simultáneo
    con una barrita mínima arriba (una por cliente, nombrada por su producto más raro, se expande para ver la lista).
    Terminado: pruebas del dominio, prueba de humo y e2e de la caja.

#### Etapa Z — Pedido de V45C0 del 2026-12-27, por fases (una fase = un bloque = un commit)
260. [hecho 2026-12-27] **Fase 1 · Carrito en vivo por WebSocket y registro de visitas.** El celular del cliente recibe cada cambio
    al instante por WebSocket (Durable Object con hibernación; si el WebSocket falla vuelve a preguntar cada 2,5 s). Cada
    vez que alguien abre el enlace se registra un id de equipo al azar (guardado en su navegador), marca y modelo del
    celular, sistema, navegador, fecha y hora; la caja ve «Lo abrió: Samsung SM-A155M · 15:32» y lo guarda en un
    registro del equipo. Aviso al cliente de qué se registra. Terminado: pruebas del manejador, del objeto con
    WebSocket falsos y del lector de modelo; prueba de humo.
261. [hecho 2026-12-27] **Fase 2 · Módulo de análisis de datos.** Pantalla Finanzas › Análisis con al menos: ventas y ticket
    promedio por día (tendencia), margen bruto y productos que más ganan, horas pico (mapa de calor), rotación y
    productos parados, clientes que vieron su compra en vivo. Terminado: dominio con pruebas, prueba de humo, e2e.
262. [hecho 2026-12-27] **Fase 3 · Almacén de facturas.** Cada factura escaneada se guarda al momento (foto + lectura de la IA)
    como «por procesar»; el dueño la procesa luego producto a producto (paso a paso del bloque 258). Coincidencias
    inteligentes: nombre de la factura ↔ catálogo por palabras, marca, tamaño, códigos del proveedor ya vistos y lo
    que ya se eligió antes. Terminado: pruebas del emparejador y del almacén, e2e de Pedidos.
263. [hecho 2026-12-27] **Fase 4 · Catálogo de bebidas alcohólicas con precios.** Recolector de supermercados (VTEX de Plaza Vea,
    Wong, Metro; Tottus/Makro donde se pueda; robots.txt, 1 pedido cada 2 s): nombre, marca, tamaño, EAN si hay,
    precio y tienda → catálogo base (fuente «mercado») y precios del mercado. Terminado: pruebas del limpiador,
    corrida real con su resumen en PROGRESS, carga en el proyecto real.
264. [hecho 2026-12-27] **Fase 5 · Nombre del producto con sugerencias al escribir.** En Registrar / Nuevo producto el campo
    nombre busca a media palabra en el catálogo base (bebidas incluidas) y propone la ficha para completarla.
    Terminado: pruebas del buscador, prueba de humo, e2e.
265. [hecho 2026-12-27] **Fase 6 · Lista de la venta compacta.** Cada producto muestra solo el nombre corto (2 primeras palabras +
    tamaño); hasta 3 productos el tamaño normal; desde 4 la letra y el espacio se ajustan para que entren 10 por
    pantalla (cada fila ≤ 10vh); ajustable en Apariencia. Terminado: pruebas del nombre corto, e2e con medida.
266. [hecho 2026-12-27] **Fase 7 · Cobro con Yape: mostrar el QR de la tienda.** El dueño sube la imagen de su QR de Yape (y el
    número) en Configuración; al elegir Yape en el cobro se muestra grande con el monto. Terminado: pruebas,
    migración si va a la nube, e2e.
267. [hecho 2026-12-27] **Fase 8 · Escuchar los yapeos.** Investigar y hacer: notificaciones de Yape en el celular del negocio
    reenviadas (Android: app de reenvío de notificaciones o una mini app propia) a un endpoint con clave; se leen
    nombre, monto y hora, se suman los del día y aparecen en el cierre de caja. Terminado: pruebas del lector de
    notificaciones y del endpoint, guía para el celular en docs.
206. [hecho 2026-12-27] **Identidad de Facturo.** Logotipo (SVG), paleta de marca, fuente autoalojada con `@fontsource` (funciona sin
    internet) y uso de íconos. Se aplica en el login de la nube, la primera configuración y la firma «Hecho con Facturo»;
    la marca del negocio no cambia. Terminado: prueba de humo, capturas y la guía en `docs/DISENO.md`.

#### Etapa AA — Lector de código de barras de pistola o de mesa (pedido de V45C0 del 2026-12-27; en una PC, app web)
268. [hecho 2026-12-27] **Fase 1 · El lector se oye en toda la app.** Detector puro del lector que escribe como teclado
    (velocidad entre teclas, final Enter/Tab o sin final, largo mínimo) y una sola escucha global: el código llega a la
    pantalla abierta (Caja, Inventario, Registrar, Comprobantes, Productos) aunque el foco esté en otro campo o en un botón;
    el campo donde cayó el código queda como estaba y el Enter no «toca» botones. Durante el cobro avisa en vez de
    agregar. Fuera de esas pantallas abre una consulta de precio con «Vender». Terminado: pruebas del detector, prueba
    de humo, e2e que simula un lector (teclas a 5 ms) con el foco en un botón y en otro campo.
269. [hecho 2026-12-27] **Fase 2 · Configurar y probar el lector.** Equipo › Configuración › Lector de código de barras (en este
    equipo): final Enter/Tab/ninguno, largo mínimo, velocidad; «Probar lector» con diagnóstico (qué final mandó, ms entre
    teclas, código válido o no, letras cambiadas por el idioma del teclado). Terminado: pruebas del diagnóstico, e2e.
270. [hecho 2026-12-27] **Fase 3 · Lectores de mesa por puerto serie y guía.** Web Serial (Chrome/Edge en PC) para lectores en modo
    COM/USB-serie: conectar una vez, reconectar solo al abrir la app, mismo destino que el lector de teclado. Guía
    `docs/LECTOR.md` (modo teclado vs serie, sufijo Enter, idioma, pruebas). Terminado: pruebas del lector de líneas, e2e
    con un puerto falso, guía.
271. [hecho 2026-12-28] **Registrar: borradores y «Guardar producto» junto al precio** (pedido de V45C0). Lo que se está
    llenando en Vitrina › Registrar queda como borrador en el equipo mientras se escribe (salir a otra opción no lo pierde);
    lista «Borradores» con Seguir / Borrar; «Descartar» y «Dejar en borrador». El botón de guardar pasa a ser chico, en la
    fila del precio de venta. Terminado: pruebas de los borradores, humo y e2e `e2e/borradores.e2e.ts`.
272. [hecho 2026-12-28] **Borrador por código y «Guardar y agregar» como ícono en la Caja** (pedido de V45C0). Un solo
    borrador por código de barras: volver a escanearlo (en la Caja o en Registrar, días después) recupera lo avanzado; el
    alta rápida de la Caja guarda en el mismo lugar y su botón de guardar es un ícono ✓ a la altura del precio. Terminado:
    pruebas, humo y e2e `e2e/borrador-caja.e2e.ts`.
273. [hecho 2026-12-29] **Productos de bodega del mercado: fichas con código y precios** (pedido de V45C0).
    Recolector `npm run mercado:productos` (como el de bebidas del 263): árbol de categorías público de Plaza Vea, Makro, Wong y
    Metro → abarrotes, lácteos, bebidas sin alcohol, limpieza, cuidado personal, snacks, galletas, golosinas, embutidos,
    panadería envasada y comida de mascotas, con EAN y precio → `.cache/mercado/`; `db-apply.sh --mercado` carga una ficha
    «mercado» por código en el catálogo base y los precios en `market_prices` solo para los códigos que la bodega ya tiene
    (repetible: tras registrar productos entran sus precios). Sin migración. Terminado: pruebas `groceryCatalog.test.ts`,
    recolección real y carga.

#### Etapa W — Rediseño pantalla por pantalla (cada bloque: docs/UX.md + auditoría, captura antes/después, axe sin errores)
207. [hecho 2026-12-27] **Vitrina › Productos y Nuevo producto.** Terminado: prueba de humo, e2e de crear y editar un producto, capturas.
208. [hecho 2026-12-27] **Registrar, Plantilla, Cargar mi tienda, Catálogo base y Registros.** Terminado: igual que el 207.
209. [hecho 2026-12-27] **Caja.** Celular primero; medir que escanear → agregar al carrito no se vuelva más lento (anotar ms antes/después).
    Terminado: e2e de cobro y la medición en PROGRESS.
210. [hecho 2026-12-27] **Login, cabecera y navegación de módulos.** Terminado: e2e de entrada y cambio de módulo, capturas.
211. [hecho 2026-12-27] **Cuentas: Comprobantes, Por pagar, fiado y movimiento del día.** Terminado: prueba de humo y capturas.
212. [hecho 2026-12-27] **Inventario, reportes y Finanzas.** Terminado: prueba de humo y capturas.
213. [hecho 2026-12-27] **Equipo, Configuración y Apariencia.** Terminado: prueba de humo y capturas con 3 temas distintos.
214. [hecho 2026-12-27] **Limpieza y presupuesto.** Quitar el CSS que ya no usa nadie; presupuesto de tamaño del bundle inicial
    (prueba que falla si crece más de lo acordado). Terminado: la prueba del presupuesto y capturas sin cambios.

#### Etapa X — Automatización
215. [hecho 2026-12-28] **Integración continua.** `.github/workflows/ci.yml` en cada push y PR: `npm ci`, lint, pruebas, compilación,
    pruebas SQL (Postgres de servicio), Playwright + axe; capturas como artefacto. Sin secretos. Terminado: el workflow
    pasa en GitHub (anotar el enlace de la ejecución).
216. [hecho 2026-12-28] **Dependencias y calidad continua.** `.github/dependabot.yml` (npm y Actions, semanal, agrupado), `npm audit` en
    CI y Lighthouse CI con presupuestos (rendimiento, accesibilidad, buenas prácticas, PWA). Terminado: los presupuestos
    pasan en CI.

#### Etapa Y — Proceso replicable y portafolio
217. [hecho 2026-12-28] **Playbook.** `docs/playbook/`: cómo se construye una plataforma así (etapas, plantillas de CLAUDE.md, BACKLOG y
    PROGRESS, scheduler, reglas de datos y migraciones, checklist de diseño) y la lista para poner Facturo en un negocio
    nuevo (datos, marca, equipo, catálogo, capacitación). Terminado: el playbook, enlazado desde README.
218. [hecho 2026-12-28] **Portafolio.** Caso de estudio (problema, decisiones, arquitectura, antes/después con capturas automáticas) y
    modo demo con datos de ejemplo. Se puede publicar (plan gratis). Terminado: `docs/portafolio/` y la demo local.
219. [hecho 2026-12-28] **Investigación: turno de noche.** Cómo avanzar bloques de noche sin quedarse sin tokens: tamaño de bloque,
    modelos por tipo de tarea, contexto mínimo por agente, tareas programadas en la nube, presupuesto y corte seguro.
    Solo documento (`docs/TURNO-NOCHE.md`), sin implementar. Terminado: el documento con una propuesta y su costo estimado.

### Sprint 9 — Etapa J: Almacén
160. [hecho 2026-12-28] **Módulo Almacén.** Nuevo módulo en la cabecera (Caja · Vitrina · **Almacén** · Cuentas · Finanzas · Equipo) con
    sus pantallas: Resumen, Stock, Vencimientos, Estadísticas, Ofertas y Pedido de la semana. Inventario (recepción,
    conteos, mermas) pasa de Cuentas a Almacén. Permisos nuevos con su explicación: «ver el almacén», «armar pedidos»,
    «usar el asistente» (el ADMIN los trae marcados; migración de usuarios guardados). Terminado: pruebas de acceso y
    navegación, prueba de humo.
    Nota (agente, 2026-12-28): el módulo ya existía desde el bloque 254 (Pedidos); aquí solo pasó Inventario. Las
    pantallas Resumen/Vencimientos/Estadísticas/Ofertas/Pedido llegan con 161–166 (sin pantallas «Pronto» vacías) y los
    permisos nuevos se agregan en el bloque que los use (166 «ver el almacén», 164 «armar pedidos», K «usar el asistente»;
    la nube también necesita su migración en `permission_catalog()`).
161. [hecho 2026-12-28] **Vencimientos por lote.** Lotes explícitos (`StockLot`: producto, vence, cantidad que queda, de qué recepción o
    comprobante); la venta descuenta del lote que vence primero; el conteo y la merma ajustan lotes; la fecha de
    vencimiento se pide al recibir y en las líneas del comprobante si el producto es perecible. Pantalla: vencidos, vence
    en 7/15/30 días, valor en riesgo (a costo), «retirar vencido» (merma con motivo) y «poner en oferta». Aviso en el
    Resumen. Migración desde las fechas actuales de recepción. Terminado: pruebas del FIFO por lote y de la migración.
    Nota (agente, 2026-12-28): los lotes se reconstruyen de los movimientos (`domain/stockLots.ts`, FEFO), no se guardan
    aparte: sirve igual en los dos backends y con los datos viejos. La fecha en las líneas del comprobante de compra y la
    vista SQL de lotes quedan para el 167 (necesitan columna y migración); el aviso en el Resumen, para el 166
    (`expirySummary`).
162. [hecho 2026-12-28] **Estadísticas de productos.** Más vendidos y menos vendidos (unidades, monto y ganancia), sin venta en N días,
    ABC, por categoría y período; CSV. Reusa reportes existentes. Terminado: pruebas de los rankings.
163. [hecho 2026-12-28] **Proyecciones.** Venta diaria esperada por producto (promedio de las últimas semanas con más peso a lo reciente
    y ajuste por día de la semana), días hasta agotar el stock y fecha estimada, ganancia esperada diaria, semanal y
    mensual (venta proyectada × margen), con nivel de confianza («poco historial» si hay pocas semanas). Funciona sin IA.
    Terminado: pruebas con historiales fijos.
164. [hecho 2026-12-28] **Pedido de la semana equilibrado.** Por producto: demanda proyectada para la semana + días de entrega del
    proveedor + stock de seguridad − stock actual, redondeado a cajas del proveedor y con tope por vida útil (no pedir más
    de lo que se vende antes de vencer) y por stock máximo; presupuesto opcional que prioriza lo que más vende (ABC);
    agrupado por proveedor, editable y copiable para WhatsApp. Reemplaza/une los pedidos sugeridos de `restock` y
    `velocity`. Terminado: pruebas de cada regla (cajas, vida útil, tope, presupuesto).
165. [hecho 2026-12-28] **Ofertas y sobrestock: ¿conviene la promoción?** Lista de ofertas vigentes de la tienda (promociones ya
    existentes) y sobrestock (cobertura mayor a N días, con sugerencia de ponerlo en oferta). Evaluador de promociones del
    proveedor: «3 cajas al precio de 2», «10 % comprando 20 cajas»… → días que toma venderlo, riesgo de vencimiento,
    dinero inmovilizado (costo mensual configurable), ahorro neto y ganancia extra; veredicto Conviene / Con cuidado /
    No conviene y la cantidad que sí conviene. Terminado: pruebas del evaluador con casos claros en cada veredicto.
166. [hecho 2026-12-28] **Resumen del Almacén.** Inicio del módulo: valor del stock, por agotarse, vencidos y por vencer, sobrestock,
    pedido sugerido de la semana (monto) y lo más vendido. Terminado: pruebas del resumen.
167. [hecho 2026-12-28] **SQL Etapa J.** Siguiente migración libre (`0044_*.sql`): vencimiento en `purchase_doc_lines` (y en el
    formulario del comprobante, que pasa la fecha a la recepción al aplicar), vista de lotes con el mismo repaso FEFO de `domain/stockLots.ts`, vistas
    de vencimientos, sobrestock y proyección simple, permisos nuevos (casillas «armar pedidos» y «ver el almacén»: los bloques 164 y 166 usan «registrar
    compras» / cualquier permiso del Almacén hasta entonces; `permission_catalog()` + ADMIN marcado + la sección `semana`). Pruebas en el siguiente `tests/NN_*.sql`.
    Hecho: migración `0044_almacen_etapa_j.sql` (aplicada al proyecto real con respaldo), `tests/44_almacen_etapa_j.sql`, app con
    `ver_almacen`/`armar_pedidos` (SCHEMA_VERSION 23 los da a quien ya veía esas pantallas) y la fecha «Vence» en cada línea del comprobante.

### Sprint 10 — Etapa K: Asistente con IA (configurable y barato)
168. [hecho 2026-12-28] **Capa de IA configurable.** `AiAssistant` con proveedores intercambiables desde Configuración › Asistente:
    «Sin IA» (por defecto: textos armados con reglas), Anthropic (sugerido: Claude Haiku 4.5, `claude-haiku-4-5`; ya creado en el bloque 184), o cualquier API compatible
    con OpenAI (endpoint + modelo), para cambiar a uno más barato sin programar. Reglas fijas: los números salen siempre de
    las funciones del dominio (la IA explica y prioriza, no calcula); se le envía un resumen sin datos personales de
    clientes; la respuesta se valida contra un esquema y, si falla, se usa «Sin IA»; tope de gasto mensual y contador de
    consultas; la IA nunca cambia stock, precios ni pedidos sola: propone y el usuario acepta. Pruebas con un proveedor
    falso (sin red). Sin claves en el código. Terminado: pruebas del armado del resumen, la validación y el respaldo.
    Hecho: `domain/aiAdvice.ts` (hechos del Almacén + validación + «Sin IA» + tope), `domain/aiCompatible.ts` (API compatible, clave solo
    en el equipo), tarea «consejo» en `ai-proxy` (desplegada), Configuración › Asistente con dirección, modelo, precios, tope y contador.
169. [hecho 2026-12-28] **Recomendación de la semana.** En Almacén: el asistente revisa pedido, vencimientos, sobrestock, ofertas y
    proyecciones y devuelve una lista corta de acciones («pedir 4 cajas de Inca Kola 500 ml», «poner en oferta el yogur que
    vence el viernes») con el porqué; cada acción se acepta, edita o descarta y al aceptar abre la pantalla que la hace.
    Terminado: pruebas con el proveedor falso y con «Sin IA».
    Hecho: en Almacén › Resumen (`components/almacen/WeeklyAdvice.tsx`, `domain/weeklyAdvice.ts`); cada hecho trae su acción con las
    cantidades del pedido de la semana; la IA solo ordena y explica.
170. [hecho 2026-12-28] **IA para ordenar el catálogo.** Con el asistente activo: normalizar nombres importados («GASEOSA INCAKOLA
    500ML» → «Inca Kola 500 ml»), proponer categoría, marca y contenido, y detectar duplicados; siempre como propuesta en
    lote para revisar. Terminado: pruebas del flujo de propuestas.
    Hecho: `domain/catalogTidy.ts` (reglas del dictado + marcas pegadas, IA opcional en un pedido validado, duplicados) y
    Vitrina › Ordenar catálogo (`admin/CatalogTidyView.tsx`, permiso «productos»); tarea `catalogo` en `ai-proxy` (desplegada).
171. [necesita a V45C0: elegir proveedor de IA y crear su clave] **Conectar la IA real.** Clave guardada en el servidor
    (función de Supabase que hace de intermediario), nunca en el navegador ni en el repo; con Supabase listo (bloque 27).
    También sirve para el bloque 139 (leer la foto de la boleta).

### Sprint 5 — Etapa E: Finanzas
130. [hecho 2026-12-28] **Registros financieros (modelo).** `FinanceEntry`: fecha, ingreso o egreso, categoría (ventas, otros ingresos,
    compras de mercadería, sueldos y pagos a empleados, alquiler del local, servicios, IGV, impuesto a la renta, otros
    tributos, pagos extraordinarios, préstamos, retiro del dueño), monto, cuenta (caja o banco), nota, comprobante
    opcional; corregir guarda el antes; anular, nunca borrar. Ventas y compras aplicadas entran solas sin duplicarse.
    Terminado: pruebas.
    Hecho: `domain/finance.ts` + `State.financeEntries` (SCHEMA_VERSION 24) en el repositorio local; en la nube, con el bloque 137.
131. [hecho 2026-12-28] **Pantalla Finanzas.** Lista por mes con filtros, añadir, corregir y anular registros, totales por categoría.
    Terminado: prueba de humo y pruebas de los totales.
    Hecho: Finanzas › Ingresos y gastos (`admin/FinanceView.tsx`, sección `libro`), lógica en `domain/financeView.ts`.
132. [todo] **Flujo de caja mensual.** Saldo inicial, entradas y salidas por categoría, saldo final, del mes y los últimos
    6 meses, con barras y CSV. Terminado: pruebas del encadenado de saldos.
133. [todo] **Pagos que se repiten.** Alquiler, sueldos (mensual o quincenal), servicios: calendario de lo que toca pagar,
    «Pagado» crea el registro, aviso de lo vencido. Terminado: pruebas de las fechas generadas.
134. [todo] **IGV del mes.** Débito (IGV de ventas) − crédito (IGV de facturas de compra aplicadas; las boletas no dan
    crédito) − saldo a favor anterior = a pagar o saldo a favor; fecha de vencimiento según el último dígito del RUC
    (cronograma editable). Terminado: pruebas del cálculo y del arrastre.
135. [todo] **Renta estimada.** Régimen en Configuración (NRUS, RER, MYPE Tributario, General) con tasas por defecto
    editables; pago a cuenta del mes estimado, con aviso de que es una estimación para el contador. Terminado: pruebas.
136. [todo] **Resumen del dueño.** Inicio de Finanzas: caja y banco disponibles, utilidad del mes (ventas − costo − gastos),
    próximos pagos, IGV y renta estimados. Terminado: pruebas del resumen.
137. [todo] **SQL Etapa E.** Siguiente migración libre (prevista `0024_*.sql`, tras el MVP de la tienda): registros financieros, pagos recurrentes, vistas de flujo de caja e IGV
    del mes. Pruebas en el siguiente `tests/NN_*.sql`.

### Sprint 6 — Calidad
138. [todo] **Revisión de calidad de los módulos nuevos.** Textos, accesibilidad, foco, celular, rendimiento con 20 000
    ventas y 2 000 productos con foto; sin cambiar comportamiento. Anotar lo medido.

---

## Necesitan a V45C0 (no tomar en sesiones automáticas)

26. [necesita a V45C0: probar en su celular y PC] **Prueba real.** Probar la cámara en su celular
    (`npm run dev:phone`) y un lector USB en la PC; anotar en PROGRESS lo que falle.

178c. [necesita a V45C0: crear su cuenta en la app y estar presente] **Cierre real de la revisión de la Etapa S.** Con la 0028 aplicada
    (`bash scripts/db-apply.sh` y `--revisar`), hacer con el dueño el checklist del bloque 178 en PROGRESS.md: crear la cuenta
    del dueño (primera cuenta de la nube), `npm run smoke:supabase` con `FACTURO_SMOKE_EMAIL/PASSWORD`, login real con PIN,
    invitación y activación real de un vendedor, y la prueba de RLS real con ese vendedor (que luego se borra). Terminado: el
    checklist marcado en PROGRESS.md.

27. [reemplazado por los bloques 172–178, Etapa S] **SupabaseRepository.** Instalar
    `@supabase/supabase-js`, implementar `PosRepository` con Supabase (ventas vía `rpc('register_sale')`),
    `getSettings`/`saveSettings` contra la tabla `settings` y el logo en Storage, `.env.example` con `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`, y selector de backend en `src/data/index.ts`.

28. [reemplazado por el bloque 173] **Login y roles.** Supabase Auth, tabla `profiles`, pantallas según rol.

29. [necesita a V45C0: decidir] **Pruebas de interfaz.** Instalar Testing Library + jsdom y probar el flujo
    escanear → cobrar → venta registrada.

30. [reemplazado por los bloques 249, 251 y 252] **Boleta/factura electrónica SUNAT.** Elegir un OSE/PSE con API y
    enviar el comprobante al registrar la venta.

31. [necesita a V45C0: decidir hosting] **Publicar la app** (por ejemplo Vercel o Netlify) para usarla en la
    tienda sin la PC encendida.

32. [necesita a V45C0: decidir si acepta cargar fuentes desde Google] **Google Fonts opcional.** Agregar a
    Apariencia una lista corta de fuentes de Google Fonts (p. ej. Inter, Poppins) que se cargan desde internet,
    con aviso de que sin conexión vuelve a la fuente del sistema y de que Google recibe la IP del equipo.
    Alternativa sin terceros: guardar los archivos de la fuente en `public/fonts/` (revisar su licencia).

139. [hecho 2026-12-25: decidido, pasa al bloque 241 — IA con visión, Groq primero y Gemini de respaldo] **Leer la foto de la
    boleta.** Conectar el lector elegido a la interfaz del bloque 126 para llenar la plantilla desde la foto.
