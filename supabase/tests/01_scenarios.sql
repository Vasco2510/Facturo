-- Pruebas de las funciones y de RLS. Se corren con supabase/tests/run_local.sh (Postgres local, sin Supabase).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create schema t;
grant usage on schema t to authenticated;
-- Ejecuta SQL y exige que falle con un mensaje que contenga el patrón.
create function t.fails(p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'NO FALLÓ: %', p_sql;
exception when others then
  if sqlerrm like 'NO FALLÓ%' or sqlerrm not ilike '%' || p_pattern || '%' then
    raise exception 'Esperaba "%" y obtuve "%" en: %', p_pattern, sqlerrm, p_sql;
  end if;
end $$;
create function t.eq(p_got anyelement, p_want anyelement, p_what text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception '%: obtuve %, esperaba %', p_what, p_got, p_want; end if;
end $$;
grant execute on all functions in schema t to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@tienda.test'),
  ('00000000-0000-0000-0000-00000000000c', 'caja@tienda.test');
update profiles set role = 'admin', display_name = 'Admin' where id = '00000000-0000-0000-0000-00000000000a';
update profiles set display_name = 'Caja 1' where id = '00000000-0000-0000-0000-00000000000c';
update settings set allow_negative_stock = false;
-- Las pruebas de antes de 0038 corren con el acceso abierto apagado (como era); 38_acceso_abierto lo prende.
update settings set open_access = false;

-- ── Admin: PIN y stock ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select set_admin_pin('4321');
select t.fails($$select set_admin_pin('12')$$, '4 a 8 dígitos');
select add_stock_movement((select id from products where barcode = '2000000000015'), 'purchase', 10, 'Factura 001');
select t.eq((select stock from products where barcode = '2000000000015'), 50.000, 'ingreso suma stock');
select t.fails($$update products set stock = 999 where barcode = '2000000000015'$$, 'solo cambia con movimientos');
select t.fails($$insert into products (barcode, name, price_cents, stock) values ('X1', 'Nuevo', 100, 5)$$, 'stock inicial');
update products set price_cents = 500 where barcode = '2000000000015';
select t.eq((select count(*) from price_changes), 1::bigint, 'cambio de precio registrado');
select t.fails($$select add_stock_movement((select id from products where barcode = '2000000000015'), 'adjustment', -1, '')$$, 'motivo del ajuste');
reset role;

-- ── Cajero ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.fails($$select add_stock_movement((select id from products limit 1), 'purchase', 1)$$, 'Solo un administrador');
update products set price_cents = 1 where barcode = '2000000000015'; -- RLS: 0 filas, sin error
select t.eq((select price_cents from products where barcode = '2000000000015'), 500, 'el cajero no cambia precios');
update profiles set role = 'admin' where id = auth.uid(); -- RLS: 0 filas
select t.eq(app_role(), 'cajero'::user_role, 'el cajero sigue siendo cajero');
select t.fails($$select * from admin_secrets$$, 'permission denied');
select t.eq((select count(*) from price_changes), 0::bigint, 'el cajero no ve el historial de precios');

-- Venta simple: 2 arroz (500) + 1 azúcar (420) = 1420, efectivo con vuelto.
create temp table s1 as select * from register_sale(
  jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 1),
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1),
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 1)),
  '[{"method": "efectivo", "amount_cents": 1420, "received_cents": 2000, "change_cents": 580}]',
  '{"doc_type": "DNI", "doc_number": "12345678"}');
select t.eq((select total_cents from s1), 1420, 'total');
select t.eq((select subtotal_cents + tax_cents from s1), 1420, 'IGV + base = total');
select t.eq((select cashier_name from s1), 'Caja 1', 'nombre del cajero');
select t.eq((select count(*) from sale_items where sale_id = (select id from s1)), 2::bigint, 'líneas juntadas');
select t.eq((select stock from products where barcode = '2000000000015'), 48.000, 'stock descontado');

-- Errores de la venta
select t.fails($$select register_sale('[]', '[{"method":"yape","amount_cents":1}]')$$, 'vacío');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":1}]')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1))), 'no cubren');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":420}]', '{"doc_type":"DNI","doc_number":"123"}')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1))), '8 dígitos');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":420}]', '{"doc_type":"RUC","doc_number":"20123456789"}')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1))), 'RUC inválido');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":4200}]')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1.5))), 'unidades enteras');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":42000}]')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 100))), 'Stock insuficiente');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":378}]')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1, 'discount', jsonb_build_object('kind','percent','value',10,'reason','promo')))), 'PIN de administrador');

-- Venta con descuentos y PIN: 3 arroz (1500, −10% = 150) + 1 azúcar (420); venta −333. Total 1437.
create temp table s2 as select * from register_sale(
  jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 3, 'discount', jsonb_build_object('kind','percent','value',10,'reason','fecha próxima')),
    jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1)),
  '[{"method": "yape", "amount_cents": 1437, "reference": "123"}]', null,
  '{"kind": "amount", "value": 333, "reason": "cliente frecuente"}', '4321');
select t.eq((select total_cents from s2), 1437, 'total con descuentos');
select t.eq((select gross_cents from s2), 1920, 'bruto');
select t.eq((select discount_via_pin from s2), true, 'autorizado con PIN');
select t.eq((select discount_cents from sale_items where sale_id = (select id from s2) and line_no = 1), 150, 'descuento de línea');
select t.eq((select sum(paid_cents) from sale_item_paid((select id from s2)))::integer, 1437, 'lo pagado por línea suma el total');
select t.fails(format($$select register_sale(%L, '[{"method":"yape","amount_cents":1}]', null, '{"kind":"amount","value":99999,"reason":"error"}', '4321')$$, jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1))), 'mayor que el importe');

-- Devoluciones parciales: suman exactamente lo pagado.
select t.fails(format($$select return_items(%L, '[]', 'x', 'efectivo', '4321')$$, (select id from s2)), 'motivo');
select t.fails(format($$select return_items(%L, %L, 'roto', 'efectivo', '0000')$$, (select id from s2), jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 1))), 'PIN');
select return_items((select id from s2), jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 1)), 'roto', 'yape', '4321');
select t.fails(format($$select return_items(%L, %L, 'roto', 'efectivo', '4321')$$, (select id from s2), jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 3))), 'solo se pueden devolver 2');
select return_items((select id from s2), jsonb_build_array(
  jsonb_build_object('product_id', (select id from products where barcode = '2000000000015'), 'quantity', 2),
  jsonb_build_object('product_id', (select id from products where barcode = '2000000000022'), 'quantity', 1)), 'roto', 'yape', '4321');
select t.eq((select sum(refund_cents) from sale_returns where sale_id = (select id from s2))::integer, 1437, 'devoluciones = pagado');
select t.eq((select stock from products where barcode = '2000000000015'), 48.000, 'stock vuelve con la devolución');

-- Anulación de s1: devuelve stock y no deja anular dos veces.
select t.fails(format($$select void_sale(%L, 'error de cobro')$$, (select id from s1)), 'PIN');
select void_sale((select id from s1), 'error de cobro', '4321');
select t.eq((select stock from products where barcode = '2000000000015'), 50.000, 'anular devuelve stock');
select t.eq((select count(*) from stock_movements where type = 'void'), 2::bigint, 'movimientos de anulación');
select t.fails(format($$select void_sale(%L, 'otra vez', '4321')$$, (select id from s1)), 'ya estaba anulada');

-- Cierre del día
select t.eq((select voided_count from daily_sales), 1::bigint, 'anuladas en el cierre');
select t.eq((select discount_cents from daily_sales)::integer, 483, 'descuentos en el cierre');
select t.eq((select net_cents from daily_payments where method = 'yape')::integer, 0, 'yape neto tras devolver todo');

-- Escritura directa prohibida
select t.fails($$insert into sales (cashier_id, subtotal_cents, tax_cents, total_cents) values (auth.uid(), 0, 0, 0)$$, 'permission denied');
select t.fails($$update sales set total_cents = 0$$, 'permission denied');
select t.fails($$select pos_move_stock((select id from products limit 1), 'sale', -1, null, 'x')$$, 'permission denied');
select t.fails($$insert into storage.objects (bucket_id, name) values ('branding', 'logo.png')$$, 'row-level security');
reset role;

-- Sin perfil (usuario anónimo o ajeno)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ff', false);
set role authenticated;
select t.eq((select count(*) from products), 0::bigint, 'sin perfil no ve productos');
select t.fails($$select register_sale('[{"product_id":"00000000-0000-0000-0000-000000000000","quantity":1}]', '[{"method":"yape","amount_cents":1}]')$$, 'sin perfil');
reset role;

-- Admin sí sube el logo y no puede quitarse el último rol de admin
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into storage.objects (bucket_id, name) values ('branding', 'logo.png');
select t.fails($$update profiles set role = 'cajero' where id = auth.uid()$$, 'al menos un administrador');
reset role;

