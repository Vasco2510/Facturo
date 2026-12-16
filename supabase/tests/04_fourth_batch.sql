-- Pruebas de 0005 (códigos extra y bitácora de actividad). Corre después de 03.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Códigos extra (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into product_codes (code, product_id) values ('7750001112223', (select id from products where barcode = '2000000000015'));
select t.fails(format($$insert into product_codes (code, product_id) values ('2000000000022', %L)$$, (select id from products where barcode = '2000000000015')), 'ya es de "Azúcar');
select t.fails(format($$insert into product_codes (code, product_id) values ('7750001112223', %L)$$, (select id from products where barcode = '2000000000022')), 'duplicate key');
select t.fails($$update products set barcode = '7750001112223' where barcode = '2000000000022'$$, 'ya es de "Arroz');
select t.fails(format($$insert into product_codes (code, product_id) values ('con espacio', %L)$$, (select id from products where barcode = '2000000000015')), 'check');
insert into product_codes (code, product_id)
  select 'X' || g, (select id from products where barcode = '2000000000015') from generate_series(1, 4) g;
select t.fails(format($$insert into product_codes (code, product_id) values ('X5', %L)$$, (select id from products where barcode = '2000000000015')), 'Como máximo 5');
delete from product_codes where code like 'X%';
select t.eq((select name from find_product_by_code('7750001112223')), 'Arroz extra 1 kg', 'encuentra por código extra');
select t.eq((select name from find_product_by_code('2000000000015')), 'Arroz extra 1 kg', 'encuentra por código principal');
select t.eq((select count(*) from find_product_by_code('no-existe')), 0::bigint, 'código desconocido');
-- Un producto inactivo no se encuentra por su código extra; otro activo con ese código como principal gana.
insert into product_codes (code, product_id) values ('7750009998887', (select id from products where barcode = '2000000000039'));
update products set active = false where barcode = '2000000000039';
select t.eq((select count(*) from find_product_by_code('7750009998887')), 0::bigint, 'inactivo no aparece');
update products set active = true where barcode = '2000000000039';
-- Pasar un código extra a principal lo quita de los extra.
update products set barcode = '7750009998887' where barcode = '2000000000039';
select t.eq((select count(*) from product_codes where code = '7750009998887'), 0::bigint, 'el extra pasó a principal');
update products set barcode = '2000000000039' where barcode = '7750009998887';
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails(format($$insert into product_codes (code, product_id) values ('7750005556667', %L)$$, (select id from products where barcode = '2000000000015')), 'row-level security');
select t.eq((select count(*) from product_codes), 1::bigint, 'el cajero ve los códigos');
select t.eq((select name from find_product_by_code('7750001112223')), 'Arroz extra 1 kg', 'el cajero escanea el código extra');
select t.eq((select count(*) from activity), 0::bigint, 'el cajero no ve la bitácora');
select t.eq((select count(*) from activity_log), 0::bigint, 'el cajero no ve las anotaciones');
select t.fails($$select log_activity('Restauró un respaldo')$$, 'Solo un administrador');
select t.fails($$insert into activity_log (kind, detail) values ('respaldo', 'falso')$$, 'permission denied');
select t.fails($$select pos_log('respaldo', 'falso')$$, 'permission denied');
reset role;

-- ── Bitácora (admin) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update products set name = 'Arroz extra 1 kg (bolsa)', min_stock = 12 where barcode = '2000000000015';
update products set price_cents = 500 where barcode = '2000000000022';
select add_stock_movement((select id from products where barcode = '2000000000022'), 'adjustment', -2, 'roto');
update settings set business_name = 'Bodega Prueba', ticket_footer = 'Vuelva pronto';
select set_admin_pin('9876');
update promotions set active = false where kind = 'nxm';
select log_activity('Restauró un respaldo: 11 productos y 3 ventas');
select t.fails($$select log_activity('  ')$$, 'Describe');
select t.eq((select count(*) from activity where kind = 'producto' and detail = 'Arroz extra 1 kg (bolsa): nombre "Arroz extra 1 kg" → "Arroz extra 1 kg (bolsa)" · stock mínimo: 12.000'), 1::bigint, 'edición de producto');
select t.eq((select count(*) from activity where kind = 'producto' and detail like 'Arroz extra 1 kg%: código extra 7750001112223'), 1::bigint, 'código extra anotado');
select t.eq((select count(*) from activity where kind = 'producto' and detail like '%desactivado%'), 1::bigint, 'desactivación anotada');
select t.eq((select count(*) from activity where kind = 'precio' and detail like 'Azúcar rubia 1 kg: % → S/ 5.00'), 1::bigint, 'cambio de precio');
select t.eq((select count(*) from activity where kind = 'stock' and detail like 'Ajuste -2 de Azúcar rubia 1 kg (queda %) · roto'), 1::bigint, 'ajuste de stock');
select t.eq((select count(*) from activity where kind = 'stock' and detail like 'Ingreso +40 de Arroz%Carga inicial de ejemplo'), 1::bigint, 'carga inicial');
select t.eq((select count(*) from activity where kind = 'configuracion' and detail = 'Cambió: nombre del negocio, pie del ticket'), 1::bigint, 'configuración');
select t.eq((select count(*) from activity where kind = 'seguridad' and detail = 'Cambió el PIN de Admin'), 1::bigint, 'cambio de PIN');
select t.eq((select count(*) from activity where kind = 'promocion' and detail like 'Promoción de %: desactivada'), 1::bigint, 'promoción desactivada');
select t.eq((select count(*) from activity where kind = 'promocion' and detail like 'Creó "Lleva 3, paga 2" para %'), 1::bigint, 'promoción creada');
select t.eq((select count(*) from activity where kind = 'respaldo' and user_name = 'Admin'), 1::bigint, 'restauración anotada por el admin');
select t.eq((select count(*) from activity where kind = 'anulacion') > 0, true, 'anulaciones de las pruebas anteriores');
select t.eq((select count(*) from activity where kind = 'devolucion') > 0, true, 'devoluciones de las pruebas anteriores');
select t.eq((select count(*) from activity where kind = 'descuento' and detail like '%golpeado%'), 1::bigint, 'descuento manual');
select t.eq((select count(*) from activity where kind = 'descuento' and detail like '%Promo:%'), 0::bigint, 'las promociones no son descuentos manuales');
select t.eq((select count(*) from activity where kind = 'turno') > 0, true, 'turnos');
select t.eq((select count(*) from activity where kind = 'producto' and user_name = 'Sistema' and detail like 'Creó %'), 11::bigint, 'altas del seed sin usuario');
select t.eq((select count(*) from activity where at is null), 0::bigint, 'todas con fecha');
reset role;

