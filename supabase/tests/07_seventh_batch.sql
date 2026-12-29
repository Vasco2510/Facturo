-- Pruebas de 0009 (antigüedad del fiado, mermas con motivo, precios en lote). Corre después de 06.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin): tres productos de una categoría propia ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, category) values
  ('7000000000001', 'Lote Gaseosa', 450, 300, 'Lote prueba'),
  ('7000000000002', 'Lote Agua', 1000, 600, 'lote prueba'),
  ('7000000000003', 'Lote Galleta', 40, null, 'Lote prueba');
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 6, 950 from products where barcode = '7000000000002';
select add_stock_movement(id, 'purchase', 10) from products where barcode like '700000000000%';
reset role;

-- ── Mermas ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select register_waste((select id from products where barcode = '7000000000001'), 1, 'roto')$$, 'No tienes permiso para registrar mermas');
select t.eq((select count(*) from waste_report), 0::bigint, 'el cajero no ve las mermas');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
create temp table gas as select id from products where barcode = '7000000000001';
select t.fails($$select register_waste((select id from gas), 1, 'quemado')$$, 'Elige el motivo');
select t.fails($$select register_waste((select id from gas), 0, 'roto')$$, 'Cantidad inválida');
select t.fails($$select register_waste((select id from gas), 1.5, 'roto')$$, 'unidades enteras');
select t.fails($$select register_waste((select id from gas), 1, 'otro', 'x')$$, 'escribe qué pasó');
select register_waste((select id from gas), 2, 'roto', 'se cayó la caja');
select register_waste((select id from gas), 1, 'vencido');
select register_waste((select id from products where barcode = '7000000000003'), 3, 'consumo');
select t.eq((select stock from products where id = (select id from gas)), 7.000::numeric(12, 3), 'la merma baja el stock');
select t.eq((select note from stock_movements where product_id = (select id from gas) and waste_reason = 'roto'), 'Merma: roto o dañado · se cayó la caja', 'nota de la merma');
select t.eq((select cost_cents from waste_report where product_id = (select id from gas) and reason = 'roto'), 600::bigint, 'costo de la merma');
select t.eq((select sum(cost_cents) from waste_by_reason where reason in ('roto', 'vencido')), 900::numeric, 'costo por motivo');
select t.eq((select without_cost from waste_by_reason where reason = 'consumo'), 1::bigint, 'merma sin costo');
select t.fails($$insert into stock_movements (product_id, type, quantity, stock_after, user_id, waste_reason) values ((select id from gas), 'purchase', 1, 1, auth.uid(), 'roto')$$, 'permission denied');

-- ── Precios en lote ──
create temp table plan1 as select * from bulk_change_prices('category', 'percent', 10, ' LOTE PRUEBA ');
select t.eq((select count(*) from plan1), 2::bigint, 'vista previa: la galleta no cambia por el redondeo');
select t.eq((select new_price_cents from plan1 where name = 'Lote Gaseosa'), 500, '450 + 10 % = 495 → 500');
select t.eq((select new_price_cents from plan1 where name = 'Lote Agua'), 1100, 'agua +10 %');
select t.eq((select price_cents from products where barcode = '7000000000001'), 450, 'la vista previa no cambia precios');

create temp table plan2 as select * from bulk_change_prices('category', 'percent', -10, 'Lote prueba', null, true);
select t.eq((select problem from plan2 where name = 'Lote Agua') like 'Su precio por mayor desde 6 (S/ 9.50)%', true, 'aviso del precio por mayor');
select t.eq((select price_cents from products where barcode = '7000000000001'), 410, '405 → 410 aplicado');
select t.eq((select price_cents from products where barcode = '7000000000002'), 1000, 'el de aviso queda igual');
select t.eq((select new_price_cents from price_changes where product_id = (select id from gas) order by created_at desc limit 1), 410, 'queda en el historial');
select t.eq((select count(*) from activity_log where detail = 'Cambio de precios en lote (categoría Lote prueba, -10 %, redondeado a 10 céntimos): 1 producto'), 1::bigint, 'queda en la bitácora');

select t.fails($$select bulk_change_prices('category', 'amount', -950, 'Lote prueba', null, true)$$, 'revisa los avisos');
select t.fails($$select bulk_change_prices('category', 'amount', 2, 'Lote prueba', null, true)$$, 'Ningún precio cambia');
select t.fails($$select bulk_change_prices('category', 'percent', 95, 'Lote prueba')$$, 'entre −90 y 90');
select t.fails($$select bulk_change_prices('category', 'percent', 1.555, 'Lote prueba')$$, 'hasta 2 decimales');
select t.fails($$select bulk_change_prices('category', 'amount', 10.5, 'Lote prueba')$$, 'Monto inválido');
select t.fails($$select bulk_change_prices('category', 'percent', 0, 'Lote prueba')$$, 'cuánto sube o baja');
select t.fails($$select bulk_change_prices('category', 'percent', 5, ' ')$$, 'Elige la categoría');
select t.fails($$select bulk_change_prices('supplier', 'percent', 5)$$, 'Elige el proveedor');

update products set supplier_id = (select id from suppliers where name = 'Distribuidora Lima SAC') where barcode = '7000000000003';
create temp table plan3 as select * from bulk_change_prices('supplier', 'amount', 50, null, (select id from suppliers where name = 'Distribuidora Lima SAC'), true);
select t.eq((select price_cents from products where barcode = '7000000000003'), 90, 'por proveedor, en monto');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select bulk_change_prices('all', 'percent', 5)$$, 'No tienes permiso para cambiar precios en lote');

-- ── Antigüedad del fiado (cajero) ──
do $$ begin
  if not exists (select 1 from cash_shifts where closed_at is null) then perform open_shift(0); end if;
end $$;
create function pg_temp.leo() returns jsonb language sql as $$ select '{"doc_type":"DNI","doc_number":"70000001","name":"Leo Ríos"}'::jsonb $$;
create temp table v1 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from gas), 'quantity', 1)), '[{"method":"fiado","amount_cents":410}]', pg_temp.leo());
create temp table v2 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from gas), 'quantity', 2)), '[{"method":"fiado","amount_cents":820}]', pg_temp.leo());
select t.eq((select oldest_unpaid_at from credit_accounts where doc_number = '70000001'), (select created_at from v1), 'sin abonos: la venta más antigua');
select t.eq((select debt_age_days from credit_accounts where doc_number = '70000001'), 0, 'antigüedad de hoy');
select register_credit_payment('DNI', '70000001', 410, 'efectivo');
select t.eq((select oldest_unpaid_at from credit_accounts where doc_number = '70000001'), (select created_at from v2), 'el abono paga la más antigua');
select register_credit_payment('DNI', '70000001', 820, 'efectivo');
select t.eq((select oldest_unpaid_at from credit_accounts where doc_number = '70000001'), null::timestamptz, 'sin deuda no hay antigüedad');
select t.eq((select balance_cents from credit_accounts where doc_number = '70000001'), 0::bigint, 'saldo en cero');
reset role;

