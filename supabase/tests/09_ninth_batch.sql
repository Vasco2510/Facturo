-- Pruebas de 0011 (conteo por categoría, precio programado y meta del día). Corre después de 08.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, category) values
  ('9000000000001', 'Novena Uno', 450, 300, 'Novena'),
  ('9000000000002', 'Novena Dos', 1000, 600, 'novena '),
  ('9000000000003', 'Novena Tres', 200, null, 'Novena'),
  ('9000000000004', 'Novena Kilo', 2000, 1500, 'Novena');
update products set unit = 'kg' where barcode = '9000000000004';
select add_stock_movement(id, 'purchase', 10) from products where barcode like '900000000000%';
create temp table n1 as select id from products where barcode = '9000000000001';
create temp table n2 as select id from products where barcode = '9000000000002';
create temp table n3 as select id from products where barcode = '9000000000003';
create temp table n4 as select id from products where barcode = '9000000000004';
reset role;

-- ── Conteo por categoría ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select apply_category_count('Novena', '[]', 'Conteo')$$, 'No tienes permiso para ajustar el stock por conteo');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select apply_category_count('', '[]', 'Conteo')$$, 'Elige la categoría');
select t.fails($$select apply_category_count('Novena', '[]', 'ab')$$, 'Escribe el motivo');
select t.fails($$select apply_category_count('Novena', '[]', 'Conteo')$$, 'al menos un producto');
select t.fails(format($$select apply_category_count('Novena', %L, 'Conteo')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from n1), 'counted', 1.5))), 'Cantidad inválida de Novena Uno');
select t.fails(format($$select apply_category_count('Novena', %L, 'Conteo')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from n1), 'counted', 10))), 'coincide con el sistema');
select t.fails(format($$select apply_category_count('Novena', %L, 'Conteo')$$, jsonb_build_array(
  jsonb_build_object('product_id', (select id from n1), 'counted', 9, 'system_seen', 10),
  jsonb_build_object('product_id', (select id from n2), 'counted', 9, 'system_seen', 11))), 'cambió mientras contabas');
select t.eq((select stock from products where id = (select id from n1)), 10.000::numeric(12, 3), 'un error no ajusta nada');
create temp table cc as select * from apply_category_count('NOVENA', jsonb_build_array(
  jsonb_build_object('product_id', (select id from n1), 'counted', 8, 'system_seen', 10),
  jsonb_build_object('product_id', (select id from n2), 'counted', 10),
  jsonb_build_object('product_id', (select id from n4), 'counted', 9.75),
  jsonb_build_object('product_id', (select id from products where barcode = '2000000000077'), 'counted', 1)), 'Conteo cíclico');
select t.eq((select count(*) from cc), 3::bigint, 'solo cuenta los productos de la categoría');
select t.eq((select stock from products where id = (select id from n1)), 8.000::numeric(12, 3), 'ajusta lo que falta');
select t.eq((select stock from products where id = (select id from n4)), 9.750::numeric(12, 3), 'también en kg');
select t.eq((select stock from products where id = (select id from n3)), 10.000::numeric(12, 3), 'lo no contado no cambia');
select t.eq((select count(*) from stock_movements where product_id = (select id from n2) and note like 'Conteo de%'), 0::bigint, 'sin diferencia no hay movimiento');
select t.eq((select note from stock_movements where product_id = (select id from n1) and note like 'Conteo de%'), 'Conteo de NOVENA: Conteo cíclico', 'nota del ajuste');
select t.eq((select detail from activity_log where detail like 'Conteo de NOVENA%' order by at desc limit 1), 'Conteo de NOVENA: Conteo cíclico · 2 ajustes de 3 contados', 'bitácora del conteo');
reset role;

-- ── Precio programado ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select schedule_price((select id from n1), 500, pos_lima_today() + 1)$$, 'No tienes permiso para programar precios');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 6, 900 from n2;
select t.fails($$select schedule_price((select id from n1), 5, pos_lima_today() + 1)$$, 'al menos S/ 0.10');
select t.fails($$select schedule_price((select id from n1), 500, pos_lima_today())$$, 'desde mañana');
select t.fails($$select schedule_price((select id from n1), 500, pos_lima_today() + 400)$$, 'un año adelante');
select t.fails($$select schedule_price((select id from n1), 450, pos_lima_today() + 1)$$, 'mismo precio');
select t.fails($$select schedule_price((select id from n2), 900, pos_lima_today() + 1)$$, 'por mayor desde 6');
create temp table sp1 as select * from schedule_price((select id from n1), 500, pos_lima_today() + 1);
select t.fails($$select schedule_price((select id from n1), 520, pos_lima_today() + 2)$$, 'Ya hay un precio programado para Novena Uno');
create temp table sp2 as select * from schedule_price((select id from n2), 950, pos_lima_today() + 1);
create temp table sp3 as select * from schedule_price((select id from n3), 250, pos_lima_today() + 3);
select cancel_scheduled_price((select id from sp3));
select t.fails($$select cancel_scheduled_price((select id from sp3))$$, 'ya no está pendiente');
select t.eq(apply_due_prices(), 0, 'nada rige todavía');
reset role;

-- Llega la fecha (simulada) y antes se carga un precio por mayor que choca con el de n2.
update scheduled_prices set starts_on = pos_lima_today() where id in (select id from sp1 union select id from sp2);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update wholesale_tiers set price_cents = 960 where product_id = (select id from n2);
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq(apply_due_prices(), 2, 'aplica los dos que rigen');
select t.eq((select price_cents from products where id = (select id from n1)), 500, 'el precio cambia en su fecha');
select t.eq((select price_cents from products where id = (select id from n2)), 1000, 'el que choca con el por mayor no cambia');
select t.eq((select status from scheduled_prices where id = (select id from sp1)), 'aplicado', 'queda aplicado');
select t.eq((select previous_price_cents from scheduled_prices where id = (select id from sp1)), 450, 'guarda el precio anterior');
select t.eq((select status from scheduled_prices where id = (select id from sp2)), 'omitido', 'queda omitido');
select t.eq((select reason from scheduled_prices where id = (select id from sp2)), 'Su precio por mayor desde 6 (S/ 9.60) dejaría de ser menor: cámbialo primero', 'con el motivo');
select t.eq(apply_due_prices(), 0, 'no se aplica dos veces');
select t.fails($$insert into scheduled_prices (product_id, price_cents, starts_on, user_id) values ((select id from n3), 300, pos_lima_today() + 1, auth.uid())$$, 'permission denied');
reset role;
select t.eq((select user_id from price_changes where product_id = (select id from n1) order by created_at desc limit 1), '00000000-0000-0000-0000-00000000000a'::uuid, 'el historial queda con quien lo programó');

-- ── Meta del día ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.eq((select count(*) from daily_goal_progress), 0::bigint, 'sin meta no hay avance');
select t.fails($$update settings set daily_goal_cents = 0$$, 'daily_goal_cents_check');
update settings set daily_goal_cents = 100000;
select t.eq((select detail from activity_log where kind = 'configuracion' order by at desc limit 1), 'Cambió: meta del día', 'bitácora de la meta');
select t.eq((select goal_cents from daily_goal_progress), 100000, 'la meta');
select t.eq((select done_cents + left_cents >= goal_cents from daily_goal_progress), true, 'lo hecho y lo que falta suman la meta (o más)');
reset role;
select t.eq((select done_cents from daily_goal_progress), (
  select greatest(0, coalesce(sum(total_cents) filter (where status = 'completed'), 0)
    - coalesce((select sum(refund_cents) from sale_returns where (created_at at time zone 'America/Lima')::date = pos_lima_today()), 0))::bigint
  from sales where (created_at at time zone 'America/Lima')::date = pos_lima_today()), 'lo vendido hoy menos lo devuelto hoy');
update settings set daily_goal_cents = null;

