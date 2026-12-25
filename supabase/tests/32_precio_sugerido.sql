-- Pruebas de 0033 (bloque 156: precio sugerido desde el costo). Corre después de 31. Usa la dueña d0 y Vanesa b1 (vendedora) de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.apply_suggested_prices(jsonb,text)', 'execute'), false, 'anon no pone precios');
select t.eq(has_function_privilege('authenticated', 'public.apply_suggested_prices(jsonb,text)', 'execute'), true, 'authenticated sí llama (la función pide la casilla)');
select t.eq(has_function_privilege('anon', 'public.pos_pricing_problem(jsonb)', 'execute'), false, 'anon no valida márgenes');
select t.eq(has_function_privilege('authenticated', 'public.pos_pricing_problem(jsonb)', 'execute'), true, 'authenticated sí');
select t.eq(has_function_privilege('anon', 'public.save_settings(jsonb,text,timestamp with time zone)', 'execute'), false, 'anon sigue sin guardar la configuración');

-- ── La función pura (mismas reglas que pricingProblem de la app) ──
select t.eq(pos_pricing_problem('{}'), null::text, 'vacío = fábrica');
select t.eq(pos_pricing_problem('{"defaultPct": 30, "byCategory": {"bebidas": 45.5}, "endings": [0, 50, 90]}'), null::text, 'una configuración completa vale');
select t.eq(pos_pricing_problem('{"defaultPct": 0}'), 'El margen general debe estar entre 0 y 500 %, con hasta un decimal', 'margen en cero');
select t.eq(pos_pricing_problem('{"defaultPct": 501}'), 'El margen general debe estar entre 0 y 500 %, con hasta un decimal', 'margen enorme');
select t.eq(pos_pricing_problem('{"defaultPct": 10.25}'), 'El margen general debe estar entre 0 y 500 %, con hasta un decimal', 'dos decimales');
select t.eq(pos_pricing_problem('{"byCategory": {"aceites": 0}}'), 'El margen de aceites debe estar entre 0 y 500 %, con hasta un decimal', 'margen de categoría en cero');
select t.eq(pos_pricing_problem('{"byCategory": {" ": 20}}'), 'Hay un margen sin categoría', 'categoría vacía');
select t.eq(pos_pricing_problem('{"endings": []}'), 'Las terminaciones son de 1 a 10 números distintos entre 0 y 99 céntimos', 'sin terminaciones');
select t.eq(pos_pricing_problem('{"endings": [10, 10]}'), 'Las terminaciones son de 1 a 10 números distintos entre 0 y 99 céntimos', 'repetidas');
select t.eq(pos_pricing_problem('{"endings": [100]}'), 'Las terminaciones son de 1 a 10 números distintos entre 0 y 99 céntimos', 'fuera de rango');
select t.eq(pos_pricing_problem('{"otra": 1}'), 'Dato desconocido en los márgenes: otra', 'dato desconocido');

-- ── Guardar los márgenes en la configuración (y la bitácora) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select pricing from settings), '{}'::jsonb, 'de fábrica');
select save_settings('{"business": {"pricing": {"defaultPct": 30, "byCategory": {"abarrotes": 20}, "endings": [10, 50, 90]}}}');
select t.eq((select pricing -> 'byCategory' ->> 'abarrotes' from settings), '20', 'margen por categoría guardado');
select t.eq((select count(*) from activity_log where kind = 'configuracion' and detail like '%márgenes y terminaciones de precios%'), 1::bigint, 'queda en la bitácora');
select t.fails($$select save_settings('{"business": {"pricing": {"defaultPct": 900}}}')$$, 'El margen general debe estar entre 0 y 500');
select t.eq((select pricing ->> 'defaultPct' from settings), '30', 'lo inválido no cambia nada');
reset role;
select t.fails($$update settings set pricing = '{"endings": [500]}'$$, 'settings_pricing_ok');

-- ── Precio sugerido en lote: también a productos inactivos con precio 0 ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products($$[
  {"id": null, "barcode": "T32-ARROZ", "name": "Arroz T32", "price_cents": 0, "unit": "und", "active": false, "min_stock": 0, "stock": 0, "cost_cents": 300},
  {"id": null, "barcode": "T32-SAL", "name": "Sal T32", "price_cents": 0, "unit": "und", "active": false, "min_stock": 0, "stock": 0},
  {"id": null, "barcode": "T32-GAS", "name": "Gaseosa T32", "price_cents": 220, "unit": "und", "active": true, "min_stock": 0, "stock": 0, "cost_cents": 200}
]$$::jsonb);
select t.eq((select active from products where barcode = 'T32-ARROZ'), false, 'el producto de la plantilla nace inactivo');
select t.eq(apply_suggested_prices(jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = 'T32-ARROZ'), 'price_cents', 390),
    jsonb_build_object('product_id', (select id from products where barcode = 'T32-GAS'), 'price_cents', 250)),
  'Precio sugerido desde el costo (todos los productos, sin precio o con margen bajo, margen 30 %, terminaciones .10, .50, .90): 2 productos'), 2, 'cambia los dos');
select t.eq((select price_cents || ':' || active from products where barcode = 'T32-ARROZ'), '390:false', 'el inactivo recibe precio y sigue inactivo');
select t.eq((select price_cents from products where barcode = 'T32-GAS'), 250, 'el de margen bajo sube');
select t.eq((select old_price_cents || '>' || new_price_cents from price_changes where product_id = (select id from products where barcode = 'T32-ARROZ')), '0>390', 'queda en el historial de precios');
select t.eq((select count(*) from activity_log where kind = 'producto' and detail like 'Precio sugerido desde el costo (todos los productos%2 productos'), 1::bigint, 'queda en la bitácora');
select t.eq((select price_cents from products where barcode = 'T32-SAL'), 0, 'sin costo no se toca');

-- Todo o nada y revisiones.
select t.fails($$select apply_suggested_prices('[]')$$, 'No hay precios para cambiar');
select t.fails($$select apply_suggested_prices('[{"product_id": "00000000-0000-0000-0000-000000000999", "price_cents": 100}]')$$, 'Producto no encontrado');
select t.fails($$select apply_suggested_prices(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T32-SAL'), 'price_cents', 5)))$$, 'cero o negativo');
select t.fails($$select apply_suggested_prices(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T32-SAL'), 'price_cents', 120.5)))$$, 'Precio inválido');
select t.fails($$select apply_suggested_prices(jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = 'T32-SAL'), 'price_cents', 150),
    jsonb_build_object('product_id', (select id from products where barcode = 'T32-SAL'), 'price_cents', 160)))$$, 'repetido');
select t.eq((select price_cents from products where barcode = 'T32-SAL'), 0, 'un rechazo no cambia nada');
reset role;
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 6, 240 from products where barcode = 'T32-GAS';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.fails($$select apply_suggested_prices(jsonb_build_array(
    jsonb_build_object('product_id', (select id from products where barcode = 'T32-SAL'), 'price_cents', 150),
    jsonb_build_object('product_id', (select id from products where barcode = 'T32-GAS'), 'price_cents', 230)))$$, 'precio por mayor');
select t.eq((select price_cents from products where barcode = 'T32-GAS'), 250, 'si uno falla, ninguno cambia');
reset role;

-- ── Quien no tiene «Cambiar precios» no puede ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.fails($$select apply_suggested_prices(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T32-SAL'), 'price_cents', 150)))$$, 'No tienes permiso para cambiar precios en lote');
reset role;
