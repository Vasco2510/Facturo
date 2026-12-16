# Facturo — Caja POS

App web (PWA) de caja para tienda: escaneo continuo de códigos de barras, carrito, total con IGV, medios
de pago, documento del cliente y registro de cada venta y movimiento de stock (kardex).

Guía rápida (ver avance y ejecutar): [docs/GUIA.md](docs/GUIA.md) · Hoja de ruta: [docs/ROADMAP.md](docs/ROADMAP.md) · Especificación y decisiones: [docs/SPEC.md](docs/SPEC.md) · Plan de trabajo: [BACKLOG.md](BACKLOG.md) ·
Bitácora: [PROGRESS.md](PROGRESS.md)

## Requisitos
- Node.js 20 o más nuevo (probado con Node 22) y npm.

## Correr
```bash
npm install          # solo la primera vez (si node_modules no existe)
npm run dev          # http://localhost:5173 en la PC
```
- **Entrar con usuario y PIN:** al abrir la app se elige el usuario con un botón grande y se escribe su PIN (de 4 a 6 dígitos). Quien aún no tiene PIN (el Dueño en una instalación nueva o los cajeros que venían de las ventas) lo crea la primera vez. Tras 5 PIN errados ese usuario queda bloqueado 1 minuto. La sesión dura mientras la pestaña esté abierta; «Cambiar de usuario» vuelve a la pantalla de ingreso. Las ventas y turnos guardan el nombre de quien inició sesión, y cada uno cambia su PIN en «Mi PIN» (en la cabecera).
- **Permisos en toda la app:** cada usuario ve solo los módulos, pantallas y botones que sus permisos le dan (por ejemplo, sin «Ver reportes» no ve Reportes ni la exportación del historial; sin «Ver el movimiento del día» el Cierre muestra solo su turno; sin «Cambiar precios» no cambia precios). Descuentos, anulaciones, devoluciones y registrar un producto desde la caja ya no piden el PIN de Admin: los autoriza un usuario con ese permiso (él mismo si lo tiene, o elige a otro y escribe su PIN), y queda guardado quién autorizó (por ejemplo «Dueño (pidió Ana)»). Si nadie con PIN puede autorizarlo, el botón no aparece. Los PIN errados cuentan para el mismo bloqueo de 1 minuto.
- **Navegación por módulos:** la cabecera tiene Caja · Vitrina · Cuentas · Finanzas · Equipo, y cada uno ve solo los módulos y pantallas que sus permisos le dan (sale de `domain/access.ts`). Caja: vender. Vitrina: Productos, Promociones, Etiquetas, Importar y Apariencia. Cuentas: Historial, Cierre, Turnos, Inventario (con compras y proveedores) y Clientes y fiado. Finanzas: Reportes, Para el contador y Flujo de caja («Pronto»). Equipo: Usuarios, Actividad, Configuración y Respaldo. Ya no hay sección Admin.
- **Apariencia (Vitrina › Apariencia):** con el permiso «Configuración del negocio». Secciones Marca (nombre del negocio —el mismo dato de Equipo › Configuración— y logo), Colores (6 temas listos con versión clara y oscura, modo Claro / Oscuro / Automático según el celular, y cada color editable con aviso de contraste: también cabecera, botones principales, alertas y errores, con el texto encima elegido solo para que se lea), Letras (letra del texto y otra para los títulos, sin internet; tamaño, grosor de los títulos y tamaño del total en la Caja), Estilo (esquinas rectas / suaves / redondas, densidad compacta / normal / amplia y tamaño de los botones de la Caja), Textos (nombre corto en la cabecera, saludo de la Caja, encabezado del ticket, agradecimiento, redes o WhatsApp, pie del ticket y nombres propios de los cinco módulos; cada uno con largo máximo y, vacío, vuelve al de fábrica) e Ícono (los íconos de 192 y 512 px de la app instalada en el celular, desde el logo o, sin logo, la inicial sobre el color principal; se arman en el equipo con un manifest propio, sin internet). A la derecha, vista previa en vivo de la Caja, un ticket y una tarjeta de producto. Nada cambia hasta «Guardar»; «Descartar cambios» vuelve a lo guardado y «Restaurar todo» pone la apariencia de fábrica (conserva el nombre) como borrador. Abajo, **Versiones y archivo**: cada «Guardar» deja una versión (las últimas 15, con quién y cuándo) y «Volver a esta» la pone de nuevo (es un guardado más y queda en la bitácora); «Exportar apariencia (.json)» e «Importar apariencia (.json)» la pasan a otra tienda. El archivo no lleva el nombre, el RUC ni ningún dato del negocio; al importar se revisa todo (un campo desconocido o un valor que la app no reconoce se rechaza) y queda como borrador hasta «Guardar».
- **Equipo:** en Equipo › Usuarios el Dueño crea y edita usuarios: nombre, rol (Dueño, Administrador, Vendedor), PIN inicial (opcional: si se deja vacío, la persona lo crea al entrar) y casillas de permisos agrupadas por módulo (Caja, Vitrina, Cuentas, Finanzas, Reportes, Negocio, Equipo), cada una con su explicación. «Volver a los permisos del rol» pone los del rol; también se cambia el PIN de otro (si lo olvidó), se desactiva y se reactiva. Un administrador o vendedor con «Gestionar el equipo» solo maneja vendedores y no puede dar permisos que él no tiene (esas casillas se ven bloqueadas). Nadie se desactiva a sí mismo y siempre queda un dueño activo.
- **Lector USB/Bluetooth:** conéctalo y escanea; escribe en el campo de la caja y manda Enter.
- **Cámara del celular:** la cámara solo funciona con HTTPS. Con el celular y la PC en la misma red:
  ```bash
  npm run dev:phone    # abre la URL "Network" (https://192.168.x.x:5173) en el celular y acepta el aviso del certificado
  ```
- **Productos de prueba:** la app arranca con 10 productos de ejemplo. Sus códigos están en
  *Productos* (por ejemplo `2000000000015`); puedes escribirlos a mano en la caja para probar.
- Los datos se guardan en el navegador, en IndexedDB (cientos de MB). La primera vez que se abre esta versión, lo que había en `localStorage` se copia solo; si IndexedDB no abre, la app sigue con `localStorage` (unos 5 MB) y lo dice en Equipo › Respaldo. Para empezar de cero: borra los datos del sitio. En IndexedDB las ventas y movimientos se guardan por mes en claves aparte (`pos-app/state/v1/sales/2026-12`…), así un cobro solo reescribe el mes en curso: con 20 000 ventas un cobro pasó de unos 300 ms a unos 20 ms. Respaldos, restauración y unión siguen trabajando con el estado completo.
- **Sin internet:** en producción (`npm run build` y luego `npm run preview`, o el sitio publicado) la app
  instala un service worker propio (`src/pwa/`). Después de abrirla una vez con internet, abre y vende sin
  conexión. Cuando hay una versión nueva, la caja muestra "Actualizar ahora" y la venta en curso no se pierde.
  En `npm run dev` no se registra, para no estorbar la recarga en caliente.
- **Etiquetas de góndola:** Vitrina › Etiquetas imprime en A4 (3 × 8 por hoja) nombre, precio y código de
  barras EAN-13 (codificador propio en `src/domain/ean13.ts`). Puedes elegir productos o sacar solo los que
  cambiaron de precio desde una fecha. En el diálogo de impresión usa escala 100 % para que el lector los lea.
- **Para el contador:** Finanzas › Para el contador muestra un mes con una fila por día (base imponible, IGV, total, anuladas, devoluciones y cobros por medio de pago) y lo exporta a CSV. Es un resumen interno, no la boleta electrónica.
- **Proveedores:** Cuentas › Inventario › Proveedores guarda nombre, teléfono y nota (sugiere los nombres que ya usaste en recepciones). Cada producto puede tener un proveedor habitual. En "Por reponer" › "Pedido por proveedor" se arma un pedido para cada uno, que se copia como texto o se baja en CSV; no se envía nada solo.
- **Pedido por ventas:** Cuentas › Inventario › Por reponer › Pedido por ventas calcula cuánto se vende al día de cada producto (promedio de los últimos 28 días, sin anuladas ni devoluciones, con las partes de los combos) y sugiere lo que falta para cubrir los días que elijas (7 por defecto), sin bajar del stock mínimo. Sale por proveedor, se copia como texto, se baja en CSV o se imprime.
- **Importar que crea y actualiza:** Vitrina › Importar lee un Excel (.xlsx, la primera hoja) o un CSV con la columna `codigo` y las que quieras cambiar (nombre, precio, stock, categoria, costo, minimo). Los códigos que no existen se crean; los que ya existen se actualizan. Antes de guardar muestra cada fila como nuevo, cambia (qué campo, antes → después), igual o error. El stock de un producto que ya existe se toma como «es lo que hay» (ajuste por la diferencia) o «llegó» (ingreso); una celda vacía no cambia nada. Cambiar precios y mover stock piden su permiso. Se aplica todo o nada: con una fila con error no se guarda ninguna. El cálculo (`domain/importPlan.ts`) recibe filas, y el lector de Excel (`domain/xlsx.ts`, sin paquetes: ZIP leído a mano y `DecompressionStream`) entrega las mismas filas que el CSV. «Descargar plantilla» la baja en Excel (.xlsx con la hoja Productos para llenar y la hoja Ayuda que explica cada columna; `domain/importTemplate.ts` y un ZIP sin compresión escrito a mano en `domain/zipWrite.ts`) o en CSV, con las columnas y una fila de ejemplo; la pantalla también explica cada columna.
- **Vitrina en tarjetas:** Vitrina › Productos muestra cada producto en una tarjeta con foto, nombre, precio, stock y avisos (agotado, stock negativo, reponer, margen bajo, inactivo). Filtra por categoría, estado (activos, por reponer, sin stock, margen bajo, inactivos o todos) y búsqueda por nombre o código. «Edición rápida» cambia ahí mismo el nombre, el precio (queda en el historial) y el stock: se escribe lo que hay y un motivo, y se guarda como ajuste en el kardex. Cada campo pide su permiso (editar productos, cambiar precios, ajustar stock); «Ficha» abre el formulario completo.
- **Fotos de productos:** al crear o editar en Vitrina › Productos, «Subir foto» o «📷 Tomar foto» (en el celular abre la cámara). JPG, PNG o WebP de hasta 10 MB; se reduce a 512 px y se guarda aparte de los datos (clave `pos-app/photos/<id>`), así no hace más lento cada guardado. «Quitar foto» la borra. Se guarda al tocar «Guardar», queda en la bitácora y el respaldo incluye las fotos.
- **Precio por mayor:** en Vitrina › Productos, "Precio por mayor" acepta hasta 3 escalones, por ejemplo `12 a 4.20; 24 a 4.00` (desde 12 unidades a S/ 4.20 c/u). La caja lo aplica sola y lo muestra en la línea y el ticket; si el producto también tiene promoción, usa la que más le conviene al cliente, sin sumarlas.
- **Arqueo por billetes y monedas:** al cerrar un turno (Cierre del día), marca "Contar por billetes y monedas" y escribe cuántos hay de cada uno; el total llena lo contado y el conteo queda en el historial de turnos.
- **Dinero que entra o sale sin ser venta:** con el turno abierto (Cierre del día), "Entra o sale dinero sin ser venta" registra, con motivo, un pago a proveedor en efectivo, una compra menor, un retiro o el cambio traído del banco. Lo que debería haber en caja (del turno y del día) lo suma o resta, una salida no puede pasar lo que hay, y cada movimiento queda en la bitácora.
- **Ganancia por producto:** Finanzas › Reportes › Ventas muestra la ganancia total y por producto o categoría, con el porcentaje. Usa el costo que tenía el producto al venderse (se guarda en cada venta); los productos sin costo se cuentan aparte y no entran en la ganancia.
- **Productos más importantes (ABC):** Finanzas › Reportes › Ventas › Más importantes ordena los productos del período por venta neta con su porcentaje y el acumulado. Clase A: los que juntan hasta el 80 % de lo vendido; B: hasta el 95 %; C: el resto. Muestra la ganancia por clase, filtra al tocar una clase y exporta a CSV.
- **Comparar con el período anterior:** en Finanzas › Reportes › Ventas, debajo de los totales, el % de cambio de ventas, monto neto, ticket promedio y ganancia contra el período anterior del mismo largo (por ejemplo, estos 7 días contra los 7 de antes). Pasa el dedo o el mouse para ver los montos de antes y de ahora.
- **Ventas por día de la semana:** Finanzas › Reportes › Ventas › Por día de la semana muestra, de lunes a domingo, las ventas, el monto neto y el ticket promedio del período, con una barra por día. Marca el mejor día según el promedio por día, porque un período puede tener más lunes que domingos.
- **Ventas por cajero:** Finanzas › Reportes › Ventas › Por cajero muestra, para el período, las ventas, el monto neto, el ticket promedio y los descuentos de cada cajero, más las ventas anuladas (para quien cobró) y las devoluciones (para quien las registró). La fila Total cuadra con el reporte, y se exporta a CSV.
- **Precio programado:** en Vitrina › Productos › Precios programados, elige un producto, el precio nuevo y desde qué día rige. Ese día, al abrir la app, el precio cambia solo y queda en el historial de precios y en la bitácora; antes se puede cancelar. Si para entonces choca con un precio por mayor, no se aplica y se anota por qué.
- **Meta de venta del día:** en Equipo › Configuración puedes poner una meta diaria en soles (opcional). La caja muestra una barra con lo vendido hoy, el % y cuánto falta, y el cierre del día dice si se cumplió. Se compara con lo vendido neto (vendido menos devuelto).
- **Teclas rápidas:** en Equipo › Configuración › Teclas rápidas de la caja, elige hasta 24 productos (por ejemplo pan, bolsas o lo que más vendes), con un texto corto opcional y su orden. En la caja aparecen como botones arriba del carrito: un toque agrega el producto como si lo escanearas, y si es por kg pide el peso.
- **Margen bajo:** en Vitrina › Productos aparece un aviso cuando un producto se vende a pérdida o sin ganancia, y el estado «Margen bajo» en el filtro para ver solo esos. Si eliges un margen mínimo en Configuración, también avisa los que quedan por debajo y sugiere el precio que llega a ese margen. Los combos usan el costo de sus partes.
- **Lista de precios:** en Vitrina › Productos, el botón «Lista de precios» imprime o guarda en PDF (A4) los productos activos agrupados por categoría, con nombre, código, precio y precio por mayor si hay. Si eliges una categoría en el filtro, sale solo esa.
- **Cambios de precio:** Vitrina › Productos › Cambios de precio muestra los cambios de un período (30 días por defecto): producto, precio de antes y de después, % de cambio, quién y cuándo, con cuántos subieron y bajaron. Filtra por producto y se exporta a CSV. Los precios programados salen con «(programado)».
- **Cliente conocido:** al cobrar, si el DNI, CE o RUC ya compró antes, la caja muestra cuántas compras lleva, cuánto gastó, su ticket promedio, la última visita y lo que suele llevar.
- **Exportar catálogo:** Vitrina › Productos › Exportar catálogo baja todos los productos a CSV. Las primeras columnas (codigo;nombre;precio;stock;categoria;costo;minimo) son las de la importación, así sirve de plantilla para otra tienda; luego van unidad, activo, proveedor, códigos extra, PLU, combo y margen.
- **Se venden juntos:** Finanzas › Reportes › Ventas › Se venden juntos muestra los pares de productos que más salen en el mismo ticket (al menos 2 veces), con el % de los tickets de varios productos, y se exporta a CSV. Sirve para ubicar productos cerca o armar combos.
- **Aviso de stock bajo en caja:** en el carrito, la línea cuyo producto quedará en su stock mínimo o debajo al cobrar muestra «⚠ Quedarán N, mínimo M: reponer». Suma lo que piden todas las líneas, y un combo avisa por sus partes.
- **Día y hora:** Finanzas › Reportes › Ventas › Día y hora muestra un mapa de calor de lunes a domingo por hora: cada casilla con cuántas ventas hubo y un color más intenso donde más se vendió, y la casilla pico. Sirve para planear turnos.
- **Clientes que dejaron de venir:** Cuentas › Clientes y fiado › Dejaron de venir lista a quienes compraron 2 o más veces y no vuelven hace más de N días (30 por defecto), primero los que más gastaron, con su última compra; se exporta a CSV.
- **Historial de la meta diaria:** Finanzas › Reportes › Ventas › Meta diaria muestra cada día del período con su venta neta frente a la meta, cuántos días la alcanzaron, la mejor racha y la racha actual. Se mide con la meta guardada hoy.
- **Devoluciones y anulaciones por motivo:** Finanzas › Reportes › Devoluciones agrupa los motivos (sin separar por mayúsculas, tildes ni espacios) con cuántas veces y cuánto, muestra los productos más devueltos y se exporta a CSV.
- **Buscar ventas:** en Historial › Ventas, un buscador por número de ticket (#123), DNI/RUC o código de barras, nombre del cliente o del producto, cajero o monto exacto (12.50), sobre todas las ventas guardadas (hasta 100 resultados). «Exportar lo encontrado» baja esos resultados en el mismo CSV que las ventas.
- **Turnos y diferencias de caja:** Cuentas › Turnos lista los cierres del período con esperado, contado y diferencia, y por cajero cuántos turnos, cuánto faltó y sobró; se exporta a CSV.
- **Revisión del catálogo:** Vitrina › Productos › Revisión del catálogo lista los productos activos sin costo, sin categoría, con un código EAN/UPC cuyo dígito de control no cuadra o con el nombre repetido; tocar uno lo busca en la lista.
- **Ventas por proveedor:** Finanzas › Reportes › Ventas › Por proveedor suma cantidad, neto y ganancia según el proveedor habitual de cada producto (un combo cuenta como combo); "Sin proveedor" va al final y se exporta a CSV.
- **Ventas por fecha:** Finanzas › Reportes › Ventas › Por fecha muestra cada día del período (también los días sin ventas) con tickets, neto, ticket promedio, unidades por ticket y ganancia, y una fila de total; se exporta a CSV.
- **Stock negativo:** Cuentas › Inventario › Conteo / ajuste lista los productos con stock bajo cero, cuánto falta y desde qué movimiento quedó así; tocar uno abre su ajuste.
- **Días de inventario por categoría:** Finanzas › Reportes › Inventario muestra, por categoría, el stock al costo, el costo vendido por día en los últimos 30 días y cuántos días alcanza; se exporta a CSV.
- **Vencimientos:** al registrar una recepción, cada línea acepta una fecha "Vence" (opcional). Cuentas › Inventario › Vencimientos muestra lo vencido y lo que vence en los próximos 7 a 90 días, con lo que podría quedar de esa recepción (se supone que se vende primero lo más antiguo).
- **Mermas:** Cuentas › Inventario › Mermas registra lo que se pierde (vencido, roto o dañado, robo o pérdida, consumo interno u otro con nota). Sale del stock con el costo de ese momento, y el reporte del período suma el costo perdido por motivo y producto, exportable a CSV.
- **Devolución a proveedor:** Cuentas › Inventario › Devolver a proveedor: escanea lo que vuelve (vencido, fallado u otro), con proveedor y documento. Sale del stock con el costo de ese momento, aparece en Compras como devolución (con lo devuelto por proveedor) y en el reporte de mermas como un total aparte.
- **Precios en lote:** Vitrina › Productos › Cambiar precios en lote sube o baja una categoría, un proveedor o todo, en % o en soles, redondeando a 10 céntimos. Muestra antes cómo queda cada precio, avisa (y deja igual) los productos cuyo precio por mayor dejaría de ser menor, y cada cambio queda en el historial de precios y en la bitácora.
- **Combos:** en Vitrina › Productos, un producto por unidad puede ser un combo de otros (campo "Combo": código x cantidad de cada parte, hasta 6). No tiene stock propio: muestra cuántos alcanzan con sus partes, al venderlo descuenta las partes (y avisa cuál no alcanza), su costo es la suma de las partes, y una devolución o anulación devuelve las partes tal como se vendieron.
- **Conteo por categoría:** Cuentas › Inventario › Conteo por categoría: elige una categoría, escribe lo que contaste en el estante y ajusta todas las diferencias juntas con un motivo (inventario cíclico). Muestra lo que falta, lo que sobra y su valor; lo que dejas en blanco no cambia, y si hubo una venta mientras contabas te avisa para contar de nuevo.
- **Productos sin movimiento:** Finanzas › Reportes › Inventario lista los productos activos con stock que no se venden hace 15, 30, 60 o 90 días, primero los que más dinero tienen parado (valor al costo), con la última venta y los días sin vender. Muestra el total parado y se exporta a CSV. Vender un combo cuenta como venta de sus partes.
- **Fiado:** en la caja, el medio de pago "Fiado" deja la venta (o una parte) a cuenta del cliente; pide documento y nombre. Cuentas › Clientes y fiado › Fiado muestra quién debe y cuánto, el estado de cuenta, los abonos (con medio de pago; el efectivo entra al turno abierto) y un tope opcional por cliente. Una devolución de una venta fiada puede descontarse del fiado. El cierre del día muestra lo fiado y los abonos recibidos (los abonos en efectivo suman a lo que debería haber en caja), y cada abono puede imprimir un comprobante con el saldo que queda. Cada cuenta muestra desde hace cuántos días debe (los abonos pagan primero lo más antiguo), con filtro de más de 15, 30 o 60 días y orden por antigüedad.

## Probar
```bash
npm test             # pruebas de dominio y del repositorio (vitest)
npm run typecheck    # tsc
npm run build        # typecheck + build de producción en dist/
```
Antes de dar por terminado cualquier cambio, `npm test` y `npm run build` deben pasar.

## Sesiones automáticas en la nube
La carpeta compartida no admite symlinks, así que `node_modules` no se guarda ahí: hay una copia
empaquetada en `.cache/node_modules.tgz` (ignorada por git). Cada sesión:
```bash
bash /mnt/project-files/pos-app/scripts/cloud-session.sh start   # copia el proyecto a ~/pos-work con node_modules
cd ~/pos-work && npm test && npm run build                        # trabajar aquí
bash ~/pos-work/scripts/cloud-session.sh sync                     # copiar los cambios de vuelta
```
Las reglas para tomar bloques están al inicio de [BACKLOG.md](BACKLOG.md). En tu PC no necesitas esto:
`npm install` y listo.

## GitHub
Repositorio: https://github.com/Vasco2510/Facturo. `main` es lo revisado; el trabajo diario va a la rama `desarrollo`
(un commit por bloque) y se une a `main` con un PR. `node_modules/`, `dist/` y `.cache/` están en `.gitignore`.
Pruebas SQL sin tocar tu Postgres: `bash scripts/sql-test.sh`.

## Estructura
```
src/domain/      lógica pura (carrito, IGV, DNI/RUC, pagos, códigos) — con pruebas
src/data/        PosRepository (contrato) y LocalRepository (IndexedDB vía idbStore.ts, o localStorage); elegir backend en src/data/index.ts
src/scanner/     lector USB (ScanInput), cámara (CameraScanner), pitido
src/components/  pantallas Caja, Productos, Historial
supabase/        esquema SQL, funciones, RLS y seed (probado en Postgres local; ver supabase/README.md)
```
