-- Pruebas de 0015 (mapa de calor, clientes que dejaron de venir, historial de la meta y motivos). Corre después de 12.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, min_stock) values
  ('9400000000001', 'Trece A', 1000, 500, 0),
  ('9400000000002', 'Trece B', 500, 200, 0);
create temp table ya as select id from products where barcode = '9400000000001';
create temp table yb as select id from products where barcode = '9400000000002';
select add_stock_movement((select id from ya), 'purchase', 20);
select add_stock_movement((select id from yb), 'purchase', 20);
reset role;

-- ── Ventas del cajero ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table yt1 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from ya), 'quantity', 1)),
  '[{"method":"yape","amount_cents":1000}]', '{"doc_type":"DNI","doc_number":"55667788","name":"Trece Cliente"}');
create temp table yt2 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from ya), 'quantity', 2)),
  '[{"method":"yape","amount_cents":2000}]', '{"doc_type":"DNI","doc_number":"55667788"}');
create temp table yt3 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from yb), 'quantity', 1)),
  '[{"method":"yape","amount_cents":500}]', '{"doc_type":"DNI","doc_number":"99887766"}');
create temp table yt4 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from yb), 'quantity', 2)),
  '[{"method":"yape","amount_cents":1000}]', '{"doc_type":"DNI","doc_number":"55667788"}');
create temp table yt5 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from ya), 'quantity', 1)),
  '[{"method":"yape","amount_cents":1000}]');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select return_items((select id from yt2), jsonb_build_array(jsonb_build_object('product_id', (select id from ya), 'quantity', 1)), 'No le gustó', 'yape', '4321');
select return_items((select id from yt3), jsonb_build_array(jsonb_build_object('product_id', (select id from yb), 'quantity', 1)), 'no le gusto', 'yape', '4321');
select void_sale((select id from yt4), 'Cobro repetido', '4321');
select void_sale((select id from yt5), '  cobro  REPETIDO ', '4321');
create temp table ygoal as select daily_goal_cents as g from settings;
update settings set daily_goal_cents = 1500;
reset role;
-- Fechas fijas del pasado (como superusuario: solo para la prueba). 2021-07-05 es lunes; Lima es UTC-5.
update sales set created_at = '2021-07-05 14:30+00' where id = (select id from yt1);            -- lunes 09:30
update sales set created_at = '2021-07-05 15:10+00' where id = (select id from yt2);            -- lunes 10:10
update sales set created_at = '2021-07-06 23:00+00' where id = (select id from yt3);            -- martes 18:00
update sales set created_at = '2021-07-05 18:00+00', voided_at = '2021-07-06 01:00+00' where id = (select id from yt4); -- anulada lunes 20:00
update sales set created_at = '2021-07-06 14:00+00', voided_at = '2021-07-06 15:00+00' where id = (select id from yt5); -- anulada martes
update sale_returns set created_at = '2021-07-05 16:00+00' where sale_id = (select id from yt2);  -- lunes
update sale_returns set created_at = '2021-07-06 23:30+00' where sale_id = (select id from yt3);  -- martes

-- ── El cajero no ve estos reportes ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select * from report_heatmap('2021-07-05', '2021-07-06')$$, 'Solo un administrador');
select t.fails($$select * from report_lapsed_customers()$$, 'Solo un administrador');
select t.fails($$select * from report_goal_history('2021-07-05', '2021-07-06')$$, 'Solo un administrador');
select t.fails($$select * from report_reasons('2021-07-05', '2021-07-06')$$, 'Solo un administrador');
select t.fails($$select * from report_returned_products('2021-07-05', '2021-07-06')$$, 'Solo un administrador');
reset role;

-- ── Admin ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.eq((select string_agg(weekday || '-' || hour || ':' || sales_count || ':' || net_cents, ',' order by weekday, hour) from report_heatmap('2021-07-05', '2021-07-06')),
            '1-9:1:1000,1-10:1:1000,2-18:1:0', 'mapa de calor: hora de Lima, sin anuladas, menos lo devuelto');
select t.fails($$select * from report_heatmap('2021-07-06', '2021-07-05')$$, 'Revisa las fechas');

select t.eq((select sales_count || ';' || spent_cents || ';' || (days_away > 365) from report_lapsed_customers(365) where doc_number = '55667788'),
            '2;2000;true', 'cliente con 2 compras vigentes que no vuelve');
select t.eq((select count(*) from report_lapsed_customers() where doc_number = '99887766'), 0::bigint, 'con una sola compra no cuenta');
select t.fails($$select * from report_lapsed_customers(3)$$, 'entre 7 y 365');

select t.eq((select string_agg(day || ':' || net_cents || ':' || pct || ':' || reached, ',' order by day desc) from report_goal_history('2021-07-04', '2021-07-07')),
            '2021-07-07:0:0:false,2021-07-06:0:0:false,2021-07-05:2000:133:true,2021-07-04:0:0:false', 'historial de la meta día por día');
select t.eq((select distinct best_streak || ';' || current_streak from report_goal_history('2021-07-04', '2021-07-07')), '1;0', 'rachas: la actual se cortó');
select t.eq((select distinct best_streak || ';' || current_streak from report_goal_history('2021-07-05', '2021-07-05')), '1;1', 'rachas: la actual sigue');
select t.fails($$select * from report_goal_history('2020-01-01', '2021-07-05')$$, 'hasta 366 días');

select t.eq((select string_agg(kind || ':' || reason || ':' || times || ':' || amount_cents, ',' order by times desc, amount_cents desc) from report_reasons('2021-07-05', '2021-07-06')),
            'anulacion:cobro REPETIDO:2:2000,devolucion:no le gusto:2:1500', 'motivos agrupados sin mayúsculas, tildes ni espacios');
select t.eq(pos_reason_key('  No  le GUSTÓ '), 'no le gusto', 'clave del motivo');
select t.eq((select string_agg(name || ':' || trim_scale(quantity) || ':' || times || ':' || amount_cents, ',' order by times desc, amount_cents desc) from report_returned_products('2021-07-05', '2021-07-06')),
            'Trece A:1:1:1000,Trece B:1:1:500', 'productos más devueltos');

update settings set daily_goal_cents = (select g from ygoal);
select t.eq((select daily_goal_cents is not distinct from (select g from ygoal) from settings), true, 'la meta vuelve a la de antes');
reset role;
