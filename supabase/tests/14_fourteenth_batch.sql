-- Pruebas de 0016 (buscar ventas, turnos, revisión del catálogo y ventas por proveedor). Corre después de 13.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into suppliers (name) values ('Catorce Uno'), ('Catorce Dos');
insert into products (barcode, name, price_cents, cost_cents, min_stock, category, supplier_id) values
  ('9500000000006', 'Catorce Ñandú Café', 1000, 600, 0, 'Bebidas', (select id from suppliers where name = 'Catorce Uno')),
  ('9500000000013', 'Catorce B', 500, null, 0, 'Bebidas', (select id from suppliers where name = 'Catorce Uno')),
  ('9500000000020', 'Catorce C', 2000, 1500, 0, 'Abarrotes', (select id from suppliers where name = 'Catorce Dos')),
  ('9500000000037', 'Catorce D', 300, 100, 0, null, null);
create temp table za as select id from products where barcode = '9500000000006';
create temp table zb as select id from products where barcode = '9500000000013';
create temp table zc as select id from products where barcode = '9500000000020';
create temp table zd as select id from products where barcode = '9500000000037';
select add_stock_movement((select id from za), 'purchase', 20);
select add_stock_movement((select id from zb), 'purchase', 20);
select add_stock_movement((select id from zc), 'purchase', 20);
select add_stock_movement((select id from zd), 'purchase', 20);
reset role;

-- ── Ventas del cajero ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
create temp table zs1 as select * from register_sale(jsonb_build_array(
  jsonb_build_object('product_id', (select id from za), 'quantity', 2), jsonb_build_object('product_id', (select id from zb), 'quantity', 1)),
  '[{"method":"yape","amount_cents":2500}]', '{"doc_type":"DNI","doc_number":"44332211","name":"Catorce Pérez"}');
create temp table zs2 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from zc), 'quantity', 1)),
  '[{"method":"yape","amount_cents":2000}]');
create temp table zs3 as select * from register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from zd), 'quantity', 3)),
  '[{"method":"yape","amount_cents":900}]', '{"doc_type":"DNI","doc_number":"44339999"}');

-- Buscar ventas (el cajero también puede)
select t.eq((select count(*) from search_sales('#' || (select number from zs2))), 1::bigint, 'ticket con #');
select t.eq((select kind from search_sales((select number::text from zs2))), 'ticket', 'número corto es ticket');
select t.eq((select string_agg(number::text, ',' order by number) from search_sales('443322')), (select number::text from zs1), 'documento por prefijo');
select t.eq((select count(*) from search_sales('4433')), 0::bigint, 'menos de 6 cifras no busca documento');
select t.eq((select count(*) from search_sales('9500000000020')), 1::bigint, 'código de barras exacto');
select t.eq((select bool_and(total_cents = 900) from search_sales('S/ 9,00')), true, 'monto con coma y S/');
select t.eq((select number from search_sales('nandu cafe')), (select number from zs1), 'producto sin tildes');
select t.eq((select number from search_sales('catorce PEREZ')), (select number from zs1), 'cliente sin mayúsculas ni tildes');
select t.eq((select count(*) from search_sales('   ')), 0::bigint, 'vacío no devuelve nada');
select t.fails($$select * from search_sales('x', 0)$$, 'entre 1 y 500');
select t.fails($$select * from report_sales_by_supplier('2021-08-01', '2021-08-01')$$, 'Solo un administrador');
select t.fails($$select * from report_shifts('2021-08-01', '2021-08-01')$$, 'Solo un administrador');
select t.eq((select count(*) from catalog_review), 0::bigint, 'el cajero no ve la revisión del catálogo');
reset role;

-- Fechas fijas del pasado (como superusuario: solo para la prueba). Lima es UTC-5.
update sales set created_at = '2021-08-02 15:00+00' where id in ((select id from zs1), (select id from zs2), (select id from zs3));
insert into cash_shifts (opened_at, opened_by, opened_by_name, opening_float_cents, closed_at, closed_by, closed_by_name,
                         counted_cents, expected_cents, difference_cents, sales_count) values
  ('2021-08-02 13:00+00', '00000000-0000-0000-0000-00000000000c', 'Catorce Caja', 5000, '2021-08-02 22:00+00', '00000000-0000-0000-0000-00000000000c', 'Catorce Caja', 9800, 10000, -200, 3),
  ('2021-08-03 13:00+00', '00000000-0000-0000-0000-00000000000c', 'Catorce Caja', 5000, '2021-08-03 22:00+00', '00000000-0000-0000-0000-00000000000c', 'Catorce Caja', 7050, 7000, 50, 2),
  ('2021-08-03 13:30+00', '00000000-0000-0000-0000-00000000000a', 'Catorce Admin', 5000, '2021-08-04 04:00+00', '00000000-0000-0000-0000-00000000000a', 'Catorce Admin', 6000, 6000, 0, 1),
  ('2021-08-05 13:00+00', '00000000-0000-0000-0000-00000000000a', 'Catorce Admin', 5000, '2021-08-05 22:00+00', '00000000-0000-0000-0000-00000000000a', 'Catorce Admin', 4000, 5000, -1000, 1);

-- ── Reportes (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.eq((select string_agg(cashier || ':' || shifts || ':' || exact || ':' || short_cents || ':' || over_cents || ':' || net_cents, ',')
             from report_shifts('2021-08-02', '2021-08-03')),
            'Catorce Caja:2:0:200:50:-150,Catorce Admin:1:1:0:0:0', 'turnos por cajero, por día de cierre en Lima');
select t.eq((select count(*) from report_shifts('2021-08-04', '2021-08-04')), 0::bigint, 'el cierre de las 23:00 de Lima cuenta el día anterior');

select t.eq((select string_agg(supplier || ':' || products || ':' || trim_scale(quantity) || ':' || net_cents || ':' || coalesce(margin_cents::text, '-') || ':' || without_cost || ':' || share_pct, ','
                               order by supplier_id is null, net_cents desc)
             from report_sales_by_supplier('2021-08-02', '2021-08-02')),
            'Catorce Uno:2:3:2500:800:1:46.3,Catorce Dos:1:1:2000:500:0:37.0,Sin proveedor:1:3:900:600:0:16.7', 'ventas por proveedor');

select t.eq(pos_gs1_valid('9500000000006'), true, 'EAN-13 válido');
select t.eq(pos_gs1_valid('9500000000005'), false, 'EAN-13 con dígito mal');
select t.eq(pos_gs1_valid('INT-01'), null::boolean, 'código interno no se revisa');
update products set name = 'catorce  nandu cafe', barcode = '9500000000043' where id = (select id from zd);
insert into product_codes (code, product_id) values ('95000000000', (select id from zc)), ('9500000000029', (select id from zc));
select t.eq((select string_agg(name || ':' || array_to_string(issues, '+') || ':' || array_to_string(bad_codes, '+'), ',' order by name collate "C")
             from catalog_review where name ilike 'catorce%'),
            'Catorce B:sin-costo:,Catorce C:codigo:9500000000029,Catorce Ñandú Café:repetido:,catorce  nandu cafe:sin-categoria+codigo+repetido:9500000000043',
            'revisión del catálogo');
update products set active = false where id in ((select id from za), (select id from zb), (select id from zc), (select id from zd));
reset role;

