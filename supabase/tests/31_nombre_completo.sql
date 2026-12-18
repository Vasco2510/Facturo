-- Pruebas de 0032 (bloque 154b: nombre completo en todas partes). Corre después de 30. Usa la dueña d0 de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.product_label(products)', 'execute'), false, 'anon no arma nombres');
select t.eq(has_function_privilege('authenticated', 'public.product_label(products)', 'execute'), true, 'authenticated sí');
select t.eq(has_function_privilege('anon', 'public.register_sale(jsonb,jsonb,jsonb,jsonb,text)', 'execute'), false, 'anon sigue sin vender');
select t.eq(has_function_privilege('authenticated', 'public.register_sale(jsonb,jsonb,jsonb,jsonb,text)', 'execute'), true, 'authenticated sí vende');

-- ── La función pura (mismas reglas que productLabel de la app) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products($$[
  {"id": null, "barcode": "T31-COLA", "name": "Gaseosa", "price_cents": 250, "unit": "und", "active": true, "min_stock": 0, "stock": 10, "brand": "Inca Kola", "content": "500 ml"},
  {"id": null, "barcode": "T31-VIEJO", "name": "Gaseosa Inca Kola 500 ml", "price_cents": 250, "unit": "und", "active": true, "min_stock": 0, "stock": 10, "brand": "inca kola", "content": "500 ML"},
  {"id": null, "barcode": "T31-PURO", "name": "Galleta T31", "price_cents": 100, "unit": "und", "active": true, "min_stock": 0, "stock": 10},
  {"id": null, "barcode": "T31-TILDE", "name": "Aceite Primor", "price_cents": 900, "unit": "und", "active": true, "min_stock": 0, "stock": 10, "brand": "PRIMOR", "content": "1 L"}
]$$::jsonb);
select t.eq((select product_label(p) from products p where barcode = 'T31-COLA'), 'Gaseosa Inca Kola 500 ml', 'nombre + marca + contenido');
select t.eq((select product_label(p) from products p where barcode = 'T31-VIEJO'), 'Gaseosa Inca Kola 500 ml', 'no repite lo que el nombre ya dice');
select t.eq((select product_label(p) from products p where barcode = 'T31-PURO'), 'Galleta T31', 'sin ficha queda el nombre');
select t.eq((select product_label(p) from products p where barcode = 'T31-TILDE'), 'Aceite Primor 1 L', 'marca ya incluida sin importar mayúsculas');

-- ── La venta guarda el nombre completo (snapshot) ──
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T31-COLA'), 'quantity', 2),
                    jsonb_build_object('product_id', (select id from products where barcode = 'T31-VIEJO'), 'quantity', 1),
                    jsonb_build_object('product_id', (select id from products where barcode = 'T31-PURO'), 'quantity', 1)),
  '[{"method": "efectivo", "amount_cents": 850}]');
select t.eq((select name from sale_items where product_id = (select id from products where barcode = 'T31-COLA') order by sale_id desc limit 1), 'Gaseosa Inca Kola 500 ml', 'sale_items guarda el nombre completo');
select t.eq((select name from sale_items where product_id = (select id from products where barcode = 'T31-VIEJO') order by sale_id desc limit 1), 'Gaseosa Inca Kola 500 ml', 'sin duplicar en un producto viejo');
select t.eq((select name from sale_items where product_id = (select id from products where barcode = 'T31-PURO') order by sale_id desc limit 1), 'Galleta T31', 'sin ficha, el nombre de siempre');
reset role;

