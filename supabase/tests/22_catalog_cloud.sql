-- Pruebas de 0023 (bloque 174: lo que usa SupabaseRepository para el catálogo y la configuración). Corre después de 21.
-- Usuarios de antes: la dueña d0, el admin 'a' y Beto vendedor (d3, activo, sin «Ver y editar productos»).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.save_products(jsonb)', 'execute'), false, 'anon no guarda productos');
select t.eq(has_function_privilege('authenticated', 'public.save_products(jsonb)', 'execute'), true, 'authenticated sí');
select t.eq(has_function_privilege('anon', 'public.team_names()', 'execute'), false, 'anon no ve nombres');
select t.eq(has_function_privilege('anon', 'public.save_settings(jsonb,text,timestamptz)', 'execute'), false, 'anon no guarda la configuración');
select t.eq(has_function_privilege('anon', 'public.delete_test_product(uuid)', 'execute'), false, 'anon no borra');
select t.eq(has_table_privilege('anon', 'public.catalog_products', 'select'), false, 'anon no lee el catálogo');

-- ── La dueña crea productos con todas sus partes ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq(jsonb_array_length(save_products($$[
  {"id": null, "barcode": "T22-001", "name": "Gaseosa T22", "price_cents": 350, "cost_cents": 250, "unit": "und",
   "active": true, "category": "Bebidas", "plu": null, "min_stock": 2, "supplier_id": null,
   "alt_barcodes": ["T22-001B", "T22-001C"], "wholesale": [{"min_qty": 12, "price_cents": 300}, {"min_qty": 6, "price_cents": 320}],
   "combo": [], "stock": 10, "stock_note": "Stock inicial"}
]$$::jsonb)), 1, 'un id de vuelta');
select t.eq((select stock from catalog_products where barcode = 'T22-001'), 10.000, 'stock inicial');
select t.eq((select alt_barcodes from catalog_products where barcode = 'T22-001'), array['T22-001B', 'T22-001C'], 'códigos extra en orden');
select t.eq((select wholesale from catalog_products where barcode = 'T22-001'),
            '[{"min_qty": 6, "price_cents": 320}, {"min_qty": 12, "price_cents": 300}]'::jsonb, 'precios por mayor de menor a mayor');
select t.eq((select category || ':' || min_stock::text || ':' || cost_cents from catalog_products where barcode = 'T22-001'), 'Bebidas:2.000:250', 'campos');
select t.eq((select note from stock_movements where product_id = (select id from products where barcode = 'T22-001')), 'Stock inicial', 'el stock queda como ingreso');
select t.eq((select count(*) from find_product_by_code('T22-001C')), 1::bigint, 'se encuentra por un código extra');

-- Edición: baja el precio y cambia los precios por mayor juntos (primero se quitan los de antes), quita un código.
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = 'T22-001'), 'barcode', 'T22-001', 'name', 'Gaseosa T22 500 ml', 'price_cents', 300,
  'cost_cents', 250, 'unit', 'und', 'active', true, 'category', 'Bebidas', 'plu', null, 'min_stock', 2, 'supplier_id', null,
  'alt_barcodes', '["T22-001C"]'::jsonb, 'wholesale', '[{"min_qty": 6, "price_cents": 280}]'::jsonb, 'combo', '[]'::jsonb, 'stock', 99)));
select t.eq((select name || ':' || price_cents || ':' || stock::text from catalog_products where barcode = 'T22-001'),
            'Gaseosa T22 500 ml:300:10.000', 'editado; el stock no cambia al editar');
select t.eq((select alt_barcodes from catalog_products where barcode = 'T22-001'), array['T22-001C'], 'quitó un código');
select t.eq((select wholesale from catalog_products where barcode = 'T22-001'), '[{"min_qty": 6, "price_cents": 280}]'::jsonb, 'precios por mayor reemplazados');
select t.eq((select old_price_cents || '→' || new_price_cents from price_changes where product_id = (select id from products where barcode = 'T22-001')),
            '350→300', 'cambio de precio en el historial');

-- Un código de otro producto se rechaza.
select t.fails($$select save_products('[{"barcode": "T22-002", "name": "Otro", "price_cents": 100, "unit": "und", "alt_barcodes": ["T22-001C"]}]')$$, 'ya es de');
-- Varios a la vez: todo o nada, y el error dice cuál.
select t.fails($$select save_products('[{"barcode": "T22-003", "name": "Bien", "price_cents": 100, "unit": "und"},
                                        {"barcode": "T22-004", "name": "", "price_cents": 100, "unit": "und"}]')$$, 'Producto 2 (T22-004): El código y el nombre son obligatorios');
select t.eq((select count(*) from products where barcode = 'T22-003'), 0::bigint, 'no quedó ninguno');

-- Combo: dos partes y el combo.
select save_products('[{"barcode": "T22-P1", "name": "Pan T22", "price_cents": 50, "unit": "und", "stock": 20},
                       {"barcode": "T22-P2", "name": "Queso T22", "price_cents": 200, "unit": "und", "stock": 3}]');
select save_products(jsonb_build_array(jsonb_build_object('barcode', 'T22-C', 'name', 'Desayuno T22', 'price_cents', 400, 'unit', 'und',
  'combo', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T22-P1'), 'quantity', 2),
                             jsonb_build_object('product_id', (select id from products where barcode = 'T22-P2'), 'quantity', 1)))));
select t.eq((select jsonb_array_length(combo) from catalog_products where barcode = 'T22-C'), 2, 'combo con dos partes');
select t.eq(pos_available((select id from products where barcode = 'T22-C')), 3::numeric, 'alcanzan 3 combos');
select t.fails($$select save_products('[{"barcode": "T22-C2", "name": "Combo con stock", "price_cents": 100, "unit": "und", "stock": 2,
  "combo": [{"product_id": "00000000-0000-0000-0000-000000000001", "quantity": 1}]}]')$$, 'no lleva stock propio');
-- Deja de ser combo.
select save_products(jsonb_build_array(jsonb_build_object('id', (select id from products where barcode = 'T22-C'), 'barcode', 'T22-C',
  'name', 'Desayuno T22', 'price_cents', 400, 'unit', 'und', 'combo', '[]'::jsonb)));
select t.eq((select combo from catalog_products where barcode = 'T22-C'), '[]'::jsonb, 'ya no es combo');

-- Nombres del personal.
select t.eq((select display_name from team_names() where id = '00000000-0000-0000-0000-0000000000d0'), 'Dueña', 'la dueña ve los nombres');
reset role;

-- ── Beto (vendedor) lee el catálogo y los nombres, pero no crea productos ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select count(*) from catalog_products where barcode like 'T22-%') >= 4, true, 'el vendedor ve el catálogo');
select t.eq((select count(*) from team_names()) >= 2, true, 'el vendedor ve los nombres del equipo');
select t.fails($$select save_products('[{"barcode": "T22-V", "name": "Del vendedor", "price_cents": 100, "unit": "und"}]')$$, 'permiso');
select t.fails($$select save_settings('{"business": {"business_name": "Otro"}}')$$, 'No tienes permiso');
select t.fails($$select delete_test_product((select id from products where barcode = 'T22-001'))$$, 'No tienes permiso');
reset role;

-- ── Configuración: negocio, apariencia (con versión) y teclas rápidas en una llamada ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_settings(jsonb_build_object(
  'business', jsonb_build_object('business_name', 'Bodega T22', 'ruc', '', 'address', 'Av. Siempre Viva 123', 'phone', '',
                                 'daily_goal_cents', 50000, 'min_margin_pct', 12.5),
  'appearance', jsonb_build_object('colorMode', 'oscuro'),
  'quick_keys', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T22-P1'), 'label', 'Pan'))));
select t.eq((select business_name || ':' || address || ':' || daily_goal_cents || ':' || min_margin_pct::text || ':' || color_mode from settings),
            'Bodega T22:Av. Siempre Viva 123:50000:12.5:oscuro', 'todo guardado');
select t.eq((select reason from appearance_versions order by seq desc limit 1), 'guardado', 'la apariencia dejó su versión');
select t.eq((select label from quick_keys where position = 1), 'Pan', 'tecla rápida');
select t.fails($$select save_settings('{"business": {"ruc": "123"}}')$$, 'RUC inválido');
select t.fails($$select save_settings('{"business": {"business_name": "  "}}')$$, 'obligatorio');
select t.fails($$select save_settings('{"appearance": {"colorMode": "violeta"}}')$$, 'Modo desconocido');
-- Restaurada: el motivo llega a la versión.
select save_settings('{"appearance": {"colorMode": "claro"}}', 'restaurada', '2026-12-01T10:00:00Z');
select t.eq((select reason || ':' || (restored_from is not null) from appearance_versions order by seq desc limit 1), 'restaurada:true', 'versión restaurada');
reset role;
-- Las mismas teclas no se reescriben (no queda otra nota).
select count(*) as notas_teclas from activity_log where detail = 'Cambió: teclas rápidas' \gset
set role authenticated;
select save_settings(jsonb_build_object('quick_keys',
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T22-P1'), 'label', 'Pan'))));
reset role;
select t.eq((select count(*) from activity_log where detail = 'Cambió: teclas rápidas'), :notas_teclas::bigint, 'teclas sin cambio: sin nota');

-- ── Borrar productos de prueba ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.fails($$select delete_test_product((select id from products where barcode = 'T22-C'))$$, 'Solo se borran productos de prueba');
select t.fails($$select delete_test_product((select id from products where barcode = 'T22-P1'))$$, 'Solo se borran');
select save_products('[{"barcode": "zz-prueba-1", "name": "zz-prueba-Galleta", "price_cents": 150, "unit": "und", "alt_barcodes": ["zz-prueba-1b"],
                        "wholesale": [{"min_qty": 10, "price_cents": 120}]}]');
select save_products(jsonb_build_array(jsonb_build_object('id', (select id from products where barcode = 'zz-prueba-1'), 'barcode', 'zz-prueba-1',
  'name', 'zz-prueba-Galleta', 'price_cents', 160, 'unit', 'und', 'alt_barcodes', '["zz-prueba-1b"]'::jsonb,
  'wholesale', '[{"min_qty": 10, "price_cents": 120}]'::jsonb)));
select save_products('[{"barcode": "zz-prueba-2", "name": "zz-prueba-Con stock", "price_cents": 150, "unit": "und", "stock": 1}]');
select t.fails($$select delete_test_product((select id from products where barcode = 'zz-prueba-2'))$$, 'ya tiene ventas, movimientos');
select delete_test_product((select id from products where barcode = 'zz-prueba-1'));
reset role;
select t.eq((select count(*) from products where barcode = 'zz-prueba-1'), 0::bigint, 'producto de prueba borrado');
select t.eq((select count(*) from product_codes where code = 'zz-prueba-1b'), 0::bigint, 'con sus códigos');
select t.eq((select count(*) from activity_log where detail like '%zz-prueba-Galleta%'), 0::bigint, 'y sus notas de la bitácora');
