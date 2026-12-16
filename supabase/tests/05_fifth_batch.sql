-- Pruebas de 0006 (proveedores, precios por mayor y resumen para el contador). Corre después de 04.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Proveedores (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into suppliers (name, phone) values ('Distribuidora Lima', '999 111 222');
insert into suppliers (name) values ('Mayorista Norte');
select t.fails($$insert into suppliers (name) values ('distribuidora  lima')$$, 'duplicate key');
select t.fails($$insert into suppliers (name) values ('  Con espacios  ')$$, 'check');
update products set supplier_id = (select id from suppliers where name = 'Distribuidora Lima') where barcode in ('2000000000060', '2000000000077');
select t.eq((select count(*) from products where supplier_id is not null), 2::bigint, 'proveedor habitual asignado');
delete from suppliers where name = 'Mayorista Norte';
update suppliers set name = 'Distribuidora Lima SAC' where name = 'Distribuidora Lima';
select t.eq((select count(*) from activity where kind = 'producto' and detail = 'Agregó el proveedor Distribuidora Lima'), 1::bigint, 'alta de proveedor anotada');
select t.eq((select count(*) from activity where kind = 'producto' and detail = 'Quitó el proveedor Mayorista Norte'), 1::bigint, 'baja de proveedor anotada');
select t.eq((select count(*) from activity where kind = 'producto' and detail like 'Atún en conserva 170 g: proveedor habitual: Distribuidora Lima'), 1::bigint, 'proveedor habitual anotado');
-- Al borrar un proveedor con productos, los productos quedan sin proveedor.
insert into suppliers (name) values ('Temporal');
update products set supplier_id = (select id from suppliers where name = 'Temporal') where barcode = '2000000000084';
delete from suppliers where name = 'Temporal';
select t.eq((select supplier_id from products where barcode = '2000000000084'), null::uuid, 'producto sin proveedor al borrarlo');

-- ── Precios por mayor (admin) ──
-- Atún 650: desde 6 a 6.00 y desde 12 a 4.00. Agua 150: desde 12 a 1.20. Plátano 4.50 el kg: desde 2.5 kg a 4.00.
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 6, 600 from products where barcode = '2000000000060';
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 12, 400 from products where barcode = '2000000000060';
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 12, 120 from products where barcode = '2000000000077';
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 2.5, 400 from products where barcode = '2000000000114';
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 1.5, 100 from products where barcode = '2000000000077'$$, 'entero desde 2');
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 1, 100 from products where barcode = '2000000000077'$$, 'entero desde 2');
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 24, 150 from products where barcode = '2000000000077'$$, 'menor que el precio normal');
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 24, 450 from products where barcode = '2000000000060'$$, 'menor que el anterior');
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 24, 350 from products where barcode = '2000000000060';
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 48, 300 from products where barcode = '2000000000060'$$, 'Como máximo 3');
delete from wholesale_tiers where min_qty = 24;
select t.fails($$update products set price_cents = 110 where barcode = '2000000000077'$$, 'cámbialos primero');
select t.fails($$update products set unit = 'und' where barcode = '2000000000114'$$, 'están en kg');
select t.eq((select count(*) from activity where kind = 'producto' and detail = 'Atún en conserva 170 g: por mayor desde 12 a S/ 4.00'), 1::bigint, 'precio por mayor anotado');
select t.eq((select count(*) from activity where kind = 'producto' and detail = 'Plátano de seda (kg): por mayor desde 2.5 kg a S/ 4.00'), 1::bigint, 'precio por mayor en kg anotado');
select t.eq((select count(*) from activity where kind = 'producto' and detail = 'Atún en conserva 170 g: quitó el precio por mayor desde 24'), 1::bigint, 'precio por mayor quitado');
-- Una promoción 3x2 en atún, para ver cuál gana.
insert into promotions (product_id, kind, n, m) select id, 'nxm', 3, 2 from products where barcode = '2000000000060';
reset role;

-- ── Ventas con precio por mayor (cajero) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq((select count(*) from wholesale_tiers), 4::bigint, 'el cajero ve los precios por mayor');
select t.eq((select count(*) from suppliers), 1::bigint, 'el cajero ve los proveedores');
select t.fails($$insert into suppliers (name) values ('Otro')$$, 'row-level security');
delete from wholesale_tiers; -- sin permiso: no borra nada
select t.eq((select count(*) from wholesale_tiers), 4::bigint, 'el cajero no borra precios por mayor');
select t.fails($$insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 50, 100 from products where barcode = '2000000000077'$$, 'row-level security');

-- 12 aguas: 12 × (1.50 − 1.20) = 3.60 de descuento. 11 aguas: precio normal. 3 kg de plátano: 3 × 0.50 = 1.50.
create temp table ws1 as select * from register_sale(
  jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000077'), 'quantity', 12),
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000114'), 'quantity', 3)),
  jsonb_build_array(jsonb_build_object('method', 'efectivo', 'amount_cents', 1800 - 360 + 1350 - 150)));
select t.eq((select discount_cents from sale_items where sale_id = (select id from ws1) and barcode = '2000000000077'), 360, 'por mayor aplicado');
select t.eq((select discount_reason from sale_items where sale_id = (select id from ws1) and barcode = '2000000000077'), 'Por mayor: desde 12 a S/ 1.20 c/u', 'motivo por mayor');
select t.eq((select discount_reason from sale_items where sale_id = (select id from ws1) and barcode = '2000000000114'), 'Por mayor: desde 2.5 kg a S/ 4.00 el kg', 'motivo por mayor en kg');
select t.eq((select bool_and(wholesale) from sale_items where sale_id = (select id from ws1)), true, 'líneas marcadas por mayor');
select t.eq((select discount_via_pin from ws1), false, 'el precio por mayor no pide PIN');
select t.eq((select total_cents from ws1), 2640, 'total con precio por mayor');
create temp table ws2 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000077'), 'quantity', 11)),
  '[{"method": "yape", "amount_cents": 1650}]');
select t.eq((select discount_cents from sale_items where sale_id = (select id from ws2)), 0, 'sin llegar a la cantidad no hay descuento');
-- Atún 6: 3x2 ahorra 2 × 6.50 = 13.00; por mayor ahorra 6 × 0.50 = 3.00 → gana la promo, no se suman.
-- Atún 12: 3x2 ahorra 26.00; por mayor ahorra 12 × 2.50 = 30.00 → gana el por mayor.
create temp table ws3 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000060'), 'quantity', 6)),
  '[{"method": "yape", "amount_cents": 2600}]');
select t.eq((select discount_reason from sale_items where sale_id = (select id from ws3)), 'Promo: Lleva 3, paga 2', 'gana la promo');
select t.eq((select wholesale from sale_items where sale_id = (select id from ws3)), false, 'la promo no es por mayor');
create temp table ws4 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000060'), 'quantity', 12)),
  '[{"method": "tarjeta", "amount_cents": 4800}]');
select t.eq((select discount_cents from sale_items where sale_id = (select id from ws4)), 3000, 'gana el por mayor');
select t.eq((select promotion_id from sale_items where sale_id = (select id from ws4)), null::uuid, 'sin promoción guardada');
-- Con descuento manual no se aplica el precio por mayor.
create temp table ws5 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000077'), 'quantity', 12,
                    'discount', '{"kind": "amount", "value": 100, "reason": "cliente de siempre"}'::jsonb)),
  '[{"method": "yape", "amount_cents": 1700}]', null, null, '9876');
select t.eq((select discount_reason from sale_items where sale_id = (select id from ws5)), 'cliente de siempre', 'manual gana al por mayor');
select t.eq((select wholesale from sale_items where sale_id = (select id from ws5)), false, 'manual no es por mayor');
select t.eq((select count(*) from accounting_daily), 0::bigint, 'el cajero no ve el resumen para el contador');
reset role;

-- ── Bitácora y resumen para el contador (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.eq((select count(*) from activity where kind = 'descuento' and detail like '%Por mayor%'), 0::bigint, 'el por mayor no es descuento manual');
select t.eq((select count(*) from activity where kind = 'descuento' and detail like '%cliente de siempre%'), 1::bigint, 'el manual sí');
-- Los totales del resumen cuadran con las tablas.
select t.eq((select sum(total_cents) from accounting_daily)::bigint, (select sum(total_cents) from sales where status = 'completed')::bigint, 'total del contador');
select t.eq((select sum(base_cents + igv_cents) from accounting_daily)::bigint, (select sum(total_cents) from sales where status = 'completed')::bigint, 'base + IGV = total');
select t.eq((select sum(sales_count) from accounting_daily)::bigint, (select count(*) from sales where status = 'completed'), 'ventas del contador');
select t.eq((select sum(voided_count) from accounting_daily)::bigint, (select count(*) from sales where status = 'voided'), 'anuladas aparte');
select t.eq((select sum(refunds_cents) from accounting_daily)::bigint,
            (select coalesce(sum(r.refund_cents), 0) from sale_returns r join sales s on s.id = r.sale_id where s.status = 'completed')::bigint, 'devoluciones');
select t.eq((select sum(refund_base_cents + refund_igv_cents) from accounting_daily), (select sum(refunds_cents) from accounting_daily), 'IGV de devoluciones');
select t.eq((select sum(efectivo_cents + tarjeta_cents + yape_cents + plin_cents + transferencia_cents) from accounting_daily)::bigint,
            (select sum(p.amount_cents) from payments p join sales s on s.id = p.sale_id where s.status = 'completed')::bigint, 'cobros por medio de pago');
select t.eq((select sum(net_cents) from accounting_daily), (select sum(total_cents) - sum(refunds_cents) from accounting_daily), 'neto');
select t.eq((select count(*) from accounting_daily where day = (now() at time zone 'America/Lima')::date), 1::bigint, 'hoy tiene su fila');
reset role;

