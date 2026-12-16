# Base de datos (Supabase / Postgres)

Borrador listo para cuando se cree el proyecto de Supabase (BACKLOG, bloque 27). Hoy la app sigue
guardando en el navegador; nada de esto se ha ejecutado en un proyecto real.

| Archivo | Qué tiene |
|---|---|
| `migrations/0001_init.sql` | Tablas base: perfiles, productos, clientes, ventas, líneas, pagos, movimientos |
| `migrations/0002_roles_rls_and_ops.sql` | Descuentos, devoluciones, configuración y marca, historial de precios, PIN de admin, funciones de venta/devolución/anulación/stock, vistas de cierre, RLS por rol y bucket `branding` |
| `migrations/0003_reports_and_shifts.sql` | Vistas de reportes (`report_lines`, `report_daily_products`, `report_hourly`, solo admin) y turnos de caja (`cash_shifts`, `open_shift`, `close_shift`) |
| `migrations/0004_promotions_customers_inventory.sql` | Promociones por cantidad (tabla `promotions`, aplicadas en `register_sale`), resumen de clientes y corrección de nombre, inventario valorizado, recepciones con proveedor (`register_receipt`, `purchases_by_receipt`) |
| `migrations/0005_codes_and_activity.sql` | Códigos extra por producto (`product_codes`, únicos frente a los principales, máximo 5; `find_product_by_code`), bitácora de actividad (vista `activity`, solo admin, armada con las tablas existentes más `activity_log`, que llenan triggers y `log_activity` para restauraciones), `sales.merged_from_number` |
| `migrations/0006_suppliers_wholesale_accounting.sql` | Proveedores (`suppliers`, nombre único sin importar mayúsculas) y proveedor habitual (`products.supplier_id`), precios por mayor (`wholesale_tiers`, hasta 3 escalones, cada uno más barato; `register_sale` aplica el que más ahorra frente a la promoción, sin sumarlos, y marca `sale_items.wholesale`), vista `accounting_daily` para el contador (por día de Lima, solo admin) y la bitácora anota proveedores y precios por mayor |
| `migrations/0007_fiado_payment_method.sql` | Agrega el medio de pago `fiado`. Va solo porque un valor nuevo de un enum no se usa en la misma transacción en que se agrega |
| `migrations/0008_count_profit_expiry_credit.sql` | Fiado: tope por cliente (`customers.credit_limit_cents`, solo con `set_credit_limit`), abonos (`credit_payments`, solo con `register_credit_payment`), reglas al cobrar y al devolver (triggers en `payments` y `sale_returns`), vistas `credit_accounts` y `credit_statement`. `close_shift` acepta el conteo por billetes y monedas y suma los abonos en efectivo. `sale_items.unit_cost_cents` guarda el costo al vender, `report_lines` lo usa y `report_profit_daily` da la ganancia. `register_receipt` acepta `expires_on` y la vista `expiring_lots` muestra lo vencido y lo que vence. `accounting_daily` suma la columna `fiado_cents` |
| `migrations/0009_waste_bulk_prices_credit_age.sql` | `credit_accounts` suma `oldest_unpaid_at` y `debt_age_days` (los abonos pagan primero lo más antiguo). Mermas con motivo: `register_waste` (solo admin) guarda el motivo y el costo del momento en `stock_movements`, y las vistas `waste_report` y `waste_by_reason` las suman (solo admin). `bulk_change_prices` cambia precios por categoría, proveedor o todo, en % o en céntimos, redondeando a 10 céntimos: sin `p_apply` es solo la vista previa, y con `p_apply` aplica en una transacción y deja fuera los que tienen aviso |
| `migrations/0010_cash_moves_supplier_returns_abc_combos.sql` | Entradas y salidas de efectivo del turno: `register_cash_move` (con turno abierto; una salida no puede pasar lo que debería haber en la caja) y `close_shift` las cuenta en el esperado (`moves_in_cents`, `moves_out_cents`). Devolución a proveedor: `return_to_supplier` (solo admin, nunca deja stock negativo) y la vista `supplier_returns`. `report_abc(desde, hasta)` clasifica los productos en A, B y C por venta neta (solo admin). Combos: `set_combo` (solo admin) arma el combo en `combo_items`; al vender, anular o devolver se mueven sus partes, la línea guarda las partes y su costo, y `combo_stock` muestra cuántos alcanzan |
| `migrations/0011_category_count_scheduled_prices_daily_goal.sql` | `apply_category_count` (solo admin) ajusta juntas las diferencias del conteo de una categoría, todo o nada, y avisa si el stock cambió mientras se contaba. Precios programados: `schedule_price` y `cancel_scheduled_price` (solo admin), y `apply_due_prices()` aplica los que ya rigen hoy en Lima (llamarla al abrir la app o una vez al día con pg_cron); si choca con un precio por mayor queda `omitido` con el motivo. `settings.daily_goal_cents` y la vista `daily_goal_progress` con el avance de hoy |
| `migrations/0012_quick_keys_low_margin_cashier_report.sql` | Teclas rápidas: tabla `quick_keys`, `set_quick_keys(jsonb)` (solo admin, reemplaza todas, máx. 24) y la vista `quick_key_buttons` con los productos activos en orden. `settings.min_margin_pct` y la vista `low_margin_products` (solo la ve un admin) con lo que se vende a pérdida, sin ganancia o bajo el mínimo; los combos usan el costo de sus partes (`pos_unit_cost`). `report_by_cashier(desde, hasta)` (solo admin): ventas, neto, ticket promedio, descuentos, anuladas y devoluciones por cajero |
| `migrations/0013_suggested_order_idle_weekday_price_changes.sql` | Solo lectura. `report_suggested_order(días, historia)`: cuánto pedir por proveedor según la venta diaria promedio, sin bajar del mínimo (cajero y admin). Solo admin: `report_idle_products(días)` (con stock y sin ventas, de mayor a menor valor al costo), `report_by_weekday(desde, hasta)` (lunes a domingo, con el mejor día por promedio) y `report_price_changes(desde, hasta, producto)`. Ayudantes internos `pos_sold_lines` (combos como sus partes) y `pos_product_supplier` |
| `migrations/0014_customer_visit_pairs_catalog.sql` | Solo lectura. `customer_visit(doc_tipo, doc_numero)`: compras vigentes, gastado, ticket promedio, última compra y lo que más lleva, para la caja (cajero y admin). Solo admin: `report_product_pairs(desde, hasta, límite, mínimo)` (pares de productos en el mismo ticket, con % de los tickets de varios productos) y la vista `catalog_export` (mismas columnas que el CSV del catálogo, costo del combo por sus partes). El aviso de stock bajo en caja se calcula en la app |
| `migrations/0015_heatmap_lapsed_goal_history_reasons.sql` | Solo lectura y solo admin. `report_heatmap(desde, hasta)` (ventas y neto por día de la semana y hora de Lima), `report_lapsed_customers(días)` (2 o más compras y sin volver), `report_goal_history(desde, hasta)` (cada día frente a la meta, con mejor racha y racha actual), `report_reasons(desde, hasta)` y `report_returned_products(desde, hasta)` (motivos agrupados con `pos_reason_key` y productos más devueltos) |
| `migrations/0016_sale_search_shifts_catalog_review_supplier_sales.sql` | `search_sales(texto, límite)` para todo el personal (ticket, documento, código, monto o texto, sin tildes), y solo admin: `report_shifts(desde, hasta)` (turnos cerrados por cajero con faltantes y sobrantes), la vista `catalog_review` (sin costo, sin categoría, dígito de control mal con `pos_gs1_valid`, nombre repetido) y `report_sales_by_supplier(desde, hasta)` (neto, cantidad y ganancia por proveedor habitual) |
| `migrations/0017_sales_by_date_negative_stock_inventory_days.sql` | Solo lectura y solo admin. `report_sales_by_date(desde, hasta)` (cada día de Lima, también sin ventas, con tickets, neto, ticket promedio, unidades por ticket sin kg y ganancia, más una fila de total con `day` nulo; se corta a 366 días), la vista `negative_stock` (activos no combo bajo cero, cuánto falta y desde qué movimiento) y `report_inventory_days(días)` (por categoría: stock al costo, costo vendido por día con los combos por sus partes y cuántos días alcanza) |
| `migrations/0018_team_roles_permissions.sql` | Etapa A: roles `owner` y `vendedor` (`cajero` queda como su nombre viejo), `profiles.permissions` (jsonb) y `profiles.active`, `permission_catalog()` y `has_permission(permiso)`; `save_team_member`, `deactivate_team_member` y `set_user_pin` con las reglas de la app (solo el dueño toca admins y dueños, nadie da permisos que no tiene, siempre un dueño activo, nombre sin repetir) y bitácora «equipo»; `authorize_action(quién, permiso, pin)` con bloqueo de 1 minuto tras 5 PIN errados; RLS, `add_stock_movement` y `pos_authorize` con permisos donde decía admin |
| `migrations/0019_product_photos_import.sql` | Etapa B (Vitrina): `products.photo_path` (siempre `<id del producto>/<archivo>`, con bitácora al poner, cambiar o quitar la foto) y bucket privado `products` (máx. 1 MB, PNG/JPEG/WebP; lo ve el personal activo, sube/cambia/borra quien tiene «Ver y editar productos»); `import_products(filas, modo, aplicar)` con las reglas de `planImport`: vista previa (nuevo / cambia con antes → después / igual / error, mismos textos que la app) o aplicar todo o nada, stock por ajuste (`conteo`) o ingreso (`llegada`), precio con historial, permisos «importar en lote», «cambiar precios», «ajustar stock» y «registrar compras», y resumen en la bitácora |
| `migrations/0020_appearance.sql` | Apariencia (bloques 140 a 146): `settings` suma `theme_dark`, `color_mode` (claro / oscuro / auto), `style` y `texts`; `theme`, `theme_dark`, `typography`, `style` y `texts` se validan con las opciones de la app (campo que falta = de fábrica, desconocido = rechazado; largos y módulos sin repetir como `textsProblem`). `logo_url` guarda la ruta en `branding` (nombre plano). Tabla `appearance_versions` (últimas 15, con quién, cuándo y motivo guardado / importada / restaurada / inicial; la llena un trigger y la lee quien tiene «configuración»), `save_appearance(apariencia, motivo, desde)` y `restore_appearance_version(id)` con bitácora como la app; un logo que usa la configuración o una versión no se borra ni se cambia. Bucket público `app-icons` (PNG, 256 KB, `icon-192.png` e `icon-512.png`) |
| `seed.sql` | Los mismos productos de ejemplo de la app (se genera desde `src/data/seed.ts`) |
| `tests/` | Simulador mínimo de Supabase y pruebas de las funciones y de RLS |

## Reglas que hace cumplir la base
- **Equipo (0018):** owner, admin y vendedor con permisos por usuario (los de `src/domain/permissions.ts`). El owner
  siempre puede todo; un usuario desactivado nada. Las tablas piden el permiso que corresponde (productos, precios,
  configuración, proveedores, bitácora…); el admin de antes los tiene todos y el cajero los del vendedor. Mientras no
  haya ningún owner (bases de antes) los roles se cambian como antes; desde el primer owner rigen las reglas del equipo
  y los usuarios nuevos de Auth nacen vendedores desactivados.
- **Cajero:** lee catálogo, ventas y configuración; vende solo con `register_sale`. No cambia precios ni stock.
- **Admin:** edita productos y configuración, mueve stock con `add_stock_movement`, sube el logo.
- **Descuento, devolución y anulación:** los hace un admin, o un cajero con el PIN de administrador
  (`set_admin_pin`). Queda guardado si se usó el PIN.
- **Vitrina (0019):** la foto de un producto vive en el bucket privado `products`, en la carpeta del producto. La
  importación en lote (`import_products`) se guarda toda o nada y pide los mismos permisos que la app.
- **Apariencia (0020):** cambiarla pide «Configuración del negocio»; cada cambio deja una versión (últimas 15) y la
  versión guarda la ruta del logo, no el archivo: la app sube cada logo nuevo con otro nombre.
- **Stock:** solo cambia con movimientos; un `update` directo al stock se rechaza. Cada cambio de precio queda en `price_changes`.
- **Turnos de caja:** uno abierto a la vez; se abren y cierran solo con `open_shift` y `close_shift`. El cierre calcula
  el efectivo esperado (fondo + efectivo de ventas vigentes − reembolsos en efectivo) y pide nota si no cuadra.
- **Reportes:** solo un admin ve filas; montos ya con descuentos y menos reembolsos, margen con el costo actual.
- **Promociones:** las crea y desactiva un admin (no se borran); `register_sale` aplica la vigente que más descuenta
  donde no hay descuento manual, sin PIN, e ignora un descuento que la caja diga que es de promoción.
- **Precios y totales:** se recalculan en el servidor con el catálogo, con las mismas reglas que la app
  (IGV incluido, descuentos, S/ 700 con documento y nombre, DNI/CE/RUC).

## Probar sin Supabase
Con Postgres 16 instalado (por ejemplo en Ubuntu: `postgresql`), en una base local vacía:
```bash
PGHOST=localhost PGUSER=postgres bash supabase/tests/run_local.sh   # imprime "TODAS LAS PRUEBAS SQL PASARON"
```
El script crea y borra una base `pos_sql_test`. `tests/00_supabase_stub.sql` imita `auth.uid()`, los roles y
`storage`; en Supabase real eso ya existe y ese archivo no se usa.

## Al crear el proyecto (con V45C0)
1. `supabase link` y `supabase db push` para aplicar las migraciones.
2. Crear el primer usuario en Auth y, en el editor SQL: `update profiles set role = 'owner' where id = '<id>';`
3. Con ese dueño, `select set_user_pin(auth.uid(), '<pin>');` (y, mientras la caja use el PIN de antes, `select set_admin_pin('<pin>');`).
4. Los demás usuarios se invitan en Auth y el dueño los activa con `save_team_member`.
