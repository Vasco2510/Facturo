# Especificación — Caja POS con trazabilidad

## Objetivo
Una app tipo caja de supermercado para una tienda: escanear varios productos seguidos, calcular el total,
cobrar con distintos medios de pago, pedir el documento del cliente y dejar registro de cada venta y de cada
movimiento de stock, para poder auditar por día o semana.

## Roles
- **Cajero:** escanea, cobra, ve el historial del día.
- **Admin:** todo lo anterior + productos, precios, ingresos de mercadería, ajustes de stock, anulaciones y reportes.
  (Hoy no hay login: el nombre del cajero se elige arriba a la derecha. Login real llega con Supabase.)

## Funciones (v0.1 = hecho)
| Función | Estado |
|---|---|
| Escaneo continuo con lector USB/Bluetooth (campo siempre enfocado + Enter) | v0.1 |
| Escaneo continuo con cámara del celular (BarcodeDetector nativo, ZXing de respaldo en iPhone/Firefox) | v0.1 |
| Carrito: sumar al reescanear, +/−, editar cantidad, quitar, `3*código` | v0.1 |
| Totales con IGV 18 % incluido (op. gravada + IGV) | v0.1 |
| Medios de pago: efectivo (con vuelto y billetes rápidos), tarjeta, Yape, Plin, transferencia | v0.1 |
| Documento del cliente: DNI, carné de extranjería, RUC (con dígito verificador) | v0.1 |
| Regla SUNAT: venta > S/ 700 exige documento y nombre | v0.1 |
| Registro atómico: venta + líneas + pagos + movimiento de stock por línea | v0.1 |
| Productos: alta/edición, ingreso de mercadería, ajuste por conteo | v0.1 |
| Historial de ventas y kardex por producto | v0.1 |
| Sección Admin con PIN (productos, historial de precios, inventario por escaneo) | BACKLOG 1–3 |
| Configuración del negocio y marca editable sin programar: nombre, logo, colores, tipografía | BACKLOG 4–7 |
| Pagos mixtos, anulación, devoluciones, cierre de caja, CSV, ticket, Supabase, login | ver BACKLOG |

## Decisiones (valores por defecto)
- **Stack (estándar, con mucha documentación):** React 19 + TypeScript + Vite, como PWA. Una sola web sirve
  en el celular (cámara) y en la PC (lector USB, que funciona como teclado). Sin tiendas de apps ni
  compilación nativa. Base de datos objetivo: **Supabase** (Postgres administrado + Auth + Storage para el
  logo + API REST/realtime). Es SQL estándar, así que se puede migrar a cualquier Postgres si hiciera falta.
- **Hoy no hay base de datos en un servidor:** todo se guarda en el navegador (`localStorage`) a través de
  `LocalRepository`. Las pantallas solo hablan con el contrato `PosRepository`, así que pasar a Supabase es
  cambiar una línea en `src/data/index.ts` cuando exista `SupabaseRepository`.
- **Marca editable (tipo CMS):** nombre, logo, colores y tipografía se guardan como configuración (`Settings`)
  y se aplican con variables CSS, así que se cambian desde Admin sin tocar código.
- **Datos:** detrás de la interfaz `PosRepository` (`src/data/repository.ts`). Hoy `LocalRepository`
  guarda en `localStorage` para trabajar sin cuentas; el siguiente backend es Supabase (Postgres). El esquema,
  las funciones (`register_sale`, `return_items`, `void_sale`, `add_stock_movement`), RLS por rol y el bucket
  del logo están en `supabase/migrations/` (probados en un Postgres local, aún no en un proyecto Supabase).
- **Dinero:** siempre en céntimos (enteros). Los precios de góndola incluyen IGV; el IGV se desglosa del total.
- **Stock negativo:** por defecto se avisa en la caja pero se permite vender (no se detiene la cola por un
  inventario desactualizado); queda marcado en el kardex. Se puede bloquear con `allowNegativeStock: false`.
- **Precios y totales:** el repositorio los recalcula desde el catálogo; no confía en lo que manda la pantalla.
- **El stock solo cambia por movimientos** (`sale`, `purchase`, `adjustment`, `return`, `void`), nunca editando el producto.
- **Ticket:** correlativo interno. No es boleta electrónica SUNAT (eso requiere un OSE/PSE; ver BACKLOG).
- **Códigos de ejemplo:** EAN-13 con prefijo 200 (uso interno según GS1), así no chocan con productos reales.

## Modelo de datos
```
products(id, barcode UNIQUE, name, price_cents, cost_cents?, stock, unit, active)
customers(id, doc_type DNI|CE|RUC, doc_number, name?)            UNIQUE(doc_type, doc_number)
sales(id, number, created_at, cashier_id, customer_id?, subtotal_cents, tax_cents, total_cents, status, voided_*)
sale_items(id, sale_id, product_id, barcode, name, unit_price_cents, quantity, line_total_cents)   -- copia de precio/nombre
payments(id, sale_id, method, amount_cents, received_cents?, change_cents?, reference?)
stock_movements(id, product_id, type, quantity(+/-), stock_after, sale_id?, note?, user_id, created_at)
profiles(id = auth.users.id, display_name, role admin|cajero)
```
Trazabilidad: cada unidad que sale o entra tiene un `stock_movement` con usuario, hora, saldo resultante y,
si fue venta, el `sale_id`. Sumando movimientos se reconstruye el stock de cualquier fecha.

## Estructura
```
src/domain/    lógica pura y probada (carrito, IGV, documentos, pagos, códigos)
src/data/      PosRepository + LocalRepository (+ SupabaseRepository a futuro)
src/scanner/   lector USB, cámara, pitido
src/components/ pantallas: Caja, Productos, Historial
supabase/      migraciones SQL
```
