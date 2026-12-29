-- Pruebas de 0025 (bloque 175: limpieza de la prueba contra el proyecto real). Corre después de 23.
-- Usuarios de antes: la dueña d0 y Beto vendedor (d3, sin «Ver y editar productos»).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq(has_function_privilege('anon', 'public.purge_test_product(uuid)', 'execute'), false, 'anon no purga');
select t.eq(has_function_privilege('authenticated', 'public.purge_test_product(uuid)', 'execute'), true, 'authenticated sí (con permiso)');

-- La dueña arma dos productos de prueba y uno de verdad, y vende, devuelve y anula.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products('[{"barcode": "zz-prueba-p1", "name": "zz-prueba-Uno", "price_cents": 500, "unit": "und", "stock": 10},
                       {"barcode": "zz-prueba-p2", "name": "zz-prueba-Dos", "price_cents": 300, "unit": "und", "stock": 5},
                       {"barcode": "T24-REAL", "name": "Producto de verdad T24", "price_cents": 200, "unit": "und", "stock": 5}]');
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'zz-prueba-p1'), 'quantity', 2)),
  '[{"method": "efectivo", "amount_cents": 1000}]') ;
select return_items((select id from sales order by number desc limit 1),
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'zz-prueba-p1'), 'quantity', 1)), 'prueba', 'efectivo');
select void_sale((select id from sales order by number desc limit 1), 'prueba de limpieza');
-- Una venta mezclada con un producto de verdad.
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'zz-prueba-p2'), 'quantity', 1),
                    jsonb_build_object('product_id', (select id from products where barcode = 'T24-REAL'), 'quantity', 1)),
  '[{"method": "efectivo", "amount_cents": 500}]');

-- Un producto de verdad nunca se purga; uno de prueba en una venta mezclada tampoco.
select t.fails($$select purge_test_product((select id from products where barcode = 'T24-REAL'))$$, 'Solo se borran productos de prueba');
select t.fails($$select purge_test_product((select id from products where barcode = 'zz-prueba-p2'))$$, 'mezcla este producto de prueba');
reset role;
select t.eq((select count(*) from products where barcode = 'zz-prueba-p2'), 1::bigint, 'el rechazado sigue ahí');

-- El vendedor no puede.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select purge_test_product((select id from products where barcode = 'zz-prueba-p1'))$$, 'No tienes permiso');
reset role;

-- La dueña purga el producto con su venta anulada, su devolución y sus movimientos.
select count(*) as ventas_antes from sales \gset
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select purge_test_product((select id from products where barcode = 'zz-prueba-p1'));
reset role;
select t.eq((select count(*) from products where barcode = 'zz-prueba-p1'), 0::bigint, 'producto purgado');
select t.eq((select count(*) from sales), :ventas_antes::bigint - 1, 'se fue su venta (y solo esa)');
select t.eq((select count(*) from stock_movements where note like '%zz-prueba-Uno%'), 0::bigint, 'sin movimientos');
select t.eq((select count(*) from sale_returns where reason = 'prueba'), 0::bigint, 'sin devoluciones');
select t.eq((select stock from products where barcode = 'T24-REAL'), 4.000, 'el producto de verdad no se tocó');
