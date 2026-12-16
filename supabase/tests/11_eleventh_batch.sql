-- Pruebas de 0013 (pedido por ventas, sin movimiento, día de la semana y cambios de precio). Corre después de 10.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into suppliers (name) values ('Proveedor Once');
insert into products (barcode, name, price_cents, cost_cents, min_stock) values
  ('9200000000001', 'Once A', 200, 100, 0),
  ('9200000000002', 'Once B', 100, null, 5),
  ('9200000000003', 'Once Kilo', 1000, 600, 0),
  ('9200000000004', 'Once W', 500, 200, 0),
  ('9200000000005', 'Once Combo', 500, null, 0),
  ('9200000000006', 'Once Y', 300, 150, 0),
  ('9200000000007', 'Once Z', 400, 300, 0);
update products set unit = 'kg' where barcode = '9200000000003';
update products set supplier_id = (select id from suppliers where name = 'Proveedor Once') where barcode = '9200000000001';
create temp table oa as select id from products where barcode = '9200000000001';
create temp table ob as select id from products where barcode = '9200000000002';
create temp table ok as select id from products where barcode = '9200000000003';
create temp table ow as select id from products where barcode = '9200000000004';
create temp table oc as select id from products where barcode = '9200000000005';
create temp table oy as select id from products where barcode = '9200000000006';
create temp table oz as select id from products where barcode = '9200000000007';
select add_stock_movement((select id from oa), 'purchase', 73);
select add_stock_movement((select id from ok), 'purchase', 10.2);
select add_stock_movement((select id from ow), 'purchase', 7);
select add_stock_movement((select id from oy), 'purchase', 2);
select add_stock_movement((select id from oz), 'purchase', 5);
-- Once B entra por una recepción de "proveedor once " (sin proveedor habitual): se reconoce por el nombre.
select count(*) from register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from ob), 'quantity', 2)), ' proveedor once ');
select set_combo((select id from oc), jsonb_build_array(jsonb_build_object('product_id', (select id from ow), 'quantity', 1)));
reset role;

-- ── Ventas del cajero ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from oa), 'quantity', 56)), '[{"method":"yape","amount_cents":11200}]');
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from ok), 'quantity', 10)), '[{"method":"yape","amount_cents":10000}]');
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from oc), 'quantity', 2)), '[{"method":"yape","amount_cents":1000}]');
create temp table oold1 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from oa), 'quantity', 10)), '[{"method":"yape","amount_cents":2000}]');
create temp table oold2 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from oy), 'quantity', 1)), '[{"method":"yape","amount_cents":300}]');
create temp table oret as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from oa), 'quantity', 2)), '[{"method":"yape","amount_cents":400}]');
create temp table ovoid as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from oa), 'quantity', 3)), '[{"method":"yape","amount_cents":600}]');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select return_items((select id from oret), jsonb_build_array(jsonb_build_object('product_id', (select id from oa), 'quantity', 2)), 'no lo quiso', 'yape', '4321');
select void_sale((select id from ovoid), 'cobro repetido', '4321');
reset role;
-- Dos ventas pasan a hace 40 días (como superusuario: solo para la prueba).
update sales set created_at = now() - interval '40 days' where id in ((select id from oold1), (select id from oold2));

-- ── Pedido por ventas ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select * from report_suggested_order(0)$$, 'entre 1 y 60');
select t.fails($$select * from report_suggested_order(7, 3)$$, 'de 7 a 365 días');
create temp table osug as select * from report_suggested_order(7, 28) where name like 'Once%';
reset role;
-- A: 56 en 28 días = 2 al día → 14 − 7 en stock = 7 (la venta de hace 40 días, la devuelta y la anulada no cuentan).
select t.eq((select string_agg(name || '=' || trim_scale(quantity) || '@' || trim_scale(daily_avg), ',' order by supplier_name nulls last, daily_avg desc, name) from osug),
  'Once A=7@2,Once B=3@0,Once Kilo=2.299@0.357', 'cantidades: por ventas, por mínimo y por kg con 3 decimales');
select t.eq((select string_agg(name || ':' || coalesce(supplier_name, '-'), ',' order by name) from osug), 'Once A:Proveedor Once,Once B:Proveedor Once,Once Kilo:-',
  'proveedor habitual (A), el de la última recepción por nombre (B) o ninguno');
select t.eq((select count(*) from osug where name in ('Once Combo', 'Once W', 'Once Z', 'Once Y')), 0::bigint, 'combos fuera; con stock suficiente no se pide');
select t.eq((select trim_scale(sold) from osug where name = 'Once A'), 56::numeric, 'vendido en la ventana');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq((select trim_scale(quantity) from report_suggested_order(14, 28) where name = 'Once A'), 21::numeric, 'cubrir 14 días');
reset role;

-- ── Productos sin movimiento ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select * from report_idle_products(30)$$, 'Solo un administrador');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select * from report_idle_products(0)$$, 'entre 1 y 365');
create temp table oidle as select * from report_idle_products(30) where name like 'Once%';
create temp table oidle45 as select * from report_idle_products(45) where name like 'Once%';
reset role;
select t.eq((select string_agg(name, ',' order by ord) from (select name, row_number() over () as ord from oidle) x), 'Once Z,Once Y,Once B',
  'sin movimiento: de mayor a menor valor al costo, sin costo al final (W se vendió en combos, A hoy)');
select t.eq((select value_at_cost_cents from oidle where name = 'Once Z'), 1500::bigint, 'valor al costo');
select t.eq((select days_without_sale from oidle where name = 'Once Y'), 40, 'días sin vender');
select t.eq((select last_sold_at is null and value_at_cost_cents is null from oidle where name = 'Once B'), true, 'nunca vendido y sin costo');
select t.eq((select string_agg(name, ',' order by name) from oidle45), 'Once B,Once Z', 'con 45 días, la venta de hace 40 sí cuenta');

-- ── Ventas por día de la semana ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select * from report_by_weekday(pos_lima_today() - 6, pos_lima_today())$$, 'Solo un administrador');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select * from report_by_weekday(pos_lima_today(), pos_lima_today() - 1)$$, 'Revisa las fechas');
create temp table owd as select * from report_by_weekday(pos_lima_today() - 6, pos_lima_today());
create temp table owd2 as select * from report_by_weekday(pos_lima_today() - 13, pos_lima_today());
reset role;
select t.eq((select string_agg(label, ',' order by weekday) from owd), 'Lunes,Martes,Miércoles,Jueves,Viernes,Sábado,Domingo', 'de lunes a domingo');
select t.eq((select sum(days)::integer from owd), 7, 'una semana tiene un día de cada uno');
select t.eq((select count(*) from owd where best), 1::bigint, 'un solo mejor día');
select t.eq((select label from owd where best), (array['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'])[extract(isodow from pos_lima_today())::integer], 'hoy es el mejor día (todas las ventas de prueba son de hoy)');
select t.eq((select sum(net_cents) from owd)::bigint, (
  select sum(s.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = s.id), 0))::bigint
  from sales s where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date between pos_lima_today() - 6 and pos_lima_today()), 'cuadra con las ventas de la semana');
select t.eq((select per_day_cents * 2 = net_cents or abs(per_day_cents * 2 - net_cents) <= 1 from owd2 where best), true, 'en dos semanas, el promedio por día divide entre 2');

-- ── Cambios de precio ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update products set price_cents = 250 where id = (select id from oa);
update products set price_cents = 240 where id = (select id from oa);
create temp table opc as select * from report_price_changes(pos_lima_today(), pos_lima_today(), (select id from oa));
select t.fails($$select * from report_price_changes(pos_lima_today(), pos_lima_today() - 1)$$, 'Revisa las fechas');
reset role;
select t.eq((select string_agg(old_price_cents || '>' || new_price_cents || ' ' || change_pct || ' ' || user_name, ',' order by created_at desc, id) from opc),
  '250>240 -4.0 Admin,200>250 25.0 Admin', 'cambios del producto, del más nuevo al más viejo');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select * from report_price_changes(pos_lima_today(), pos_lima_today())$$, 'Solo un administrador');
reset role;

