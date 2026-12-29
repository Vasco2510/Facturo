-- Pruebas de 0040 (bloque 262: almacén de facturas). Corre después de 39.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq(has_function_privilege('anon', 'public.set_purchase_intake(uuid,jsonb)', 'execute'), false, 'anon no la llama');
select t.eq((select data_type from information_schema.columns where table_name = 'purchase_docs' and column_name = 'intake'), 'jsonb', 'columna intake');

-- Sin «Registrar compras» no se guarda la lectura.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select set_purchase_intake(gen_random_uuid(), '{}')$$, 'No tienes permiso para registrar compras');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
create temp table t40 as select (save_purchase_draft('{"type": "factura", "supplier_name": "Almacén SAC"}')).id;
select t.eq((select intake from purchase_docs where id = (select id from t40)), null::jsonb, 'nace sin lectura');
select t.eq((set_purchase_intake((select id from t40),
  '{"read": {"lines": [{"description": "GALL SODA", "quantity": 2}], "via": "IA", "pricesIncludeIgv": true}, "at": "2026-12-27T10:00:00Z", "done": []}')).intake->'read'->'lines'->0->>'description',
  'GALL SODA', 'guarda la lectura');
-- Editar el borrador con save_purchase_draft no borra la lectura.
select save_purchase_draft(jsonb_build_object('id', (select id from t40), 'type', 'factura', 'supplier_name', 'Almacén SAC', 'note', 'otra'));
select t.eq((select intake->>'at' from purchase_docs where id = (select id from t40)), '2026-12-27T10:00:00Z', 'la lectura se queda al editar');
select t.fails($$select set_purchase_intake((select id from t40), '[]')$$, 'Lectura de factura inválida');
select t.fails($$select set_purchase_intake((select id from t40), '{"read": {"lines": {}}}')$$, 'Lectura de factura inválida');
select t.fails($$select set_purchase_intake((select id from t40), '{"read": {"lines": []}, "done": [1]}')$$, 'Lectura de factura inválida');
select t.fails($$select set_purchase_intake((select id from t40), jsonb_build_object('read', jsonb_build_object('lines', (select jsonb_agg(jsonb_build_object('description', 'x', 'quantity', 1)) from generate_series(1, 121)))))$$, 'hasta 120 líneas');
select t.fails($$select set_purchase_intake((select id from t40), jsonb_build_object('read', jsonb_build_object('lines', '[]'::jsonb, 'via', repeat('x', 200001))))$$, 'demasiado grande');
select t.fails($$select set_purchase_intake(gen_random_uuid(), '{"read": {"lines": []}}')$$, 'Comprobante no encontrado');
reset role;
-- Un comprobante aplicado ya no cambia su lectura.
update purchase_docs set status = 'aplicado', applied_at = now() where id = (select id from t40);
set role authenticated;
select t.fails($$select set_purchase_intake((select id from t40), '{"read": {"lines": []}}')$$, 'ya está aplicado');
reset role;
delete from purchase_docs where id = (select id from t40);
