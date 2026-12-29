-- Pruebas de 0039 (bloque 254: módulo Almacén en los nombres de módulos). Corre después de 38.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq(has_function_privilege('anon', 'public.pos_texts_problem(jsonb)', 'execute'), false, 'anon no la llama');
select t.eq(pos_texts_problem('{"moduleNames": {"almacen": "Bodega"}}'::jsonb), null, 'Almacén se puede renombrar');
select t.eq(pos_texts_problem('{"moduleNames": {"almacen": "Caja"}}'::jsonb), 'Los módulos Caja y Almacén no pueden llamarse igual', 'sin repetir nombres');
select t.eq(pos_texts_problem('{"moduleNames": {"cuentas": "Almacén"}}'::jsonb), 'Los módulos Almacén y Cuentas no pueden llamarse igual', 'Cuentas no puede llamarse como Almacén');
select t.eq(pos_texts_problem('{"moduleNames": {"bodega": "X"}}'::jsonb), 'Módulo desconocido: bodega', 'un módulo que no existe');
select t.eq(pos_texts_problem('{"moduleNames": {"equipo": "Gente"}}'::jsonb), null, 'los de antes siguen igual');
