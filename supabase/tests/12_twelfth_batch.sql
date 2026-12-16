-- Pruebas de 0014 (cliente conocido en caja, productos que se venden juntos y catálogo para exportar). Corre después de 11.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into products (barcode, name, price_cents, cost_cents, min_stock) values
  ('9300000000001', 'Doce A', 200, 100, 0),
  ('9300000000002', 'Doce B', 100, null, 0),
  ('9300000000003', 'Doce Parte', 50, 30, 0),
  ('9300000000004', 'Doce Combo', 150, null, 0);
create temp table xa as select id from products where barcode = '9300000000001';
create temp table xb as select id from products where barcode = '9300000000002';
create temp table xp as select id from products where barcode = '9300000000003';
create temp table xc as select id from products where barcode = '9300000000004';
insert into product_codes (code, product_id) values ('DOCEA-EXTRA', (select id from xa));
select add_stock_movement((select id from xa), 'purchase', 20);
select add_stock_movement((select id from xb), 'purchase', 20);
select add_stock_movement((select id from xp), 'purchase', 20);
select set_combo((select id from xc), jsonb_build_array(jsonb_build_object('product_id', (select id from xp), 'quantity', 2)));
reset role;

-- ── Ventas del cajero ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table xs1 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from xa), 'quantity', 2), jsonb_build_object('product_id', (select id from xb), 'quantity', 1)),
  '[{"method":"yape","amount_cents":500}]', '{"doc_type":"DNI","doc_number":"44556677","name":"Doce Cliente"}');
create temp table xs2 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from xa), 'quantity', 1), jsonb_build_object('product_id', (select id from xb), 'quantity', 3),
                    jsonb_build_object('product_id', (select id from xc), 'quantity', 1)),
  '[{"method":"yape","amount_cents":650}]', '{"doc_type":"DNI","doc_number":"44556677"}');
create temp table xs3 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from xa), 'quantity', 1), jsonb_build_object('product_id', (select id from xc), 'quantity', 1)),
  '[{"method":"yape","amount_cents":350}]');
create temp table xs4 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from xb), 'quantity', 1)),
  '[{"method":"yape","amount_cents":100}]', '{"doc_type":"DNI","doc_number":"44556677"}');
create temp table xs5 as select * from register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from xa), 'quantity', 1), jsonb_build_object('product_id', (select id from xb), 'quantity', 1)),
  '[{"method":"yape","amount_cents":300}]');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select return_items((select id from xs2), jsonb_build_array(jsonb_build_object('product_id', (select id from xb), 'quantity', 1)), 'no lo quiso', 'yape', '4321');
select void_sale((select id from xs4), 'cobro repetido', '4321');
select void_sale((select id from xs5), 'cobro repetido', '4321');
reset role;
-- Las ventas pasan a un día fijo del pasado (como superusuario: solo para la prueba), lejos de las demás pruebas.
update sales set created_at = '2021-06-01 15:00+00' where id in ((select id from xs1), (select id from xs3), (select id from xs4), (select id from xs5));
update sales set created_at = '2021-06-01 16:00+00' where id = (select id from xs2);

-- ── Cliente conocido en caja (cajero) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table xv as select * from customer_visit('DNI', ' 44556677 ');
select t.eq((select count(*) from xv), 1::bigint, 'una fila para un cliente con compras');
select t.eq((select sales_count from xv), 2::bigint, 'solo compras vigentes');
select t.eq((select spent_cents from xv), 1050::bigint, 'gastado menos lo devuelto');
select t.eq((select avg_cents from xv), 525::bigint, 'ticket promedio');
select t.eq((select last_at from xv), '2021-06-01 16:00+00'::timestamptz, 'última compra');
select t.eq((select favorites from xv), 'Doce B, Doce A, Doce Combo', 'lo que más lleva');
select t.eq((select count(*) from customer_visit('DNI', '11112222')), 0::bigint, 'sin filas si nunca compró');
select t.eq((select count(*) from catalog_export), 0::bigint, 'el cajero no ve el catálogo para exportar');
select t.fails($$select * from report_product_pairs('2021-06-01', '2021-06-01')$$, 'Solo un administrador');
reset role;

-- ── Productos que se venden juntos y catálogo (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.eq((select string_agg(name_a || '+' || name_b || '=' || tickets || '@' || pct, ',' order by tickets desc, name_a, name_b) from report_product_pairs('2021-06-01', '2021-06-01')),
            'Doce A+Doce B=2@66.7,Doce A+Doce Combo=2@66.7', 'pares de 2 o más tickets, sin anuladas');
select t.eq((select string_agg(name_a || '+' || name_b || '=' || tickets, ',' order by tickets desc, name_a, name_b) from report_product_pairs('2021-06-01', '2021-06-01', 20, 1)),
            'Doce A+Doce B=2,Doce A+Doce Combo=2,Doce B+Doce Combo=1', 'con mínimo 1 salen todos');
select t.eq((select count(*) from report_product_pairs('2021-06-01', '2021-06-01', 1)), 1::bigint, 'respeta el límite');
select t.eq((select count(*) from report_product_pairs('2021-05-01', '2021-05-31')), 0::bigint, 'sin tickets no hay pares');
select t.fails($$select * from report_product_pairs('2021-06-02', '2021-06-01')$$, 'Revisa las fechas');
select t.fails($$select * from report_product_pairs('2021-06-01', '2021-06-01', 0)$$, 'entre 1 y 200');
select t.eq((select price_cents || ';' || cost_cents || ';' || margin_pct || ';' || extra_codes || ';' || is_combo from catalog_export where barcode = '9300000000001'),
            '200;100;50.0;DOCEA-EXTRA;false', 'catálogo: producto con código extra');
select t.eq((select cost_cents || ';' || margin_pct || ';' || is_combo from catalog_export where barcode = '9300000000004'), '60;60.0;true', 'catálogo: costo del combo por sus partes');
select t.eq((select (cost_cents is null and margin_pct is null)::text from catalog_export where barcode = '9300000000002'), 'true', 'catálogo: sin costo no hay margen');
reset role;

