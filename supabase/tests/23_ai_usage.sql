-- Pruebas de 0024 (bloque 184: tope mensual de consultas a la IA). Corre después de 22.
-- Usuarios de antes: la dueña d0 y Beto vendedor (d3, activo, sin «Ver y editar productos»).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.ai_consume_query(integer)', 'execute'), false, 'anon no cuenta consultas');
select t.eq(has_function_privilege('anon', 'public.ai_release_query()', 'execute'), false, 'anon no devuelve consultas');
select t.eq(has_function_privilege('authenticated', 'public.ai_consume_query(integer)', 'execute'), true, 'authenticated sí');
select t.eq(has_table_privilege('anon', 'public.ai_usage', 'select'), false, 'anon no lee el uso');
select t.eq(has_table_privilege('authenticated', 'public.ai_usage', 'insert'), false, 'nadie escribe directo');

-- ── Sin sesión ──
select set_config('request.jwt.claim.sub', '', false);
set role authenticated;
select t.fails($$select ai_consume_query(5)$$, 'sin perfil activo');
reset role;

-- ── Un vendedor sin «Ver y editar productos» no puede ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select ai_consume_query(5)$$, 'No tienes permiso');
select t.eq((select count(*) from ai_usage), 0::bigint, 'no cuenta ni ve nada');
reset role;

-- ── La dueña: cuenta hasta el tope y no pasa ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select r->>'month' from ai_consume_query(3) r), to_char(pos_lima_today(), 'YYYY-MM'), 'cuenta en el mes de Lima');
select t.eq((select (r->>'allowed') || ':' || (r->>'used') from ai_consume_query(3) r), 'true:2', 'segunda consulta');
select t.eq((select (r->>'allowed') || ':' || (r->>'used') from ai_consume_query(3) r), 'true:3', 'tercera consulta, justo en el tope');
select t.eq((select (r->>'allowed') || ':' || (r->>'used') || ':' || (r->>'limit') from ai_consume_query(3) r), 'false:3:3', 'la cuarta ya no pasa y no suma');
select t.eq((select queries from ai_usage where month = pos_ai_month()), 3, 'el contador quedó en el tope');
-- Subir el tope deja seguir.
select t.eq((select (r->>'allowed') || ':' || (r->>'used') from ai_consume_query(10) r), 'true:4', 'con otro tope sigue contando');
-- Devolver una consulta (Anthropic falló).
select ai_release_query();
select t.eq((select queries from ai_usage where month = pos_ai_month()), 3, 'una consulta devuelta');
select t.fails($$select ai_consume_query(0)$$, 'entre 1 y 100000');
select t.fails($$select ai_consume_query(null)$$, 'entre 1 y 100000');
select t.eq((select count(*) from ai_usage), 1::bigint, 'la dueña (con Configuración) ve el uso');
reset role;

-- ── Nunca baja de cero ──
delete from ai_usage;
set role authenticated;
select ai_release_query();
select t.eq((select count(*) from ai_usage), 0::bigint, 'sin fila no inventa una');
select ai_consume_query(5);
select ai_release_query();
select ai_release_query();
select t.eq((select queries from ai_usage where month = pos_ai_month()), 0, 'no baja de cero');
reset role;
delete from ai_usage;
