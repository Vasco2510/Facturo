-- Pruebas de 0019 (Etapa B: fotos de productos e importar que crea y actualiza). Corre después de 16.
-- Usuarios de 16: la dueña (d0), el admin 'a' (todos menos descuentos), Beto vendedor (d3) y Ana desactivada (d1).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Productos de prueba (con el rol de la base) ──
insert into products (barcode, name, price_cents, cost_cents, min_stock, category) values
  ('9800000000001', 'Galleta', 200, 100, 2, 'Snacks'),
  ('9800000000002', 'Viejo', 300, null, 0, null),
  ('9800000000003', 'Gaseosa', 1000, null, 0, null),
  ('9800000000004', 'Queso', 1500, null, 0, null),
  ('9800000000005', 'Pack', 500, null, 0, null);
update products set unit = 'kg' where barcode = '9800000000004';
update products set active = false where barcode = '9800000000002';
select pos_move_stock(id, 'purchase', 10, null, 'prueba') from products where barcode = '9800000000001';
insert into product_codes (code, product_id) select '9800000000099', id from products where barcode = '9800000000001';
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 6, 900 from products where barcode = '9800000000003';
insert into combo_items (combo_id, part_id, quantity)
  select c.id, p.id, 2 from products c, products p where c.barcode = '9800000000005' and p.barcode = '9800000000001';

-- ── Sin «Importar en lote» no se importa ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select * from import_products('[{"barcode": "1", "name": "x", "price_cents": 100}]', 'conteo')$$,
               'No tienes permiso para importar en lote');
reset role;

-- ── Vista previa con errores (admin, «es lo que hay») ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
create temp table bad_rows as select $j$[
  {"barcode": "9800000000020", "price_cents": 100},
  {"barcode": "9800000000021", "name": "Sin precio", "price_cents": "abc"},
  {"barcode": "9800000000022", "name": "Medio", "price_cents": 100, "stock": 2.5},
  {"barcode": "9800000000022", "name": "Otra vez", "price_cents": 100},
  {"barcode": "9800000000002", "name": "Viejo 2"},
  {"barcode": "9800000000003", "price_cents": 900},
  {"barcode": "9800000000005", "stock": 3},
  {"barcode": "9800000000001", "stock": 10.5},
  {"barcode": "9800000000099", "name": "Galleta"},
  {"barcode": "9800000000004", "stock": 2.25},
  {"barcode": "", "name": "x", "price_cents": 100, "cost_cents": -5, "min_stock": 1.5}
]$j$::jsonb as j;
create temp table bad as select * from import_products((select j from bad_rows), 'conteo', false);
select t.eq((select string_agg(line || ':' || status || ':' || (select coalesce(string_agg(e, ' | '), '') from jsonb_array_elements_text(errors) e),
                               E'\n' order by line) from bad),
  '2:error:falta el nombre (producto nuevo)' || E'\n' ||
  '3:error:precio inválido | falta el precio (producto nuevo)' || E'\n' ||
  '4:error:stock inicial entero (el producto nuevo se vende por unidad)' || E'\n' ||
  '5:error:código repetido (fila 4)' || E'\n' ||
  '6:error:«Viejo» está desactivado: actívalo en Productos antes de importarlo' || E'\n' ||
  '7:error:Su precio por mayor desde 6 (S/ 9.00) dejaría de ser menor: cámbialo primero' || E'\n' ||
  '8:error:un combo no tiene stock propio: ajusta sus partes' || E'\n' ||
  '9:error:stock entero (se vende por unidad)' || E'\n' ||
  '10:error:es el mismo producto de la fila 9' || E'\n' ||
  '11:cambia:' || E'\n' ||
  '12:error:falta el código | costo inválido | mínimo inválido',
  'cada error con el texto de la app');
select t.eq((select changes from bad where line = 11), '[{"field": "stock", "before": "0", "after": "2.25"}]'::jsonb, 'kg acepta decimales');
select t.fails($$select * from import_products((select j from bad_rows), 'conteo')$$, 'Hay 10 filas con error');
select t.eq((select count(*) from products where barcode like '980000000002%'), 0::bigint, 'con errores no se guarda nada');

-- ── Vista previa y aplicar (todo bien) ──
create temp table good_rows as select $j$[
  {"barcode": " 98000 00000010 ", "name": "  Agua   mineral ", "price_cents": 150, "stock": 5, "category": "Bebidas", "cost_cents": 90, "min_stock": 3},
  {"barcode": "9800000000001", "price_cents": "250", "stock": 12, "category": "Snacks"},
  {"barcode": "9800000000003", "name": "Gaseosa", "min_stock": 0},
  {"line": 5, "barcode": "9800000000004", "stock": 2.25, "cost_cents": 1000}
]$j$::jsonb as j;
create temp table good as select * from import_products((select j from good_rows), 'conteo', false);
select t.eq((select string_agg(line || ':' || barcode || ':' || name || ':' || status, ',' order by line) from good),
            '2:9800000000010:Agua mineral:nuevo,3:9800000000001:Galleta:cambia,4:9800000000003:Gaseosa:igual,5:9800000000004:Queso:cambia',
            'estados de la vista previa');
select t.eq((select changes from good where line = 3),
            '[{"field": "price", "before": "S/ 2.00", "after": "S/ 2.50"}, {"field": "stock", "before": "10", "after": "12"}]'::jsonb,
            'qué cambia: antes → después');
select t.eq((select changes from good where line = 5),
            '[{"field": "cost", "before": "—", "after": "S/ 10.00"}, {"field": "stock", "before": "0", "after": "2.25"}]'::jsonb, 'costo y stock en kg');
select t.eq((select count(*) from products where barcode = '9800000000010'), 0::bigint, 'la vista previa no guarda');
select t.eq((select count(*) from import_products((select j from good_rows), 'conteo')), 4::bigint, 'aplica y devuelve el plan');
reset role;
select t.eq((select name || ':' || price_cents || ':' || stock || ':' || category || ':' || cost_cents || ':' || min_stock || ':' || unit
             from products where barcode = '9800000000010'), 'Agua mineral:150:5.000:Bebidas:90:3.000:und', 'crea el producto nuevo');
select t.eq((select type || ':' || quantity || ':' || note from stock_movements
             where product_id = (select id from products where barcode = '9800000000010')),
            'purchase:5.000:Stock inicial (importación)', 'stock inicial como ingreso');
select t.eq((select price_cents || ':' || stock from products where barcode = '9800000000001'), '250:12.000', 'cambia precio y stock');
select t.eq((select type || ':' || quantity || ':' || note || ':' || user_id from stock_movements
             where product_id = (select id from products where barcode = '9800000000001') order by created_at desc, id desc limit 1),
            'adjustment:2.000:Importación: es lo que hay:00000000-0000-0000-0000-00000000000a', 'ajuste por la diferencia');
select t.eq((select old_price_cents || '→' || new_price_cents || ':' || user_id from price_changes
             where product_id = (select id from products where barcode = '9800000000001')),
            '200→250:00000000-0000-0000-0000-00000000000a', 'historial de precios con quien importó');
select t.eq((select cost_cents || ':' || stock from products where barcode = '9800000000004'), '1000:2.250', 'kg con decimales');
select t.eq((select count(*) from activity_log
             where detail = 'Importó productos: 1 nuevo, 2 actualizados, 1 igual · stock: es lo que hay (ajuste)'), 1::bigint, 'resumen en la bitácora');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select * from import_products((select j from good_rows), 'conteo')$$, 'No hay nada que crear ni cambiar');
-- «Llegó»: por un código extra, suma lo que llegó como ingreso.
select * from import_products('[{"barcode": "9800000000099", "stock": 3}]', 'llegada');
-- Todo o nada: la segunda fila falla al guardar y la primera tampoco queda.
select t.fails($$select * from import_products('[{"barcode": "9800000000030", "name": "Primero", "price_cents": 100},
  {"barcode": "9800000000031", "name": "Enorme", "price_cents": 100, "min_stock": 1000000000000}]', 'conteo')$$, 'Fila 3 (9800000000031)');
select t.fails($$select * from import_products('[{"barcode": "1"}]', 'otro')$$, 'Elige qué significa el stock');
select t.fails($$select * from import_products('{"barcode": "1"}', 'conteo')$$, 'deben ser una lista');
select t.fails($$select * from import_products('[]', 'conteo')$$, 'está vacío');
reset role;
select t.eq((select stock from products where barcode = '9800000000001'), 15.000, 'llegó suma');
select t.eq((select type || ':' || quantity || ':' || note from stock_movements
             where product_id = (select id from products where barcode = '9800000000001') order by created_at desc, id desc limit 1),
            'purchase:3.000:Importación: llegó', 'ingreso de la importación');
select t.eq((select count(*) from activity_log where detail = 'Importó productos: 0 nuevos, 1 actualizado · stock: llegó (ingreso)'), 1::bigint,
            'resumen de «llegó»');
select t.eq((select count(*) from products where barcode = '9800000000030'), 0::bigint, 'todo o nada');

-- ── Permisos: Beto con «Importar en lote» y nada más ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_team_member('00000000-0000-0000-0000-0000000000d3', 'Beto', 'vendedor',
  '["vender", "consultar_precios", "ver_historial", "importar_lote"]');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select string_agg(e, ' | ') from import_products('[{"barcode": "9800000000001", "price_cents": 300, "stock": 20}]', 'conteo', false),
                    jsonb_array_elements_text(errors) e),
            'no tienes permiso para cambiar precios | no tienes permiso para ajustar stock', 'sin permiso de precios ni de ajuste');
select t.eq((select string_agg(e, ' | ') from import_products('[{"barcode": "9800000000001", "stock": 1}]', 'llegada', false),
                    jsonb_array_elements_text(errors) e),
            'no tienes permiso para registrar ingresos', 'sin permiso de ingresos');
select * from import_products('[{"barcode": "9800000000040", "name": "De Beto", "price_cents": 120},
  {"barcode": "9800000000001", "name": "Galleta soda", "stock": 15}]', 'conteo');
reset role;
select t.eq((select string_agg(name, ',' order by barcode) from products where barcode in ('9800000000001', '9800000000040')),
            'Galleta soda,De Beto', 'crea y renombra con solo «Importar en lote»');

-- ── Fotos de productos ──
select t.eq((select public from storage.buckets where id = 'products'), false, 'bucket privado');
-- Beto no edita productos: RLS no le deja cambiar la foto (0 filas).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
update products set photo_path = id::text || '/foto.webp' where barcode = '9800000000001';
reset role;
select t.eq((select photo_path from products where barcode = '9800000000001'), null::text, 'sin «productos» no cambia la foto');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$update products set photo_path = 'otro/foto.webp' where barcode = '9800000000001'$$, 'products_photo_path_folder');
update products set photo_path = id::text || '/foto.webp' where barcode = '9800000000001';
update products set photo_path = null where barcode = '9800000000001';
insert into storage.objects (bucket_id, name) select 'products', id::text || '/foto.webp' from products where barcode = '9800000000001';
select t.fails($$insert into storage.objects (bucket_id, name) values ('products', 'foto.webp')$$, 'row-level security');
select t.fails($$insert into storage.objects (bucket_id, name) values ('products', '../x/foto.webp')$$, 'row-level security');
reset role;
select t.eq((select count(*) from activity_log where detail in ('Galleta soda: puso foto', 'Galleta soda: quitó la foto')), 2::bigint,
            'la foto queda en la bitácora');
-- Todo el personal ve las fotos; solo quien edita productos sube o borra.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select count(*) from storage.objects where bucket_id = 'products'), 1::bigint, 'el vendedor ve la foto');
select t.fails($$insert into storage.objects (bucket_id, name) select 'products', id::text || '/otra.webp' from products where barcode = '9800000000001'$$,
               'row-level security');
delete from storage.objects where bucket_id = 'products'; -- RLS: 0 filas
reset role;
select t.eq((select count(*) from storage.objects where bucket_id = 'products'), 1::bigint, 'el vendedor no borra');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
set role authenticated;
select t.eq((select count(*) from storage.objects where bucket_id = 'products'), 0::bigint, 'una desactivada no ve fotos');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
delete from storage.objects where bucket_id = 'products';
reset role;
select t.eq((select count(*) from storage.objects where bucket_id = 'products'), 0::bigint, 'quien edita productos borra');

\echo 'TODAS LAS PRUEBAS SQL PASARON'
