-- Pruebas de 0012 (teclas rápidas, margen bajo y ventas por cajero). Corre después de 09.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, category) values
  ('9100000000001', 'Décima Pérdida', 900, 1000, 'Décima'),
  ('9100000000002', 'Décima Justa', 1000, 1000, 'Décima'),
  ('9100000000003', 'Décima Baja', 1000, 851, 'Décima'),
  ('9100000000004', 'Décima Buena', 1000, 500, 'Décima'),
  ('9100000000005', 'Décima Sin Costo', 1000, null, 'Décima'),
  ('9100000000006', 'Décima Combo', 1200, null, 'Décima');
select add_stock_movement(id, 'purchase', 20) from products where barcode between '9100000000001' and '9100000000005';
create temp table d1 as select id from products where barcode = '9100000000001';
create temp table d2 as select id from products where barcode = '9100000000002';
create temp table d3 as select id from products where barcode = '9100000000003';
create temp table d4 as select id from products where barcode = '9100000000004';
create temp table d5 as select id from products where barcode = '9100000000005';
create temp table d6 as select id from products where barcode = '9100000000006';
-- Combo: Décima Buena (500) + Décima Baja (851) = 1351 de costo contra 1200 de precio → a pérdida.
select set_combo((select id from d6), jsonb_build_array(
  jsonb_build_object('product_id', (select id from d4), 'quantity', 1),
  jsonb_build_object('product_id', (select id from d3), 'quantity', 1)));
reset role;

-- ── Teclas rápidas ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select set_quick_keys('[]')$$, 'Solo un administrador');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select set_quick_keys('{}')$$, 'una lista');
select t.fails(format($$select set_quick_keys(%L)$$, (select jsonb_agg(jsonb_build_object('product_id', (select id from d4))) from generate_series(1, 25))), 'Máximo 24');
select t.fails(format($$select set_quick_keys(%L)$$, jsonb_build_array(jsonb_build_object('product_id', gen_random_uuid()))), 'Producto no encontrado en la tecla 1');
select t.fails(format($$select set_quick_keys(%L)$$, jsonb_build_array(jsonb_build_object('product_id', (select id from d4)), jsonb_build_object('product_id', (select id from d4)))), '"Décima Buena" ya tiene una tecla');
select t.fails(format($$select set_quick_keys(%L)$$, jsonb_build_array(jsonb_build_object('product_id', (select id from d4), 'label', 'Un texto demasiado largo'))), 'muy largo');
select t.eq((select count(*) from set_quick_keys(jsonb_build_array(
  jsonb_build_object('product_id', (select id from d4), 'label', ' Pan '),
  jsonb_build_object('product_id', (select id from d5), 'label', ''),
  jsonb_build_object('product_id', (select id from d1))))), 3::bigint, 'guarda tres teclas');
select t.eq((select detail from activity_log where kind = 'configuracion' order by at desc limit 1), 'Cambió: teclas rápidas', 'bitácora de las teclas');
update products set active = false where id = (select id from d5);
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq((select string_agg(position || ':' || label, ',' order by position) from quick_key_buttons), '1:Pan,2:Décima Pérdida', 'el cajero ve los botones activos, en orden y con el texto corto');
select t.fails($$insert into quick_keys (position, product_id) values (5, gen_random_uuid())$$, 'permission denied');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update products set active = true where id = (select id from d5);
select t.eq((select count(*) from set_quick_keys('[]')), 0::bigint, 'se pueden borrar todas');

-- ── Margen bajo ──
select t.eq(pos_unit_cost((select id from d6)), 1351, 'costo del combo con sus partes');
select t.eq((select string_agg(name || '=' || alert, ',' order by name) from low_margin_products where name like 'Décima%'),
  'Décima Combo=perdida,Décima Justa=sin-ganancia,Décima Pérdida=perdida', 'sin mínimo: solo a pérdida y sin ganancia');
select t.fails($$update settings set min_margin_pct = 100$$, 'min_margin_pct_check');
select t.fails($$update settings set min_margin_pct = 0$$, 'min_margin_pct_check');
update settings set min_margin_pct = 15;
select t.eq((select detail from activity_log where kind = 'configuracion' order by at desc limit 1), 'Cambió: margen mínimo', 'bitácora del margen mínimo');
select t.eq((select margin_pct from low_margin_products where name = 'Décima Baja'), 14.9, 'margen con un decimal');
select t.eq((select alert from low_margin_products where name = 'Décima Baja'), 'bajo', 'bajo el 15 %');
update products set cost_cents = 850 where id = (select id from d3);
select t.eq((select count(*) from low_margin_products where name = 'Décima Baja'), 0::bigint, 'justo 15 % no avisa');
select t.eq((select count(*) from low_margin_products where name in ('Décima Buena', 'Décima Sin Costo')), 0::bigint, 'buen margen y sin costo no avisan');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq((select count(*) from low_margin_products), 0::bigint, 'el cajero no ve los márgenes');
reset role;

-- ── Ventas por cajero ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select * from report_by_cashier(pos_lima_today(), pos_lima_today())$$, 'Solo un administrador');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select * from report_by_cashier(pos_lima_today(), pos_lima_today() - 1)$$, 'Revisa las fechas');
create temp table rb0 as select * from report_by_cashier(pos_lima_today(), pos_lima_today());
reset role;

-- El cajero vende 2 × Décima Buena (2000) y 1 × Décima Justa (1000); el admin devuelve una Buena y anula otra venta del cajero.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table dsale as select * from register_sale(jsonb_build_array(
  jsonb_build_object('product_id', (select id from d4), 'quantity', 2),
  jsonb_build_object('product_id', (select id from d2), 'quantity', 1)), '[{"method":"yape","amount_cents":3000}]');
create temp table dvoid as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from d4), 'quantity', 1)), '[{"method":"efectivo","amount_cents":1000}]');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select return_items((select id from dsale), jsonb_build_array(jsonb_build_object('product_id', (select id from d4), 'quantity', 1)), 'no lo quiso', 'yape', '4321');
select void_sale((select id from dvoid), 'cobro repetido', '4321');
create temp table rb1 as select * from report_by_cashier(pos_lima_today(), pos_lima_today());
reset role;

select t.eq((select r1.sales_count - coalesce(r0.sales_count, 0) from rb1 r1 left join rb0 r0 using (cashier_id) where r1.cashier_id = '00000000-0000-0000-0000-00000000000c'), 1::bigint, 'una venta vigente más para el cajero');
select t.eq((select r1.net_cents - coalesce(r0.net_cents, 0) from rb1 r1 left join rb0 r0 using (cashier_id) where r1.cashier_id = '00000000-0000-0000-0000-00000000000c'), 2000::bigint, 'neto: 3000 cobrado menos 1000 devuelto');
select t.eq((select r1.voided_count - coalesce(r0.voided_count, 0) from rb1 r1 left join rb0 r0 using (cashier_id) where r1.cashier_id = '00000000-0000-0000-0000-00000000000c'), 1::bigint, 'la anulada cuenta para quien cobró');
select t.eq((select r1.voided_cents - coalesce(r0.voided_cents, 0) from rb1 r1 left join rb0 r0 using (cashier_id) where r1.cashier_id = '00000000-0000-0000-0000-00000000000c'), 1000::bigint, 'monto anulado');
select t.eq((select r1.returns_count - coalesce(r0.returns_count, 0) from rb1 r1 left join rb0 r0 using (cashier_id) where r1.cashier_id = '00000000-0000-0000-0000-00000000000a'), 1::bigint, 'la devolución cuenta para quien la registró');
select t.eq((select r1.refunds_cents - coalesce(r0.refunds_cents, 0) from rb1 r1 left join rb0 r0 using (cashier_id) where r1.cashier_id = '00000000-0000-0000-0000-00000000000a'), 1000::bigint, 'monto devuelto');
select t.eq((select cashier_name from rb1 where cashier_id = '00000000-0000-0000-0000-00000000000c'), 'Caja 1', 'nombre del cajero');
select t.eq((select average_ticket_cents from rb1 where cashier_id = '00000000-0000-0000-0000-00000000000c'),
  (select round(net_cents::numeric / sales_count)::bigint from rb1 where cashier_id = '00000000-0000-0000-0000-00000000000c'), 'ticket promedio');
-- El total por cajero cuadra con las ventas del día: cobrado de las vigentes menos lo devuelto de esas ventas.
select t.eq((select sum(net_cents) from rb1)::bigint, (
  select coalesce(sum(s.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = s.id), 0)), 0)::bigint
  from sales s where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date = pos_lima_today()), 'la suma de los cajeros es el neto del día');
select t.eq((select sum(discount_cents) from rb1)::bigint, (
  select coalesce(sum(s.discount_cents + coalesce((select sum(i.discount_cents) from sale_items i where i.sale_id = s.id), 0)), 0)::bigint
  from sales s where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date = pos_lima_today()), 'descuentos del día');
update settings set min_margin_pct = null;

