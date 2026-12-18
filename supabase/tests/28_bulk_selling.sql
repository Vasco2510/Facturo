-- Pruebas de 0029 (bloque 150: formas de vender a granel). Corre después de 27. Usa la dueña d0 de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.pos_valid_bulk(jsonb,text)', 'execute'), false, 'anon no valida formas de venta');
select t.eq(has_function_privilege('anon', 'public.save_products(jsonb)', 'execute'), false, 'anon sigue sin guardar productos');
select t.eq(has_function_privilege('authenticated', 'public.save_products(jsonb)', 'execute'), true, 'authenticated sí');

-- ── La función pura (mismas reglas que cleanBulk de la app) ──
select t.eq(pos_valid_bulk(null, 'kg'), null::text, 'sin dato = por peso, vale');
select t.eq(pos_valid_bulk('{"by_weight": true, "by_amount": false, "stock_control": "exact", "portions": []}', 'und'),
            'Solo un producto en kg puede venderse a granel', 'solo kg');
select t.eq(pos_valid_bulk('{"by_weight": false, "by_amount": false, "stock_control": "exact", "portions": []}', 'kg'),
            'Elige al menos una forma de venta: peso, monto o una porción', 'al menos una forma');
select t.eq(pos_valid_bulk('{"by_weight": true, "by_amount": false, "stock_control": "mucho", "portions": []}', 'kg'), 'Control de stock inválido', 'control de stock');
select t.eq(pos_valid_bulk('{"by_weight": false, "by_amount": true, "stock_control": "none", "min_amount_cents": -1, "portions": []}', 'kg'),
            'El monto mínimo no puede ser negativo', 'monto mínimo no negativo');
select t.eq(pos_valid_bulk('{"by_weight": false, "by_amount": false, "stock_control": "approx", "portions": [
  {"id": "a", "name": "Atado", "price_cents": 50, "grams": 100, "pieces": 3}, {"id": "b", "name": "atado", "price_cents": 20, "grams": 40}]}', 'kg'),
            'Hay dos porciones llamadas "atado"', 'nombres sin repetir');
select t.eq(pos_valid_bulk('{"by_weight": false, "by_amount": false, "stock_control": "approx", "portions": [
  {"id": "a", "name": "Atado", "price_cents": 0, "grams": 100}]}', 'kg'), 'El precio de "Atado" debe ser mayor que cero', 'precio de porción');
select t.eq(pos_valid_bulk('{"by_weight": false, "by_amount": false, "stock_control": "approx", "portions": [
  {"id": "a", "name": "Atado", "price_cents": 50, "grams": 0}]}', 'kg'), 'El peso aproximado de "Atado" debe ser de 1 a 50000 g', 'peso de porción');
select t.eq(pos_valid_bulk('{"by_weight": true, "by_amount": true, "stock_control": "approx", "min_amount_cents": 50, "portions": [
  {"id": "a", "name": "Atado chico", "price_cents": 50, "grams": 100, "pieces": 3}]}', 'kg'), null::text, 'un caso válido completo');

-- ── Guardar y leer por save_products / catalog_products ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products($$[
  {"id": null, "barcode": "T28-APIO", "name": "Apio T28", "price_cents": 600, "unit": "kg", "active": true, "min_stock": 0,
   "bulk": {"by_weight": true, "by_amount": true, "stock_control": "approx", "min_amount_cents": 50,
            "portions": [{"id": "p1", "name": "Atado chico", "price_cents": 50, "grams": 100, "pieces": 3}]},
   "stock": 10, "stock_note": "Stock inicial"},
  {"id": null, "barcode": "T28-ANTES", "name": "Zanahoria T28", "price_cents": 300, "unit": "kg", "active": true, "min_stock": 0, "stock": 5}
]$$::jsonb);
select t.eq((select bulk->>'stock_control' from catalog_products where barcode = 'T28-APIO'), 'approx', 'el control de stock se guarda');
select t.eq((select bulk->'portions'->0->>'name' from catalog_products where barcode = 'T28-APIO'), 'Atado chico', 'las porciones se guardan');
select t.eq((select bulk is null from catalog_products where barcode = 'T28-ANTES'), true, 'sin dato queda null (por peso exacto)');

-- Edición: cambia a sin control y quita las porciones.
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = 'T28-APIO'), 'barcode', 'T28-APIO', 'name', 'Apio T28', 'price_cents', 600, 'unit', 'kg',
  'active', true, 'min_stock', 0,
  'bulk', '{"by_weight": false, "by_amount": true, "stock_control": "none", "portions": []}'::jsonb)));
select t.eq((select bulk->>'stock_control' || ':' || (bulk->>'by_weight') from catalog_products where barcode = 'T28-APIO'), 'none:false', 'editado');
-- Editar sin mandar `bulk` lo deja sin formas propias (cada producto llega completo, como los demás campos).
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = 'T28-APIO'), 'barcode', 'T28-APIO', 'name', 'Apio T28', 'price_cents', 600, 'unit', 'kg',
  'active', true, 'min_stock', 0)));
select t.eq((select bulk is null from catalog_products where barcode = 'T28-APIO'), true, 'sin bulk vuelve a por peso exacto');

-- Lo inválido se rechaza, también escribiendo directo, y pasar a «und» con formas de granel también.
select t.fails($$select save_products('[{"barcode": "T28-X", "name": "Galleta", "price_cents": 100, "unit": "und",
  "bulk": {"by_weight": true, "by_amount": false, "stock_control": "exact", "portions": []}}]')$$, 'Solo un producto en kg');
select t.fails($$select save_products('[{"barcode": "T28-Y", "name": "Sin formas", "price_cents": 100, "unit": "kg",
  "bulk": {"by_weight": false, "by_amount": false, "stock_control": "exact", "portions": []}}]')$$, 'al menos una forma');
select save_products($$[{"id": null, "barcode": "T28-Z", "name": "Queso T28", "price_cents": 2000, "unit": "kg",
  "bulk": {"by_weight": true, "by_amount": true, "stock_control": "exact", "portions": []}}]$$::jsonb);
select t.fails($$update products set unit = 'und' where barcode = 'T28-Z'$$, 'Solo un producto en kg');
reset role;
select t.eq((select count(*) from products where barcode like 'T28-%'), 3::bigint, 'lo rechazado no dejó productos');
