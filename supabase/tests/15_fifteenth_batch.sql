-- Pruebas de 0017 (ventas por fecha, stock negativo y días de inventario por categoría). Corre después de 14.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, min_stock, category, unit) values
  ('9600000000005', 'Quince A', 1000, 600, 0, 'Quince Uno', 'und'),
  ('9600000000012', 'Quince B', 500, null, 0, 'Quince Uno', 'und'),
  ('9600000000029', 'Quince Kilo', 800, 500, 0, 'Quince Dos', 'kg'),
  ('9600000000036', 'Quince Negativo', 200, 100, 0, 'Quince Dos', 'und'),
  ('9600000000043', 'Quince Z', 300, 100, 0, 'Quince Tres', 'und'),
  ('9600000000050', 'Quince Inactivo', 300, 100, 0, 'Quince Tres', 'und'),
  ('9600000000067', 'Quince Combo', 1200, null, 0, 'Quince Uno', 'und');
create temp table qa as select id from products where barcode = '9600000000005';
create temp table qb as select id from products where barcode = '9600000000012';
create temp table qk as select id from products where barcode = '9600000000029';
create temp table qn as select id from products where barcode = '9600000000036';
create temp table qz as select id from products where barcode = '9600000000043';
create temp table qi as select id from products where barcode = '9600000000050';
create temp table qc as select id from products where barcode = '9600000000067';
select add_stock_movement((select id from qa), 'purchase', 20);
select add_stock_movement((select id from qb), 'purchase', 10);
select add_stock_movement((select id from qk), 'purchase', 10);
select add_stock_movement((select id from qn), 'purchase', 1);
select add_stock_movement((select id from qz), 'purchase', 5);
select add_stock_movement((select id from qi), 'purchase', 5);
update products set active = false where id = (select id from qi);
select set_combo((select id from qc), jsonb_build_array(
  jsonb_build_object('product_id', (select id from qa), 'quantity', 1), jsonb_build_object('product_id', (select id from qb), 'quantity', 1)));
reset role;
-- Vender sin stock (la venta deja Quince Negativo bajo cero). Se guarda lo que había para dejarlo igual al final.
create temp table qsettings as select allow_negative_stock from settings;
update settings set allow_negative_stock = true;

-- ── Ventas del cajero (hoy) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table qs1 as select * from register_sale(jsonb_build_array(
  jsonb_build_object('product_id', (select id from qa), 'quantity', 2), jsonb_build_object('product_id', (select id from qb), 'quantity', 1)),
  '[{"method":"yape","amount_cents":2500}]');
create temp table qs2 as select * from register_sale(jsonb_build_array(
  jsonb_build_object('product_id', (select id from qk), 'quantity', 1.5), jsonb_build_object('product_id', (select id from qn), 'quantity', 3)),
  '[{"method":"yape","amount_cents":1800}]');
create temp table qs3 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from qc), 'quantity', 1)),
  '[{"method":"yape","amount_cents":1200}]');
create temp table qs4 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from qa), 'quantity', 1)),
  '[{"method":"yape","amount_cents":1000}]');

select t.fails($$select * from report_sales_by_date('2021-09-06', '2021-09-08')$$, 'Solo un administrador');
select t.fails($$select * from report_inventory_days(30)$$, 'Solo un administrador');
select t.eq((select count(*) from negative_stock), 0::bigint, 'el cajero no ve el stock negativo');
reset role;

-- ── Devolución, anulación y ajuste (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select return_items((select id from qs1), jsonb_build_array(jsonb_build_object('product_id', (select id from qa), 'quantity', 1)), 'no le gustó', 'yape');
select void_sale((select id from qs4), 'error de cobro');

-- Stock negativo: Quince Negativo quedó en -2 con la venta; un ajuste lo baja a -3 y alarga la racha.
select t.eq((select string_agg(name || ':' || trim_scale(missing) || ':' || movements_since, ',') from negative_stock where name like 'Quince%'),
            'Quince Negativo:2:1', 'stock negativo tras la venta');
select t.eq((select since from negative_stock where product_id = (select id from qn)),
            (select created_at from stock_movements where product_id = (select id from qn) and type = 'sale'), 'desde la venta que lo dejó bajo cero');
select add_stock_movement((select id from qn), 'adjustment', -1, 'conteo');
select t.eq((select trim_scale(missing) || ':' || movements_since from negative_stock where product_id = (select id from qn)), '3:2', 'la racha suma el ajuste');
select t.eq((select count(*) from negative_stock where product_id = (select id from qc)), 0::bigint, 'un combo no sale en stock negativo');

-- Días de inventario (ventana de 30 días hasta hoy): vigentes menos lo devuelto, el combo por sus partes, la anulada fuera.
-- Quince Uno: A 18 × 600 = 10800 al costo; vendido A 2 (1 neto de la venta + 1 del combo) × 600 / 30 = 40 por día → 270 días; B sin costo.
-- Quince Dos: Kilo 8.5 × 500 = 4250 (Negativo no suma stock); vendido (1.5 × 500 + 3 × 100) / 30 = 35 por día → 121 días.
-- Quince Tres: Z 5 × 100 sin ventas (nulo, primero); Inactivo no cuenta.
select t.eq((select string_agg(category || ':' || stock_at_cost_cents || ':' || sold_cost_per_day_cents || ':' || coalesce(days::text, '-') || ':' || without_cost, ',' order by ord)
             from report_inventory_days(30) with ordinality r(category, stock_at_cost_cents, sold_cost_per_day_cents, days, without_cost, ord)
             where category like 'Quince%'),
            'Quince Tres:500:0:-:0,Quince Uno:10800:40:270:1,Quince Dos:4250:35:121:0', 'días de inventario por categoría');
select t.fails($$select * from report_inventory_days(0)$$, 'entre 1 y 365');
reset role;

-- ── Ventas por fecha: fechas fijas del pasado (como superusuario: solo para la prueba). Lima es UTC-5. ──
update sales set created_at = '2021-09-06 15:00+00' where id = (select id from qs1);
update sales set created_at = '2021-09-06 20:00+00' where id = (select id from qs2);
update sales set created_at = '2021-09-08 04:00+00' where id = (select id from qs3); -- 23:00 del 7 en Lima
update sales set created_at = '2021-09-07 15:00+00' where id = (select id from qs4); -- anulada: no cuenta

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
-- 06: A 2000 − 1000 devuelto, B 500, Kilo 1200, Negativo 600 = 3300 en 2 tickets; unidades A 1 + B 1 + Negativo 3 = 5 (kg fuera);
--     ganancia A 400 + Kilo 450 + Negativo 300 (B sin costo, fuera). 07: el combo, sin costo (B no tiene). 08: vacío.
select t.eq((select string_agg(coalesce(day::text, 'total') || ':' || tickets || ':' || net_cents || ':' || coalesce(average_ticket_cents::text, '-') || ':'
                               || coalesce(items_per_ticket::text, '-') || ':' || coalesce(margin_cents::text, '-'), ',' order by day nulls last)
             from report_sales_by_date('2021-09-06', '2021-09-08')),
            '2021-09-06:2:3300:1650:2.5:1150,2021-09-07:1:1200:1200:1.0:-,2021-09-08:0:0:-:-:-,total:3:4500:1500:2.0:1150', 'ventas por fecha');
select t.eq((select count(*) from report_sales_by_date('2021-01-01', '2022-12-31')), 367::bigint, 'se corta a 366 días más el total');
select t.eq((select bool_and(truncated) from report_sales_by_date('2021-01-01', '2022-12-31')), true, 'avisa que se cortó');
select t.eq((select bool_or(truncated) from report_sales_by_date('2021-09-06', '2021-09-08')), false, 'sin corte');
select t.fails($$select * from report_sales_by_date('2021-09-08', '2021-09-06')$$, 'Revisa las fechas');

update products set active = false where name like 'Quince%';
select t.eq((select count(*) from negative_stock where name like 'Quince%'), 0::bigint, 'un inactivo no sale en stock negativo');
reset role;
update settings set allow_negative_stock = (select allow_negative_stock from qsettings);

\echo 'TODAS LAS PRUEBAS SQL PASARON'
