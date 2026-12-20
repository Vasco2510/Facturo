-- Pruebas de 0035 (bloque 186: catálogo base propio). Corre después de 34. Usa la dueña d0 y Vanesa b1 (vendedora) de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos ──
select t.eq(has_function_privilege('anon', 'public.import_catalog_base(jsonb)', 'execute'), false, 'anon no importa');
select t.eq(has_function_privilege('authenticated', 'public.import_catalog_base(jsonb)', 'execute'), false, 'la app no importa (solo el script con el rol de la base)');
select t.eq(has_function_privilege('authenticated', 'public.save_catalog_base_item(jsonb)', 'execute'), true, 'authenticated llama a corregir (la función pide dueño)');
select t.eq(has_table_privilege('anon', 'public.catalog_base', 'select'), false, 'anon no lee el catálogo base');
select t.eq(has_table_privilege('authenticated', 'public.catalog_base', 'insert'), false, 'nadie escribe directo');

-- ── La función pura ──
select t.eq(pos_catalog_item_problem('{"name": "Agua"}'), null::text, 'solo el nombre basta');
select t.eq(pos_catalog_item_problem('{"name": " "}'), 'El nombre es obligatorio (hasta 120 letras)', 'sin nombre');
select t.eq(pos_catalog_item_problem('{"name": "Agua", "barcode": "12ab"}'), 'El código debe tener de 8 a 14 dígitos', 'código raro');
select t.eq(pos_catalog_item_problem('{"name": "Agua", "unit": "lt"}'), 'Unidad inválida', 'unidad');
select t.eq(pos_catalog_item_problem('{"name": "Agua", "shelf_life_days": 0}'), 'La vida útil es de 1 a 3650 días', 'vida útil');
select t.eq(pos_catalog_item_problem('{"name": "Agua", "image_url": "https://otro.sitio/x.jpg"}'), 'La foto solo puede venir de las bases Open Facts', 'foto de otro sitio');

-- ── Importar (como el script: rol de la base) ──
select t.eq(import_catalog_base($$[
  {"source": "off", "source_id": "7750182007269", "barcode": "7750182007269", "name": "Agua", "brand": "San Luis", "content": "750 ml",
   "category": "Bebidas", "image_url": "https://images.openfoodfacts.org/images/products/775/018/200/7269/front_en.20.200.jpg"},
  {"source": "off", "source_id": "7750243067997", "barcode": "7750243067997", "name": "Aceite vegetal", "brand": "Primor", "category": "Abarrotes"},
  {"source": "plantilla", "source_id": "verduras|perejil", "name": "Perejil", "unit": "kg", "igv_kind": "exonerado", "perishable": true, "shelf_life_days": 5},
  {"source": "obf", "source_id": "7750182007269", "barcode": "7750182007269", "name": "Agua repetida"},
  {"source": "off", "source_id": "x", "name": ""},
  {"source": "manual", "source_id": "m", "name": "No se importa a mano"}
]$$), '{"nuevos": 3, "iguales": 0, "invalidos": 2, "actualizados": 0, "codigo_repetido": 1, "corregidos_a_mano": 0}'::jsonb, 'primera carga');
select t.eq((select count(*) from catalog_base), 3::bigint, 'tres ítems');

-- Repetir la misma carga no duplica; un cambio en la fuente se actualiza.
select t.eq(import_catalog_base($$[
  {"source": "off", "source_id": "7750182007269", "barcode": "7750182007269", "name": "Agua", "brand": "San Luis", "content": "750 ml",
   "category": "Bebidas", "image_url": "https://images.openfoodfacts.org/images/products/775/018/200/7269/front_en.20.200.jpg"},
  {"source": "off", "source_id": "7750243067997", "barcode": "7750243067997", "name": "Aceite vegetal", "brand": "Primor", "content": "1 L", "category": "Abarrotes"}
]$$) ->> 'actualizados', '1', 'el aceite trae contenido nuevo');
select t.eq((select content from catalog_base where barcode = '7750243067997'), '1 L', 'actualizado');
select t.eq((select count(*) from catalog_base), 3::bigint, 'sin duplicar');

-- ── Leer y corregir desde la app ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.eq((select count(*) from catalog_base), 3::bigint, 'la vendedora (personal activo) lee el catálogo base');
select t.fails($$select save_catalog_base_item(jsonb_build_object('id', (select id from catalog_base where barcode = '7750243067997'), 'name', 'X'))$$,
               'Solo el dueño corrige el catálogo base');
select t.fails($$insert into catalog_base (source, source_id, name) values ('manual', 'z', 'Directo')$$, 'permission denied');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_catalog_base_item(jsonb_build_object('id', (select id from catalog_base where barcode = '7750243067997'),
  'barcode', '7750243067997', 'name', 'Aceite vegetal premium', 'brand', 'Primor', 'content', '900 ml', 'category', 'Abarrotes'));
select t.eq((select name || ':' || content || ':' || edited from catalog_base where barcode = '7750243067997'), 'Aceite vegetal premium:900 ml:true', 'corregido y marcado');
select t.fails($$select save_catalog_base_item('{"name": "Otra agua", "barcode": "7750182007269"}')$$, 'ya está en otro producto');
select t.eq(save_catalog_base_item('{"name": "Pan francés", "unit": "und", "category": "Panadería"}') is not null, true, 'agrega uno manual');
select t.eq((select count(*) from activity_log where detail like 'Catálogo base: %'), 2::bigint, 'queda en la bitácora');
reset role;

-- Una nueva importación no pisa lo corregido a mano.
select t.eq(import_catalog_base($$[{"source": "off", "source_id": "7750243067997", "barcode": "7750243067997", "name": "Aceite vegetal", "brand": "Primor"}]$$)
            ->> 'corregidos_a_mano', '1', 'lo corregido se respeta');
select t.eq((select name from catalog_base where barcode = '7750243067997'), 'Aceite vegetal premium', 'sigue la corrección');
