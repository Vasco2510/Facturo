-- Pruebas de 0031 (bloque 154: ficha de producto más completa). Corre después de 29. Usa la dueña d0 de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.pos_profile_problem(text,text,text,integer,text,boolean,integer,text,numeric,numeric,text[],text,text)', 'execute'), false, 'anon no valida la ficha');
select t.eq(has_function_privilege('authenticated', 'public.pos_profile_problem(text,text,text,integer,text,boolean,integer,text,numeric,numeric,text[],text,text)', 'execute'), true, 'authenticated sí');
select t.eq(has_function_privilege('anon', 'public.save_products(jsonb)', 'execute'), false, 'anon sigue sin guardar productos');
select t.eq(has_function_privilege('authenticated', 'public.save_products(jsonb)', 'execute'), true, 'authenticated sí guarda productos');

-- ── La función pura (mismas reglas que cleanProfile de la app) ──
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, null, 0, '{}', null, 'und'), null::text, 'una ficha vacía vale');
select t.eq(pos_profile_problem('Inca Kola', '500 ml', 'nota', 12, 'exonerado', true, 90, 'Pasillo 2', 48, 6, '{cola,"gaseosa negra"}', 'BX', 'und'), null::text, 'una ficha completa vale');
select t.eq(pos_profile_problem(repeat('x', 41), null, null, null, 'gravado', false, null, null, null, 0, '{}', null, 'und'), 'La marca puede tener hasta 40 caracteres', 'marca larga');
select t.eq(pos_profile_problem(null, null, null, 1, 'gravado', false, null, null, null, 0, '{}', null, 'und'), 'Las unidades por caja deben ser un entero de 2 a 9999', 'caja de 1');
select t.eq(pos_profile_problem(null, null, null, null, 'raro', false, null, null, null, 0, '{}', null, 'und'), 'La afectación del IGV debe ser gravado, exonerado o inafecto', 'IGV raro');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, 10, null, null, 0, '{}', null, 'und'), 'La vida útil solo se indica en un producto perecible', 'vida útil sin perecible');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', true, 4000, null, null, 0, '{}', null, 'und'), 'La vida útil debe ser un entero de 1 a 3650 días', 'vida útil fuera de rango');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, 5, 10, '{}', null, 'und'), 'El stock máximo (5) no puede ser menor que el mínimo (10)', 'máximo menor que el mínimo');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, 5.5, 0, '{}', null, 'und'), 'El stock máximo de un producto por unidad va en números enteros', 'máximo entero por unidad');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, 5.5, 0, '{}', null, 'kg'), null::text, 'en kg el máximo puede ser decimal');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, 0, 10, '{}', null, 'und'), null::text, '0 = sin tope');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, null, 0, '{a,A}', null, 'und'), 'Hay alias repetidos', 'alias repetidos');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, null, 0, '{" a"}', null, 'und'), 'Alias inválidos', 'alias con espacios');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, null, 0, array(select 'a' || i from generate_series(1, 11) i), null, 'und'), 'Como máximo 10 alias por producto', 'más de 10 alias');
select t.eq(pos_profile_problem(null, null, null, null, 'gravado', false, null, null, null, 0, '{}', 'UNIDAD', 'und'), 'La unidad SUNAT es un código de 2 o 3 letras (NIU, KGM…)', 'unidad SUNAT');

-- ── Guardar y leer por save_products / catalog_products ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products($$[
  {"id": null, "barcode": "T30-COLA", "name": "Gaseosa T30", "price_cents": 250, "unit": "und", "active": true, "min_stock": 6, "stock": 0,
   "brand": "  Inca Kola ", "content": "500 ml", "note": "La trae el de los lunes", "case_units": 12, "igv_kind": "exonerado", "perishable": true,
   "shelf_life_days": 90, "location": "Pasillo 2", "max_stock": 48, "aliases": ["cola", " gaseosa negra "], "sunat_unit": "bx"},
  {"id": null, "barcode": "T30-LISA", "name": "Galleta T30", "price_cents": 100, "unit": "und", "active": true, "min_stock": 0, "stock": 0}
]$$::jsonb);
select t.eq((select brand || '|' || content || '|' || note || '|' || case_units || '|' || igv_kind || '|' || perishable || '|' || shelf_life_days || '|' || location || '|' || max_stock::text
             from catalog_products where barcode = 'T30-COLA'),
            'Inca Kola|500 ml|La trae el de los lunes|12|exonerado|true|90|Pasillo 2|48.000', 'la ficha se guarda limpia y se lee por la vista');
select t.eq((select array_to_string(aliases, ',') || '|' || sunat_unit from catalog_products where barcode = 'T30-COLA'), 'cola,gaseosa negra|BX', 'alias recortados y unidad SUNAT en mayúsculas');
select t.eq((select igv_kind || '|' || perishable || '|' || cardinality(aliases) || '|' || (brand is null) from catalog_products where barcode = 'T30-LISA'),
            'gravado|false|0|true', 'sin ficha queda lo de siempre (gravado, no perecible)');

-- Edición completa: lo que no viene queda vacío; el cambio se anota en la bitácora con el mismo texto de la app.
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = 'T30-COLA'), 'barcode', 'T30-COLA', 'name', 'Gaseosa T30', 'price_cents', 250, 'unit', 'und',
  'active', true, 'min_stock', 6, 'brand', 'Inca Kola', 'content', '500 ml', 'location', 'Pasillo 3', 'igv_kind', 'gravado')));
select t.eq((select (note is null) || '|' || (case_units is null) || '|' || perishable || '|' || location || '|' || igv_kind from catalog_products where barcode = 'T30-COLA'),
            'true|true|false|Pasillo 3|gravado', 'editar sin mandar un campo lo deja vacío');
reset role;
select t.eq((select count(*) from activity where kind = 'producto'
             and detail = 'Gaseosa T30: nota: — · unidades por caja: — · igv: gravado · perecible: no · vida útil (días): — · ubicación: Pasillo 3 · stock máximo: — · alias: — · unidad sunat: —'),
            1::bigint, 'la bitácora anota los cambios de la ficha');

-- Lo inválido se rechaza, también escribiendo directo.
set role authenticated;
select t.fails($$select save_products('[{"barcode": "T30-X1", "name": "A", "price_cents": 100, "unit": "und", "case_units": 1}]')$$, 'unidades por caja');
select t.fails($$select save_products('[{"barcode": "T30-X2", "name": "A", "price_cents": 100, "unit": "und", "igv_kind": "raro"}]')$$, 'IGV');
select t.fails($$select save_products('[{"barcode": "T30-X3", "name": "A", "price_cents": 100, "unit": "und", "min_stock": 10, "max_stock": 5}]')$$, 'stock máximo');
select t.fails($$select save_products('[{"barcode": "T30-X4", "name": "A", "price_cents": 100, "unit": "und", "shelf_life_days": 10}]')$$, 'perecible');
select t.fails($$select save_products('[{"barcode": "T30-X5", "name": "A", "price_cents": 100, "unit": "und", "sunat_unit": "UNIDAD"}]')$$, 'SUNAT');
select t.fails($$update products set brand = repeat('x', 50) where barcode = 'T30-LISA'$$, 'La marca puede tener hasta 40 caracteres');
select t.fails($$update products set aliases = '{a,a}' where barcode = 'T30-LISA'$$, 'alias repetidos');
reset role;
select t.eq((select count(*) from products where barcode like 'T30-%'), 2::bigint, 'lo rechazado no dejó productos');

-- ── Proveedor: días que tarda en entregar ──
insert into suppliers (name, lead_days) values ('Mayorista T30', 3);
select t.eq((select lead_days from suppliers where name = 'Mayorista T30'), 3, 'los días de entrega se guardan');
select t.fails($$insert into suppliers (name, lead_days) values ('Otro T30', -1)$$, 'violates check constraint');
select t.fails($$insert into suppliers (name, lead_days) values ('Otro T30', 400)$$, 'violates check constraint');
select t.eq((select count(*) from suppliers where name = 'Otro T30'), 0::bigint, 'lo rechazado no dejó proveedores');

-- ── Alta por lote (lo que usa la importación) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products($$[{"id": null, "barcode": "T30-IMP", "name": "Leche T30", "price_cents": 450, "unit": "und", "active": true, "min_stock": 0, "stock": 0,
  "brand": "Gloria", "content": "400 g", "igv_kind": "gravado", "perishable": true, "shelf_life_days": 180}]$$::jsonb);
reset role;
select t.eq((select brand || '|' || shelf_life_days from products where barcode = 'T30-IMP'), 'Gloria|180', 'un alta por lote guarda la ficha');

-- Limpieza de lo que crea esta prueba (las siguientes cuentan productos).
delete from products where barcode like 'T30-%';
delete from suppliers where name = 'Mayorista T30';
