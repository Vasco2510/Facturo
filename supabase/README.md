# Base de datos (Supabase / Postgres)

Migraciones para el proyecto de Supabase (se aplican con `scripts/db-apply.sh`, ver abajo). Hoy la app sigue
guardando en el navegador; el backend Supabase llega en los bloques 173 a 178.

| Archivo | Qué tiene |
|---|---|
| `migrations/0001_init.sql` | Tablas base: perfiles, productos, clientes, ventas, líneas, pagos, movimientos. Quita los privilegios por defecto de Supabase a anon y authenticated |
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
| `migrations/0021_purchase_docs_payables.sql` | Etapa D (Cuentas, bloques 123 a 128): `purchase_docs` y `purchase_doc_lines` (factura, boleta, nota de venta o guía; borrador / aplicado / anulado), que solo se escriben con `save_purchase_draft` (revisa solo la forma, como `cleanPurchaseDoc`), `delete_purchase_draft`, `set_purchase_doc_photo`, `apply_purchase_doc` y `void_purchase_doc`. `purchase_doc_checks(id)` da los chequeos y textos de `purchaseDocChecks` (error impide aplicar, aviso no) y `purchase_cost_offers(id)` los costos con IGV que se ofrecen. Aplicar registra la recepción (movimientos con `purchase_doc_id`), pone los costos elegidos y no se repite (índice único por proveedor y número); anular revierte cada ingreso con un ajuste. `supplier_payments` y `register_supplier_payment` (parcial, sin pasar el saldo; en efectivo sale del turno con `cash_moves.supplier_payment_id`), vistas `payables` (saldo, días, vencido / por vencer en 7 días, texto del aviso) y `payables_by_supplier`. Lista: `search_purchase_docs`, `purchase_list_totals` y la vista `purchase_docs_export` (columnas del CSV para el contador). Bucket privado `purchase-docs` (2 MB, PNG/JPEG/WebP, `<id del comprobante>/<archivo>`; la foto de un aplicado no se borra). Escribe «Registrar compras»; leen también finanzas |
| `migrations/0022_claim_business_owner.sql` | Bloque 173 (login con Supabase): `claim_business_owner()`, que la app llama al entrar con correo y contraseña. Crea el perfil si el usuario de Auth no lo tiene (creado antes de las migraciones) y, si el negocio no tiene dueño y quien entra es el único perfil (negocio vacío), lo deja como owner activo con todos los permisos y lo anota en la bitácora «equipo»; si no, devuelve el perfil sin cambios (un usuario nuevo en un negocio con dueño sigue vendedor desactivado). Solo authenticated. Pruebas en `tests/21_claim_business_owner.sql` |
| `migrations/0023_catalog_cloud.sql` | Bloque 174 (`SupabaseRepository` I: negocio y catálogo): vista `catalog_products` (cada producto con sus códigos extra, precios por mayor y partes del combo, en una lectura); `team_names()` (id y nombre del personal activo, para mostrar quién cambió un precio); `save_products(lista)` (alta o edición de uno o varios productos con todas sus partes y el stock inicial como ingreso, todo o nada; corre con los permisos de quien llama); `save_settings(config, motivo, desde)` (negocio, apariencia con su versión y teclas rápidas en una transacción); `delete_test_product(id)` (solo productos «zz-prueba-» sin ventas ni movimientos, para la prueba contra el proyecto real). Da `execute` de `pos_valid_ruc` a authenticated. Pruebas en `tests/22_catalog_cloud.sql` |
| `migrations/0025_cash_cloud.sql` | Bloque 175 (`SupabaseRepository` II: caja). La caja en la nube usa lo que ya existía (`register_sale`, `void_sale`, `return_items`, `open_shift`, `close_shift`, `register_cash_move`, `register_credit_payment`, `set_credit_limit` y las vistas `credit_accounts` / `credit_statement`). Solo agrega `purge_test_product(id)` (permiso «Ver y editar productos»): borra un producto «zz-prueba-» con sus ventas, devoluciones, pagos y movimientos, solo si las ventas no mezclan productos de verdad; para la prueba contra el proyecto real. Pruebas en `tests/24_cash_cloud.sql` |
| `migrations/0026_inventory_team_cloud.sql` | Bloque 176 (`SupabaseRepository` III: inventario, compras y equipo; con ella `repo` pasa a la nube). El inventario y las compras usan lo que ya existía (0004–0011, 0021); agrega: `apply_import` (importar que crea y actualiza, todo o nada, con los permisos de quien llama, y `pos_import_log`); **autorizar con el PIN de otro**: `authorize_action` (redefinida) deja en `action_grants` un permiso de un solo uso (quien lo pidió, ese permiso, 10 minutos) que `pos_authorize` (redefinida, ya no `stable`) y `quick_register_product` gastan; `check_my_pin` (el PIN del ingreso, bcrypt en la base, 5 errados → 1 minuto); `team_members()` (el equipo sin el hash del PIN; correos e invitaciones solo para quien gestiona el equipo); **invitaciones** `team_invites`, `save_team_invite`, `cancel_team_invite` y `claim_business_owner` (redefinida): la persona crea su cuenta con el correo invitado y queda con ese nombre, rol y permisos pero desactivada hasta que el equipo la active; y `purge_test_purchase_doc` (limpieza de la prueba). Las tablas nuevas tienen RLS sin políticas (solo funciones). Pruebas en `tests/25_inventory_team_cloud.sql` |
| `migrations/0027_import_history.sql` | Bloque 177 (Subir mis datos a la nube): `import_history(tipo, filas)`, solo el dueño (rol owner activo). Copia la historia del equipo TAL COMO FUE (ids, fechas, precios, costos, descuentos, número de ticket; si el número ya existe la venta recibe uno nuevo y guarda el original en `merged_from_number`) sin pasar por `register_sale` & co.: no recalcula con los precios de hoy ni mueve el stock (cada producto sube con su stock y el kardex llega como historia). Idempotente por id (lo que ya existe se salta); proveedor por nombre, producto por código y cliente por documento se reapuntan (`mapped`); una fila mala vuelve en `errors` sin dejar nada a medias. Tipos: suppliers, customers, products, combos, price_changes, promotions, shifts, cash_moves, sales, purchase_docs, movements, supplier_payments, credit_payments, purchase_doc_photos. Redefine `payments_credit_guard` y `sale_returns_credit_guard` con una salida cuando corre la importación (los topes de fiado de entonces ya pasaron). Funciones internas: `pos_import_one`, `pos_import_user`, `pos_import_ts`. Pruebas en `tests/26_import_history.sql` |
| `migrations/0024_ai_usage.sql` | Bloque 184 (IA que completa la ficha): tabla `ai_usage` (consultas de IA por mes de Lima, solo la lee quien tiene «Configuración del negocio»), `ai_consume_query(tope)` (suma una consulta de forma atómica si no se pasó el tope y devuelve `{allowed, used, limit, month}`; pide personal activo con «Ver y editar productos») y `ai_release_query()` (devuelve una si Anthropic falló). La llama la función `ai-proxy` con la sesión del usuario. Pruebas en `tests/23_ai_usage.sql` |
| `seed.sql` | Los mismos productos de ejemplo de la app (se genera desde `src/data/seed.ts`) |
| `tests/` | Simulador mínimo de Supabase (con sus privilegios por defecto y pgcrypto en `extensions`) y pruebas de las funciones, de RLS y de los privilegios (`20_supabase_privileges.sql`) |
| `../scripts/db-apply.sh`, `../scripts/db-check.sql` | Aplicar las migraciones al proyecto real y revisar qué falta (ver abajo) |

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
- **Cuentas (0021):** los comprobantes de compra se escriben solo con sus funciones y piden «Registrar compras»; un
  comprobante se aplica una sola vez y solo si pasan los chequeos de nivel error; anularlo revierte el stock con ajustes y
  lo saca de las cuentas por pagar. Un pago a proveedor no pasa el saldo y en efectivo sale de la caja del turno abierto.
- **Entrar (0022):** el primer usuario de Auth que entra a un negocio vacío queda como dueño (`claim_business_owner`);
  con dueño, quien se registra solo nace vendedor desactivado hasta que el equipo lo active.
- **Catálogo desde la app (0023):** `SupabaseRepository` lee `catalog_products` y guarda con `save_products` y
  `save_settings`; las reglas son las de siempre (triggers de códigos, precios por mayor, combos y permisos de 0018).
  Los productos no se borran; solo `delete_test_product` borra los de prueba «zz-prueba-».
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

## Aplicar al proyecto real (bloque 172)
Requisitos: PostgreSQL 16 (`psql`; en Windows `C:\Program Files\PostgreSQL\16\bin`) y en `.env.local` (ignorado por
git, el repo es público) `SUPABASE_DB_URL` = la cadena del **Session pooler** (panel de Supabase › Connect) con la
clave real de la base, y `VITE_SUPABASE_URL`.
```bash
bash scripts/db-apply.sh --estado    # qué migraciones están aplicadas y cuáles pendientes (no cambia nada)
bash scripts/db-apply.sh             # aplica las pendientes en orden
bash scripts/db-apply.sh --revisar   # corre scripts/db-check.sql: debe terminar en «SIN FALTANTES»
```
- Cada archivo va en **su propia transacción** junto con su fila en `public.schema_migrations` (nombre, md5, fecha): si
  una falla, se revierte entera, no queda anotada y el script se detiene. Se corrige y se vuelve a correr.
- Una migración ya aplicada **no se edita**: los cambios van en una migración nueva (`--estado` avisa si un archivo
  aplicado cambió).
- El script nunca muestra la cadena ni la clave (las pasa a psql por variables de entorno del proceso) y **nunca carga
  `seed.sql`**: la base real es para los datos de verdad.
- `scripts/db-check.sql` lista tablas (con RLS), vistas, funciones, políticas, triggers y buckets esperados y revisa
  que anon no tenga permisos en public. Al agregar una migración, suma ahí lo que crea: `run_local.sh` lo corre en modo
  estricto y falla si algo de la base de prueba no está en las listas.

### Diferencias con el Postgres de las pruebas
- **Privilegios por defecto:** Supabase da todo a anon y authenticated sobre lo nuevo de public. `0001` se los quita
  (service_role los conserva) para que valgan solo los `grant` de cada migración; el simulador los imita y
  `tests/20_supabase_privileges.sql` lo comprueba. Ojo: por eso una tabla creada a mano en el panel tampoco queda
  visible para la API hasta darle permisos.
- **pgcrypto** vive en el esquema `extensions`; las funciones con PIN lo tienen en su `search_path` (el simulador
  también lo pone ahí).
- El trigger `on_auth_user_created` en `auth.users`, los buckets y las políticas de `storage.objects` usan solo lo que
  Supabase ya trae.

## Después de aplicar (con V45C0)
1. Crear el primer usuario en Auth y, en el editor SQL: `update profiles set role = 'owner' where id = '<id>';`
2. Con ese dueño, `select set_user_pin(auth.uid(), '<pin>');` (y, mientras la caja use el PIN de antes, `select set_admin_pin('<pin>');`).
3. Los demás usuarios (bloque 176): en la app, Equipo › Usuarios › «+ Invitar usuario» (correo, nombre, rol y permisos).
   La persona abre la app y usa «Crear mi cuenta» con ese correo (o el dueño la invita desde el panel de Supabase ›
   Authentication › Invite user); entra desactivada hasta que el dueño la active en Equipo («Ver / reactivar»). No hace
   falta la clave secreta. Para esto, «Allow new users to sign up» debe quedar encendido en Authentication › Providers ›
   Email (quien se registra sin invitación nace vendedor desactivado y no ve nada).

## Prueba de la app contra el proyecto real (bloques 174 a 177)
`scripts/supabase-smoke.ts` usa `SupabaseRepository` contra el proyecto real: entra con una cuenta que ya exista en
Supabase Auth (la del dueño), crea un producto `zz-prueba-…` con un código extra y un precio por mayor, lo lee, le cambia
el precio y lo borra con `delete_test_product` (con sus notas de la bitácora). Desde el bloque 175 hace además una segunda
prueba de caja: un producto `zz-prueba-caja-…` con stock, una venta en efectivo (el stock baja), una devolución, la
anulación (el stock vuelve) y `purge_test_product` (0025), que borra el producto con todo lo que dejó. No abre turnos ni
toca el fiado (un turno o un cliente no se pueden borrar). Desde el bloque 176, una tercera: un producto
`zz-prueba-inv-…` recibe mercadería con vencimiento, tiene una merma y un ajuste (kardex), entra en un comprobante de
proveedor «zz-prueba-…» con foto que se aplica y se anula, y se lee el equipo y la bitácora; al final
`purge_test_purchase_doc` (0026), la foto y `purge_test_product` borran todo. Desde el bloque 177, una cuarta: sube un mini negocio `zz-prueba-sub-…` (proveedor, producto con stock, historial de precio, una venta de entonces a otro precio y su kardex) con la misma lógica de la pantalla Respaldo (`import_history`, 0027), comprueba que el stock no se mueve y que repetir no duplica, y limpia con `purge_test_product`. No corre con `npm test` (sin red).
1. Aplicar las pendientes (0025, 0026 y 0027 si faltan): `bash scripts/db-apply.sh` y `bash scripts/db-apply.sh --revisar` («SIN FALTANTES»).
2. En `.env.local` (nunca en el repo), con la cuenta del dueño (necesita «Ver y editar productos», «Cambiar precios» y
   ser dueño o administrador para la recepción y la merma):
   `FACTURO_SMOKE_EMAIL=...` y `FACTURO_SMOKE_PASSWORD=...`
3. `npm run smoke:supabase` (en PowerShell). Usa solo `VITE_SUPABASE_URL` y la clave publishable; nunca `SUPABASE_DB_URL`
   ni la clave secreta. No crea usuarios: uno nuevo con la clave publishable nacería vendedor desactivado (o dueño, en un
   negocio vacío) y borrarlo pide la clave secreta. Si falla a la mitad, avisa cuál producto `zz-prueba-` quedó.

## Función de IA `ai-proxy` (bloque 184)
`supabase/functions/ai-proxy/` (Deno, sin paquetes): recibe el dictado, el código y los nombres de categorías y proveedores, llama a la API de Anthropic con `fetch` y devuelve la ficha. Secretos y variables de la función: `ANTHROPIC_API_KEY` (secreto, nunca en el repo ni en el navegador), `AI_MODEL` (opcional, por defecto `claude-haiku-4-5`), `AI_ALLOWED_MODELS` (opcional, lista separada por comas de los modelos que la app puede pedir), `AI_MONTHLY_LIMIT` (opcional, consultas por mes, por defecto 300). `SUPABASE_URL` y `SUPABASE_ANON_KEY` las pone Supabase. Exige la sesión del usuario (la base la valida al contar la consulta). La lógica está en `logic.ts` y se prueba con vitest (`src/data/aiProxyLogic.test.ts`). Desplegarla es el bloque 185 (necesita al dueño); la migración 0024 se aplica antes con `bash scripts/db-apply.sh`.
