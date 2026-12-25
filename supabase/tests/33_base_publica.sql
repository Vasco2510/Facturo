-- Pruebas de 0034 (bloque 157: alta por escaneo con base pública de productos). Corre después de 32. Usa la dueña d0 y Vanesa b1 (vendedora) de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.pos_lookup_problem(jsonb)', 'execute'), false, 'anon no valida el interruptor');
select t.eq(has_function_privilege('authenticated', 'public.pos_lookup_problem(jsonb)', 'execute'), true, 'authenticated sí');

-- ── La función pura (mismas reglas que lookupProblem de la app) ──
select t.eq(pos_lookup_problem('{}'), null::text, 'vacío = apagado');
select t.eq(pos_lookup_problem('{"enabled": true, "usePhoto": false}'), null::text, 'encendido sin foto vale');
select t.eq(pos_lookup_problem('{"enabled": "si"}'), 'La base pública de productos debe ser sí o no', 'texto en vez de sí o no');
select t.eq(pos_lookup_problem('{"otra": true}'), 'Dato desconocido en la base pública de productos: otra', 'dato desconocido');
select t.eq(pos_lookup_problem('[]'), 'La base pública de productos debe ser un objeto', 'no es objeto');

-- ── Guardar el interruptor en la configuración (y la bitácora) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select lookup from settings), '{}'::jsonb, 'de fábrica: apagado');
select save_settings('{"business": {"lookup": {"enabled": true, "usePhoto": true}}}');
select t.eq((select lookup ->> 'enabled' from settings), 'true', 'encendido guardado');
select t.eq((select count(*) from activity_log where kind = 'configuracion' and detail like '%base pública de productos%'), 1::bigint, 'queda en la bitácora');
select save_settings('{"business": {"business_name": "Otra tienda"}}');
select t.eq((select lookup ->> 'usePhoto' from settings), 'true', 'guardar otra cosa no lo apaga');
select t.fails($$select save_settings('{"business": {"lookup": {"enabled": 1}}}')$$, 'debe ser sí o no');
select t.eq((select lookup ->> 'enabled' from settings), 'true', 'lo inválido no cambia nada');
reset role;

-- La vendedora no cambia la configuración.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.fails($$select save_settings('{"business": {"lookup": {"enabled": false}}}')$$, 'No tienes permiso para cambiar la configuración');
reset role;
select t.fails($$update settings set lookup = '{"x": true}'$$, 'settings_lookup_ok');

-- Dejar todo como estaba para lo que venga después.
update settings set lookup = '{}'::jsonb;
