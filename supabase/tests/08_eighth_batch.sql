-- Pruebas de 0010 (entradas y salidas de efectivo, devolución a proveedor, ABC y combos). Corre después de 07.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin): productos propios ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, category) values
  ('8000000000001', 'Combo Gaseosa', 300, 200, 'Octava'),
  ('8000000000002', 'Combo Papas', 250, 100, 'Octava'),
  ('8000000000003', 'Combo Menú', 500, null, 'Octava'),
  ('8000000000004', 'Combo Queso (kg)', 2000, 1500, 'Octava'),
  ('8000000000005', 'Combo Con stock', 100, 50, 'Octava');
update products set unit = 'kg' where barcode = '8000000000004';
select add_stock_movement(id, 'purchase', 10) from products where barcode in ('8000000000001', '8000000000002', '8000000000005');
select add_stock_movement(id, 'purchase', 2.5) from products where barcode = '8000000000004';
create temp table cgas as select id from products where barcode = '8000000000001';
create temp table cpapas as select id from products where barcode = '8000000000002';
create temp table cmenu as select id from products where barcode = '8000000000003';
create temp table cqueso as select id from products where barcode = '8000000000004';

reset role;

-- ── Combos ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails(format($$select set_combo(%L, '[]')$$, (select id from cmenu)), 'No tienes permiso para armar combos');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails(format($$select set_combo(%L, %L)$$, (select id from cmenu), jsonb_build_array(jsonb_build_object('product_id', (select id from cmenu), 'quantity', 1))), 'contenerse a sí mismo');
select t.fails(format($$select set_combo(%L, %L)$$, (select id from cmenu), jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1.5))), 'unidades enteras');
select t.fails(format($$select set_combo(%L, %L)$$, (select id from cqueso), jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1))), 'se vende por unidad');
select t.fails(format($$select set_combo((select id from products where barcode = '8000000000005'), %L)$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1))), 'tiene stock propio');
select set_combo((select id from cmenu), jsonb_build_array(
  jsonb_build_object('product_id', (select id from cgas), 'quantity', 1),
  jsonb_build_object('product_id', (select id from cpapas), 'quantity', 1),
  jsonb_build_object('product_id', (select id from cpapas), 'quantity', 1)));
select t.eq((select quantity from combo_items where combo_id = (select id from cmenu) and part_id = (select id from cpapas)), 2.000::numeric(12, 3), 'las partes repetidas se juntan');
select t.eq((select available from combo_stock where combo_id = (select id from cmenu)), 5::numeric, 'alcanzan 5 combos con 10 papas');
select t.fails(format($$select set_combo(%L, %L)$$, (select id from cgas), jsonb_build_array(jsonb_build_object('product_id', (select id from cpapas), 'quantity', 1))), 'es parte del combo "Combo Menú"');
select t.fails(format($$select set_combo((select id from products where barcode = '8000000000005'), %L)$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cmenu), 'quantity', 1))), 'ya es un combo');
select t.fails($$select add_stock_movement((select id from cmenu), 'purchase', 3)$$, 'su stock es el de sus partes');
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) values ((select id from cmenu), 3, 400)$$, 'no lleva precio por mayor');
select t.eq((select detail from activity_log where detail like 'Combo "Combo Menú"%' order by at desc limit 1), 'Combo "Combo Menú": 1 × Combo Gaseosa + 2 × Combo Papas', 'bitácora del combo');
reset role;

-- Venta de combos (cajero, con turno abierto).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
do $$ begin
  if exists (select 1 from cash_shifts where closed_at is null) then perform close_shift(0, 'cierre antes de probar'); end if;
end $$;
select open_shift(2000);
select t.fails($$select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from cmenu), 'quantity', 6)), '[{"method":"efectivo","amount_cents":3000}]')$$, 'Stock insuficiente de "Combo Menú" (hay 5)');
create temp table cs as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from cmenu), 'quantity', 2)),
  '[{"method":"efectivo","amount_cents":1000}]');
select t.eq((select stock from products where id = (select id from cpapas)), 6.000::numeric(12, 3), 'el combo descuenta sus partes');
select t.eq((select stock from products where id = (select id from cgas)), 8.000::numeric(12, 3), 'y la gaseosa');
select t.eq((select stock from products where id = (select id from cmenu)), 0.000::numeric(12, 3), 'el combo no tiene stock propio');
select t.eq((select note from stock_movements where product_id = (select id from cpapas) and sale_id = (select id from cs)), 'Venta #' || (select number from cs) || ' · combo Combo Menú', 'nota del movimiento');
select t.eq((select unit_cost_cents from sale_items where sale_id = (select id from cs)), 400, 'costo del combo: la suma de sus partes');
select t.eq((select jsonb_array_length(combo) from sale_items where sale_id = (select id from cs)), 2, 'la línea guarda las partes');
reset role;

-- Si el combo cambia, la anulación devuelve las partes que se vendieron.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select set_combo((select id from cmenu), jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 2)));
select void_sale((select id from cs), 'cliente se arrepintió', '4321');
select t.eq((select stock from products where id = (select id from cpapas)), 10.000::numeric(12, 3), 'la anulación devuelve las papas vendidas');
select t.eq((select stock from products where id = (select id from cgas)), 10.000::numeric(12, 3), 'y la gaseosa');
update products set cost_cents = 300 where id = (select id from cmenu);
reset role;

-- ── Entradas y salidas de efectivo ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select register_cash_move('x', 100, 'motivo')$$, 'Elige si entra o sale');
select t.fails($$select register_cash_move('in', 0, 'motivo')$$, 'Monto inválido');
select t.fails($$select register_cash_move('in', 100, 'ab')$$, 'Escribe el motivo');
select register_cash_move('in', 500, 'Sencillo del banco');
select t.fails($$select register_cash_move('out', 2600, 'Pago a proveedor')$$, 'debería haber S/');
select register_cash_move('out', 700, 'Pago de delivery');
select t.eq((select count(*) from cash_moves where shift_id = (select id from cash_shifts where closed_at is null)), 2::bigint, 'el cajero ve los movimientos del turno');
select t.fails($$select close_shift(2000)$$, 'Hay diferencia');
create temp table cl as select * from close_shift(1800);
select t.eq((select expected_cents from cl), 1800, 'esperado: fondo + entradas − salidas (la venta se anuló)');
select t.eq((select moves_in_cents from cl), 500, 'entradas en el cierre');
select t.eq((select moves_out_cents from cl), 700, 'salidas en el cierre');
select t.fails($$select register_cash_move('in', 100, 'Sin turno')$$, 'Abre un turno');
select t.fails($$insert into cash_moves (shift_id, direction, amount_cents, reason, user_id) values ((select id from cl), 'in', 1, 'xxx', auth.uid())$$, 'permission denied');
reset role;

-- ── Devolución a proveedor ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails(format($$select return_to_supplier('Distribuidora Sol', %L, 'vencido')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1))), 'No tienes permiso para registrar devoluciones a proveedor');
select t.eq((select count(*) from supplier_returns), 0::bigint, 'el cajero no ve las devoluciones');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select return_to_supplier('Distribuidora Sol', '[]', 'vencido')$$, 'Escanea lo que se devuelve');
select t.fails(format($$select return_to_supplier('S', %L, 'vencido')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1))), 'a qué proveedor');
select t.fails(format($$select return_to_supplier('Distribuidora Sol', %L, 'roto')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1))), 'Elige el motivo');
select t.fails(format($$select return_to_supplier('Distribuidora Sol', %L, 'otro')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 1))), 'escribe qué pasó');
select t.fails(format($$select return_to_supplier('Distribuidora Sol', %L, 'vencido')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 11))), 'Solo hay 10 de Combo Gaseosa');
select t.fails(format($$select return_to_supplier('Distribuidora Sol', %L, 'vencido')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from cmenu), 'quantity', 1))), 'su stock es el de sus partes');
select return_to_supplier('Distribuidora Sol', jsonb_build_array(
  jsonb_build_object('product_id', (select id from cgas), 'quantity', 2),
  jsonb_build_object('product_id', (select id from cgas), 'quantity', 1),
  jsonb_build_object('product_id', (select id from cqueso), 'quantity', 0.5)), 'vencido', 'F001-123');
select t.eq((select stock from products where id = (select id from cgas)), 7.000::numeric(12, 3), 'la devolución baja el stock');
select t.eq((select stock from products where id = (select id from cqueso)), 2.000::numeric(12, 3), 'también en kg');
select t.eq((select note from stock_movements where product_id = (select id from cgas) and supplier_return_id is not null), 'Devolución a proveedor · Distribuidora Sol · doc. F001-123 · vencido', 'nota de la devolución');
select t.eq((select lines from supplier_returns), 2::bigint, 'una devolución con dos productos');
select t.eq((select cost_cents from supplier_returns), 1350::bigint, 'costo devuelto: 3 × 2.00 + 0.5 × 15.00');
select t.eq((select reason_label from supplier_returns), 'Vencido', 'motivo de la devolución');
reset role;

-- ── Productos más importantes (ABC) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select open_shift(0);
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from cgas), 'quantity', 5)), '[{"method":"yape","amount_cents":1500}]');
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from cpapas), 'quantity', 1)), '[{"method":"yape","amount_cents":250}]');
select t.eq((select count(*) from report_abc('2000-01-01', '2100-01-01')), 0::bigint, 'el cajero no ve el ABC');
select close_shift(0);
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
create temp table abc as select * from report_abc('2000-01-01', '2100-01-01');
select t.eq((select cls from abc order by net_cents desc limit 1), 'A', 'el que más vende es A');
select t.eq((select count(*) from abc where cls not in ('A', 'B', 'C')), 0::bigint, 'solo clases A, B y C');
select t.eq((select max(cumulative_pct) from abc where net_cents > 0), 100.0::numeric, 'lo acumulado llega a 100 %');
select t.eq((select count(*) from abc a join abc b on b.net_cents < a.net_cents where a.cls > b.cls), 0::bigint, 'las clases siguen el orden de la venta');
reset role;

