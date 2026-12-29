-- Pruebas de 0036 (bloques 193 y 195: quién registró cada producto, cuándo y por dónde). Corre después de 35.
-- Usa la dueña d0 («Dueña») y el admin a («Admin») de las pruebas anteriores.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos ──
select t.eq(has_function_privilege('anon', 'public.save_products_via(jsonb,text)', 'execute'), false, 'anon no guarda');
select t.eq(has_function_privilege('authenticated', 'public.save_products_via(jsonb,text)', 'execute'), true, 'authenticated sí');
select t.eq(has_function_privilege('anon', 'public.quick_register_product_via(jsonb)', 'execute'), false, 'anon no registra en la caja');
select t.eq(has_function_privilege('authenticated', 'public.pos_product_audit()', 'execute'), false, 'la función del trigger no se llama sola');
select t.eq(has_function_privilege('anon', 'public.pos_display_name(uuid)', 'execute'), false, 'anon no lee nombres');

-- ── La dueña registra por voz ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.fails($$select save_products_via('[]', 'magia')$$, 'Vía de registro inválida');
select t.eq(jsonb_array_length(save_products_via($$[
  {"id": null, "barcode": "T36-001", "name": "Gaseosa T36", "price_cents": 350, "unit": "und", "active": true, "min_stock": 0,
   "alt_barcodes": [], "wholesale": [], "combo": [], "stock": 5, "stock_note": "Stock inicial",
   "created_by": "00000000-0000-0000-0000-00000000000a", "created_via": "plantilla"}
]$$, 'voz')), 1, 'un id de vuelta');
select t.eq((select created_by_name || ':' || created_via from catalog_products where barcode = 'T36-001'), 'Dueña:voz',
            'quién sale de la sesión y la vía de la llamada (lo que mande la fila no cuenta)');
select t.eq((select edited_at is null and edited_by_name is null from catalog_products where barcode = 'T36-001'), true, 'recién creado: sin cambios');

-- save_products sin vía (clientes viejos): la persona igual queda; la vía, sin dato.
select save_products('[{"barcode": "T36-002", "name": "Sin vía", "price_cents": 100, "unit": "und", "active": true}]');
select t.eq((select created_by_name || ':' || coalesce(created_via, 'sin dato') from catalog_products where barcode = 'T36-002'), 'Dueña:sin dato', 'sin vía');

-- La vía es solo de esa transacción: no se pega a la siguiente.
select t.eq(coalesce(current_setting('facturo.via', true), ''), '', 'la vía no queda en la sesión');

-- Alta rápida en la caja.
select quick_register_product_via('{"barcode": "T36-003", "name": "Desde la caja", "price_cents": 200}');
select t.eq((select created_via from catalog_products where barcode = 'T36-003'), 'caja', 'la caja');
reset role;

-- ── El admin cambia la ficha: último cambio suyo; el alta sigue siendo de la dueña ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = 'T36-001'), 'barcode', 'T36-001', 'name', 'Gaseosa T36 500 ml', 'price_cents', 380,
  'unit', 'und', 'active', true, 'min_stock', 0, 'alt_barcodes', '[]'::jsonb, 'wholesale', '[]'::jsonb, 'combo', '[]'::jsonb)));
select t.eq((select created_by_name || ':' || created_via || ':' || edited_by_name from catalog_products where barcode = 'T36-001'),
            'Dueña:voz:Admin', 'alta de la dueña, cambio del admin');
select t.eq((select edited_at is not null from catalog_products where barcode = 'T36-001'), true, 'con fecha');
reset role;

-- Nadie puede reescribir el alta, ni siquiera con un update directo del dueño de la base.
update products set created_by = null, created_via = 'formulario', created_at = '2000-01-01' where barcode = 'T36-001';
select t.eq((select created_by_name || ':' || created_via || ':' || (created_at > '2001-01-01') from catalog_products where barcode = 'T36-001'),
            'Dueña:voz:true', 'el alta no se cambia');

-- Mover stock no es cambiar la ficha.
create temp table t36_antes as select edited_at, edited_by from products where barcode = 'T36-001';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
select pos_move_stock((select id from products where barcode = 'T36-001'), 'purchase', 3, null, 'Ingreso T36');
select t.eq((select p.edited_at = a.edited_at and p.edited_by = a.edited_by from products p, t36_antes a where p.barcode = 'T36-001'), true,
            'un ingreso de stock no cuenta como cambio de la ficha');
select t.eq((select stock from products where barcode = 'T36-001'), 8.000, 'el stock sí se movió');

-- Los productos de antes quedan sin dato: no se inventa nada.
select t.eq((select count(*) from products where barcode not like 'T36-%' and created_via is not null), 0::bigint, 'los de antes, sin vía');
