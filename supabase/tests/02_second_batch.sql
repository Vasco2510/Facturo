-- Pruebas de 0003 (reportes y turnos). Corre después de 01_scenarios.sql, con sus usuarios y ventas.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Reportes ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update products set cost_cents = 300, category = 'Abarrotes' where barcode = '2000000000015';
-- Lo del reporte cuadra con cada venta vigente: total cobrado menos lo reembolsado.
select t.eq((select count(*) from (
  select s.id from sales s
  left join (select sale_id, sum(net_cents) as net from report_lines group by 1) r on r.sale_id = s.id
  where s.status = 'completed'
    and coalesce(r.net, 0) <> s.total_cents - (select coalesce(sum(refund_cents), 0) from sale_returns x where x.sale_id = s.id)
) bad), 0::bigint, 'cada venta cuadra en el reporte');
select t.eq((select count(*) from report_lines l join sales s on s.id = l.sale_id where s.status = 'voided'), 0::bigint, 'las anuladas no salen');
select t.eq((select sum(sales_count) from report_hourly)::bigint, (select count(*) from sales where status = 'completed'), 'ventas por hora');
select t.eq((select bool_and(margin_cents = net_cents - cost_cents) from report_daily_products where product_id = (select id from products where barcode = '2000000000015')), true, 'margen con costo');
select t.eq((select bool_and(category = 'Abarrotes') from report_daily_products where product_id = (select id from products where barcode = '2000000000015')), true, 'categoría');
select t.eq((select bool_and(margin_cents is null and category = 'Sin categoría') from report_daily_products where product_id = (select id from products where barcode = '2000000000022')), true, 'sin costo no hay margen');
reset role;

-- ── Turnos ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq((select count(*) from report_lines), 0::bigint, 'el cajero no ve reportes');
select t.fails($$insert into cash_shifts (opened_by, opened_by_name, opening_float_cents) values (auth.uid(), 'x', 0)$$, 'permission denied');
select t.fails($$select pos_shift_cash(now(), now())$$, 'permission denied');
select t.fails($$select close_shift(0)$$, 'No hay un turno abierto');
select t.fails($$select open_shift(-1)$$, 'Fondo inicial');
select open_shift(5000);
select t.fails($$select open_shift(0)$$, 'Ya hay un turno abierto');
create temp table sh1 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1)),
  '[{"method": "efectivo", "amount_cents": 420, "received_cents": 500, "change_cents": 80}]');
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1)),
  '[{"method": "yape", "amount_cents": 420}]');
select t.fails($$select close_shift(5000)$$, 'Hay diferencia');
create temp table c1 as select * from close_shift(5420);
select t.eq((select expected_cents from c1), 5420, 'esperado = fondo + efectivo (sin vuelto)');
select t.eq((select difference_cents from c1), 0, 'cuadra');
select t.eq((select sales_count from c1), 2, 'ventas del turno');
select t.eq((select closed_by_name from c1), 'Caja 1', 'quién cerró');

-- Segundo turno con un reembolso en efectivo y una diferencia con nota.
select open_shift(1000);
select return_items((select id from sh1), jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1)), 'vencido', 'efectivo', '4321');
select t.fails($$select close_shift(600, 'ok')$$, 'Hay diferencia');
create temp table c2 as select * from close_shift(600, 'sobra de vuelto');
select t.eq((select expected_cents from c2), 580, 'el reembolso en efectivo resta');
select t.eq((select difference_cents from c2), 20, 'sobra');
select t.eq((select sales_count from c2), 0, 'sin ventas en el segundo turno');
select t.eq((select count(*) from cash_shifts where closed_at is not null), 2::bigint, 'historial de turnos');
select t.fails($$update cash_shifts set counted_cents = 0$$, 'permission denied');
reset role;

-- Sin perfil
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ff', false);
set role authenticated;
select t.fails($$select open_shift(0)$$, 'sin perfil');
select t.eq((select count(*) from cash_shifts), 0::bigint, 'sin perfil no ve turnos');
reset role;

