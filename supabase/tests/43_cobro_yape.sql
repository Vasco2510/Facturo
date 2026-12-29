-- Pruebas de 0043 (bloque 266: cobro con Yape mostrando el QR de la tienda). Corre después de 42.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq((select data_type from information_schema.columns where table_name = 'settings' and column_name = 'yape'), 'jsonb', 'columna yape');
select t.eq(has_function_privilege('anon', 'public.pos_yape_problem(jsonb)', 'execute'), false, 'anon no la ejecuta');
select t.eq(pos_yape_problem('{}'), null::text, 'sin Yape vale');
select t.eq(pos_yape_problem('{"qrText": "0002010102113944", "phone": "987654321", "holder": "Víctor E. P."}'), null::text, 'datos completos');
select t.eq(pos_yape_problem('{"phone": "887654321"}'), 'El celular de Yape debe tener 9 dígitos y empezar en 9', 'celular que no empieza en 9');
select t.eq(pos_yape_problem('{"qrText": 5}'), 'Los datos de Yape no tienen la forma esperada', 'qrText no es texto');
select t.eq(pos_yape_problem('{"foto": "x"}'), 'Dato desconocido en Yape: foto', 'dato desconocido');
select t.eq(pos_yape_problem(jsonb_build_object('qrText', 'a' || chr(10) || 'b')), 'El QR de Yape tiene caracteres que no se pueden guardar', 'salto de línea');
select t.eq(pos_yape_problem(jsonb_build_object('qrText', repeat('x', 1201))), 'El QR de Yape es demasiado largo (hasta 1200 caracteres)', 'tope del QR');
select t.eq(pos_yape_problem('{"holder": " Ana"}'), 'El titular de Yape no debe empezar ni terminar con espacios', 'titular con espacios');

-- El dueño guarda y queda en la bitácora; un dato inválido no se guarda.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select save_settings('{"business": {"yape": {"qrText": "0002010102113944", "phone": "987654321", "holder": "Víctor E. P."}}}');
select t.eq((select yape->>'phone' from settings), '987654321', 'guarda el celular');
select t.eq((select yape->>'qrText' from settings), '0002010102113944', 'guarda el texto del QR');
select t.fails($$select save_settings('{"business": {"yape": {"phone": "12"}}}')$$, 'El celular de Yape debe tener 9 dígitos');
reset role;
select t.eq((select count(*) from activity where detail like '%QR de Yape%') >= 1, true, 'bitácora: QR de Yape');
