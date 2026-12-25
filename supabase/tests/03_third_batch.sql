-- Pruebas de 0004 (promociones, clientes, inventario valorizado y compras). Corre después de 02.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Promociones (admin las configura) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails(format($$insert into promotions (product_id, kind, n, m) values (%L, 'nxm', 3, 2)$$, (select id from products where unit = 'kg' limit 1)), 'por unidad');
select t.fails(format($$insert into promotions (product_id, kind, n, m) values (%L, 'nxm', 3, 3)$$, (select id from products where barcode = '2000000000015')), 'check');
select t.fails(format($$insert into promotions (product_id, kind, n, price_cents) values (%L, 'nforx', 2, 1000)$$, (select id from products where barcode = '2000000000015')), 'menor que comprar');
insert into promotions (product_id, kind, n, m) values ((select id from products where barcode = '2000000000015'), 'nxm', 3, 2);
insert into promotions (product_id, kind, n, price_cents, from_day)
  values ((select id from products where barcode = '2000000000022'), 'nforx', 2, 500, (now() at time zone 'America/Lima')::date + 1); -- desde mañana
select t.eq((select created_by from promotions limit 1), '00000000-0000-0000-0000-00000000000a'::uuid, 'quién la creó');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails(format($$insert into promotions (product_id, kind, n, m) values (%L, 'nxm', 2, 1)$$, (select id from products where barcode = '2000000000015')), 'row-level security');
select t.eq((select count(*) from promotions), 2::bigint, 'el cajero ve las promociones');
-- 4 arroz (500 c/u) con 3x2: 2000 − 500 = 1500, sin PIN. La "promo" que manda la caja en azúcar se ignora.
create temp table ps1 as select * from register_sale(
  jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 4),
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 2,
                       'discount', '{"kind": "amount", "value": 50, "reason": "Promo falsa", "promotionId": "x"}'::jsonb)),
  jsonb_build_array(jsonb_build_object('method', 'yape', 'amount_cents', 1500 + 2 * (select price_cents from products where barcode = '2000000000022'))));
select t.eq((select discount_cents from sale_items where sale_id = (select id from ps1) and barcode = '2000000000015'), 500, 'promo aplicada');
select t.eq((select discount_reason from sale_items where sale_id = (select id from ps1) and barcode = '2000000000015'), 'Promo: Lleva 3, paga 2', 'motivo de la promo');
select t.eq((select promotion_id is not null from sale_items where sale_id = (select id from ps1) and barcode = '2000000000015'), true, 'promo guardada');
select t.eq((select discount_cents from sale_items where sale_id = (select id from ps1) and barcode = '2000000000022'), 0, 'promo falsa ignorada y la de mañana no rige');
select t.eq((select discount_via_pin from ps1), false, 'la promo no pide PIN');
select t.eq((select sum(paid_cents) from sale_item_paid((select id from ps1)))::integer, (select total_cents from ps1), 'lo cobrado cuadra');
-- Con descuento manual la promoción no se suma.
create temp table ps2 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 3,
                    'discount', '{"kind": "amount", "value": 10, "reason": "golpeado"}'::jsonb)),
  '[{"method": "yape", "amount_cents": 1490}]', null, null, '4321');
select t.eq((select discount_reason from sale_items where sale_id = (select id from ps2)), 'golpeado', 'manual gana');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update promotions set active = false where kind = 'nxm';
select t.fails($$delete from promotions$$, 'permission denied');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table ps3 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 3)),
  '[{"method": "yape", "amount_cents": 1500}]');
select t.eq((select total_cents from ps3), 1500, 'desactivada no rige');

-- ── Clientes (el cajero no corrige nombres) ──
update customers set name = 'Otro' where doc_number = '12345678'; -- RLS: 0 filas
select t.fails($$update customers set doc_number = '00000000' where doc_number = '12345678'$$, 'permission denied');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.eq((select name is distinct from 'Otro' from customers where doc_number = '12345678'), true, 'el cajero no cambió el nombre');
update customers set name = 'Ana Pérez' where doc_number = '12345678';
select t.eq((select name from customer_summaries where doc_number = '12345678'), 'Ana Pérez', 'admin corrige el nombre');
select t.eq((select count(*) from customer_summaries c where c.spent_cents <> (
  select coalesce(sum(s.total_cents - coalesce((select sum(refund_cents) from sale_returns r where r.sale_id = s.id), 0)), 0)
  from sales s where s.customer_id = c.id and s.status = 'completed')), 0::bigint, 'gastado por cliente');
select t.eq((select sales_count + voided_count from customer_summaries where doc_number = '12345678'), (select count(*) from sales s join customers c on c.id = s.customer_id where c.doc_number = '12345678'), 'ventas por cliente');

-- ── Inventario valorizado ──
select t.eq((select count(*) from inventory_valuation), (select count(*) from products where active), 'una fila por producto activo');
select t.eq((select value_at_cost_cents from inventory_valuation where barcode = '2000000000015'),
            (select round(greatest(stock, 0) * 300)::bigint from products where barcode = '2000000000015'), 'valor al costo');
select t.eq((select bool_and(value_at_cost_cents is null) from inventory_valuation where cost_cents is null), true, 'sin costo no hay valor al costo');
select t.eq((select last_sold_at is not null from inventory_valuation where barcode = '2000000000015'), true, 'última venta');

-- ── Compras por proveedor ──
create temp table rc as select * from register_receipt(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 12),
                    jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 6)),
  ' Alicorp ', 'F001-77');
select t.eq((select count(distinct receipt_id) from rc), 1::bigint, 'una recepción');
select t.eq((select count(*) from rc), 2::bigint, 'dos líneas');
select t.eq((select bool_and(note = 'Recepción · Alicorp · doc. F001-77' and supplier = 'Alicorp') from rc), true, 'nota y proveedor como en la app');
select t.eq((select lines from purchases_by_receipt where receipt_key = (select receipt_id from rc limit 1)), 2::bigint, 'compra agrupada');
select t.eq((select cost_cents from purchases_by_receipt where receipt_key = (select receipt_id from rc limit 1)), 3600::bigint, 'costo de la compra');
select t.eq((select lines_without_cost from purchases_by_receipt where receipt_key = (select receipt_id from rc limit 1)), 1::bigint, 'línea sin costo');
create temp table st as select stock from products where barcode = '2000000000015';
select t.fails(format($$select register_receipt(%L)$$, jsonb_build_array(
  jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 5),
  jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1.5))), 'unidades enteras');
select t.eq((select stock from products where barcode = '2000000000015'), (select stock from st), 'todo o nada');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select register_receipt('[{"product_id": "00000000-0000-0000-0000-000000000000", "quantity": 1}]')$$, 'No tienes permiso para registrar recepciones');
select t.eq((select count(*) from inventory_valuation), 0::bigint, 'el cajero no ve el inventario valorizado');
select t.eq((select count(*) from purchases_by_receipt), 0::bigint, 'el cajero no ve compras');
reset role;

