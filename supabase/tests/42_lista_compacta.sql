-- Pruebas de 0042 (bloque 265: lista de la venta compacta). Corre después de 41.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq(pos_style_problem('{"corners": "suaves", "density": "normal", "cashButtons": "normal", "cartList": "auto"}'), null::text, 'auto vale');
select t.eq(pos_style_problem('{"cartList": "compacta"}'), null::text, 'compacta vale');
select t.eq(pos_style_problem('{"cartList": "normal"}'), null::text, 'normal vale');
select t.eq(pos_style_problem('{"corners": "rectas"}'), null::text, 'sin cartList (datos de antes) vale');
select t.eq(pos_style_problem('{"cartList": "enana"}'), 'Estilo: opción desconocida en cartList', 'opción desconocida');
select t.eq(has_function_privilege('anon', 'public.pos_style_problem(jsonb)', 'execute'), false, 'anon no la ejecuta');
