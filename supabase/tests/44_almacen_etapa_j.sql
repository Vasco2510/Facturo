-- Pruebas de 0044 (bloque 167: SQL de la Etapa J, el Almacén). Corre después de 43.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos ──
select t.eq((select count(*) from permission_catalog()), 19::bigint, 'catálogo de 19 permisos');
select t.eq((select string_agg(id, ',' order by ord) from permission_catalog() where module = 'almacen'), 'ver_almacen,armar_pedidos', 'casillas del Almacén al final');
select t.eq(pos_default_permissions('admin') ?& array['ver_almacen', 'armar_pedidos'], true, 'el admin nace con las dos');
select t.eq(pos_default_permissions('vendedor') ? 'ver_almacen', false, 'el vendedor no');
select t.eq(pos_with_almacen_permissions('["vender", "registrar_compras"]'), '["vender", "registrar_compras", "ver_almacen", "armar_pedidos"]'::jsonb, 'compras → las dos');
select t.eq(pos_with_almacen_permissions('["ajustar_stock"]'), '["ajustar_stock", "ver_almacen"]'::jsonb, 'stock → ver el almacén');
select t.eq(pos_with_almacen_permissions('["vender", "consultar_precios"]'), '["vender", "consultar_precios"]'::jsonb, 'caja sola → nada');
-- (Los perfiles de estas pruebas nacen después de las migraciones: el «update» de la 0044 se prueba con la función.)
select t.eq((select count(*) from profiles where role::text = 'owner' and jsonb_array_length(permissions) <> 19), 0::bigint, 'los dueños con todas');
select t.eq(has_function_privilege('anon', 'public.almacen_lots()', 'execute'), false, 'anon no ve lotes');
select t.eq(has_function_privilege('authenticated', 'public.pos_product_lots(uuid)', 'execute'), false, 'lo interno no se llama desde la app');

create temp table own44 as select id from profiles where role::text = 'owner' and active order by created_at limit 1;
select set_config('request.jwt.claim.sub', (select id::text from own44), false);

-- ── Vencimiento en la línea del comprobante ──
insert into products (barcode, name, price_cents, cost_cents) values ('2000000044001', 'Yogurt Etapa J', 300, 200), ('2000000044002', 'Galleta Etapa J', 150, 100);
create temp table y44 as select id from products where barcode = '2000000044001';
create temp table g44 as select id from products where barcode = '2000000044002';
grant select on y44, g44, own44 to authenticated;
set role authenticated;
create temp table d44 as select (save_purchase_draft(jsonb_build_object(
  'type', 'guia', 'supplier_ruc', '20100070970', 'supplier_name', 'Lácteos Etapa J', 'number', 'T001-44', 'issued_on', pos_lima_today()::text,
  'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from y44), 'quantity', 5, 'unit_cost_cents', 0, 'expires_on', (pos_lima_today() + 10)::text),
                             jsonb_build_object('product_id', (select id from g44), 'quantity', 2, 'unit_cost_cents', 0))))).id;
select t.eq((select expires_on from purchase_doc_lines where doc_id = (select id from d44) and position = 1), pos_lima_today() + 10, 'guarda el vencimiento de la línea');
select t.eq((select expires_on from purchase_doc_lines where doc_id = (select id from d44) and position = 2), null::date, 'sin fecha queda vacío');
select t.fails(format($$select save_purchase_draft(%L)$$, jsonb_build_object('type', 'guia', 'lines',
  jsonb_build_array(jsonb_build_object('product_id', (select id from y44), 'quantity', 1, 'unit_cost_cents', 0, 'expires_on', '2026-02-30')))), 'Fecha de vencimiento inválida');
select apply_purchase_doc((select id from d44));
select t.eq((select expires_on from stock_movements where purchase_doc_id = (select id from d44) and product_id = (select id from y44)), pos_lima_today() + 10, 'la recepción lleva el vencimiento');
reset role;

-- ── Lotes FEFO: el mismo recorrido que src/data/stockLotsJourney.test.ts ──
-- Ya hay 5 que vencen en 10 días; entran 5 que vencen en 2 días; se venden 3 (salen del que vence primero).
set role authenticated;
select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from y44), 'quantity', 5, 'expires_on', (pos_lima_today() + 2)::text)), 'Lácteos Etapa J', 'F001-44');
create temp table s44 as select id from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from y44), 'quantity', 3)),
                                                     '[{"method": "efectivo", "amount_cents": 900, "received_cents": 900}]');
select t.eq((select string_agg(coalesce((expires_on - pos_lima_today())::text, '-') || ':' || remaining_qty::numeric(12,0), ' ' order by expires_on)
             from stock_lots where product_id = (select id from y44)), '2:2 10:5', 'la venta sale del lote que vence primero');
select t.eq((select source from stock_lots where product_id = (select id from y44) and expires_on = pos_lima_today() + 10), 'recepcion', 'origen del lote');
select t.eq((select document from stock_lots where product_id = (select id from y44) and expires_on = pos_lima_today() + 10), 'Guía de remisión T001-44', 'documento del comprobante');
select t.eq((select value_cents from stock_lots where product_id = (select id from y44) and expires_on = pos_lima_today() + 10), 1000, 'valor a costo');
-- Al anular la venta, las 3 vuelven a su lote.
select void_sale((select id from s44), 'error de cobro');
select t.eq((select string_agg((expires_on - pos_lima_today())::text || ':' || remaining_qty::numeric(12,0), ' ' order by expires_on)
             from stock_lots where product_id = (select id from y44)), '2:5 10:5', 'la anulación vuelve al lote de donde salió');
-- Una merma «vencido» sale primero de los lotes con fecha (el más próximo).
select register_waste((select id from y44), 5, 'vencido');
select t.eq((select string_agg((expires_on - pos_lima_today())::text || ':' || remaining_qty::numeric(12,0), ' ' order by expires_on)
             from stock_lots where product_id = (select id from y44)), '10:5', 'retirar lo vencido deja ese lote en cero');
-- Lo que había antes de cualquier movimiento es el lote «anterior».
select t.eq((select string_agg(source || ':' || remaining_qty::numeric(12,0), ' ') from stock_lots where product_id = (select id from g44)), 'recepcion:2', 'la galleta: su recepción');

-- ── Vencimientos por tramo ──
select t.eq((select bucket from lot_expiry where product_id = (select id from y44)), 'd15', 'vence en 10 días → tramo de 15');
select t.eq(pos_expiry_bucket(-1) || pos_expiry_bucket(7) || pos_expiry_bucket(8) || pos_expiry_bucket(30), 'vencidod7d15d30', 'tramos como bucketOf');
select t.eq(pos_expiry_bucket(31), null::text, 'más de 30 días no entra');

-- ── Proyección simple y sobrestock ──
select t.eq((select count(*) > 0 from sales_projection), true, 'proyección por producto');
select t.eq((select per_day from sales_projection where product_id = (select id from y44)), 0::numeric, 'hoy no cuenta: sin venta de días cerrados');
select t.eq((select cover_days from overstock where product_id = (select id from y44)), null::integer, 'sin venta → sobrestock');
select t.eq((select value_cents from overstock where product_id = (select id from y44)), 1000, 'valor parado a costo');
reset role;

-- Una venta de hace 14 días (dos semanas completas): 14 unidades en la semana más vieja → (14×1)/3/7 = 0.667 por día.
set role authenticated;
select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from g44), 'quantity', 14)), 'Galletas SAC', 'F001-45');
reset role;
create temp table old44 as select gen_random_uuid() as id;
insert into sales (id, cashier_id, subtotal_cents, tax_cents, total_cents, created_at)
values ((select id from old44), (select id from own44), 2100, 0, 2100, (pos_lima_today() - 14)::timestamp at time zone 'America/Lima' + interval '12 hours');
insert into sale_items (sale_id, product_id, barcode, name, quantity, unit_price_cents, line_total_cents)
values ((select id from old44), (select id from g44), '2000000044002', 'Galleta Etapa J', 14, 150, 2100);
set role authenticated;
select t.eq((select weeks from almacen_projection(2) where product_id = (select id from g44)), 2, 'dos semanas completas');
select t.eq((select per_day from almacen_projection(2) where product_id = (select id from g44)), 0.667, 'ponderada: 14 × 1 ÷ 3 ÷ 7');
select t.eq((select confidence from almacen_projection(2) where product_id = (select id from g44)), 'media', 'confianza media');
select t.eq((select days_to_stockout from almacen_projection(2) where product_id = (select id from g44)), 24, '16 ÷ 0.667 hacia arriba');
select t.eq((select cover_days from overstock where product_id = (select id from g44)), null::integer, 'cubre 24 días: no es sobrestock');
select t.eq((select count(*) from overstock where product_id = (select id from g44)), 0::bigint, 'fuera de la lista');
reset role;

-- ── Sin permiso ──
create temp table v44 as select id from profiles where role::text <> 'owner' and active and not permissions ?| array['ver_almacen', 'ajustar_stock', 'registrar_compras'] limit 1;
select set_config('request.jwt.claim.sub', coalesce((select id::text from v44), '00000000-0000-0000-0000-0000000000ff'), false);
set role authenticated;
select t.fails($$select * from stock_lots$$, 'No tienes permiso para ver el almacén');
select t.fails($$select * from overstock$$, 'No tienes permiso para ver el almacén');
reset role;
