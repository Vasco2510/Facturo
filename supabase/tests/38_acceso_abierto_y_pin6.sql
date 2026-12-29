-- Pruebas de 0038 (bloques 245–246: acceso abierto temporal y PIN de 6 dígitos). Corre después de 37.
-- Usa la dueña d0 y Beto vendedor (d3) de las pruebas anteriores. 01 dejó el acceso abierto apagado.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos ──
select t.eq(has_function_privilege('anon', 'public.set_open_access(boolean)', 'execute'), false, 'anon no cambia el acceso');
select t.eq(has_function_privilege('authenticated', 'public.set_open_access(boolean)', 'execute'), true, 'authenticated llama (adentro se exige dueño)');
select t.eq(has_function_privilege('authenticated', 'public.pos_open_access_on()', 'execute'), false, 'interna');
select t.eq(has_function_privilege('authenticated', 'public.pos_pin_problem(text)', 'execute'), false, 'interna');
select t.eq(has_table_privilege('authenticated', 'public.open_access_reviewed', 'select'), false, 'la lista de revisados no se lee directo');
select t.eq((select column_default from information_schema.columns where table_name = 'settings' and column_name = 'open_access'), 'true', 'en el proyecto real nace prendido');

-- ── Solo el dueño lo cambia ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select set_open_access(true)$$, 'Solo el dueño');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.fails($$select set_open_access(null)$$, 'Falta decir');
select t.eq(set_open_access(true), true, 'la dueña lo prende');
reset role;
select t.eq((select open_access from settings), true, 'quedó prendido');
select t.eq((select count(*) from activity_log where detail like 'Prendió el acceso abierto%'), 1::bigint, 'queda en la bitácora');

-- ── Cuenta nueva: entra activa como vendedor con venta, productos y precios ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000038a1', 'visita@tienda.test');
select t.eq((select active from profiles where id = '00000000-0000-0000-0000-0000000038a1'), false, 'el trigger la crea desactivada');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000038a1', false);
set role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'active') || ':' || (r->>'open_access') || ':' || (r->>'became_owner') from claim_business_owner() r),
            'vendedor:true:true:false', 'activa por el acceso abierto, sin volverse dueña');
select t.eq(has_permission('vender'), true, 'puede vender');
select t.eq(has_permission('productos'), true, 'puede registrar productos');
select t.eq(has_permission('cambiar_precios'), true, 'puede cambiar precios');
select t.eq(has_permission('anular_devolver'), false, 'no anula');
select t.eq(has_permission('ajustar_stock'), false, 'no ajusta stock');
select t.eq(has_permission('gestionar_equipo'), false, 'no toca el equipo');
select t.eq(has_permission('ver_finanzas'), false, 'no ve finanzas');
select t.eq((select r->>'open_access' from claim_business_owner() r), 'false', 'la segunda vez ya no es nuevo');
reset role;
select t.eq((select count(*) from activity_log where detail like 'visita entró con el acceso abierto (visita@tienda.test)%'), 1::bigint, 'bitácora con su correo');

-- ── Desactivada por el equipo: no vuelve sola ──
update profiles set active = false where id = '00000000-0000-0000-0000-0000000038a1';
set role authenticated;
select t.eq((select r->>'active' from claim_business_owner() r), 'false', 'sigue desactivada');
reset role;

-- ── Un perfil que ya existía y estaba desactivado (revisado al aplicar 0038) no se activa ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000038a2', 'antiguo@tienda.test');
insert into open_access_reviewed (user_id) values ('00000000-0000-0000-0000-0000000038a2');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000038a2', false);
set role authenticated;
select t.eq((select r->>'active' from claim_business_owner() r), 'false', 'el revisado espera al equipo');
reset role;

-- ── Con invitación: sigue el camino de siempre (desactivada hasta que la activen) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_team_invite(null, 'invitada38@tienda.test', 'Invitada 38', 'vendedor', '["vender"]');
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000038a3', 'invitada38@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000038a3', false);
set role authenticated;
select t.eq((select (r->>'invited') || ':' || (r->>'active') || ':' || (r->>'open_access') from claim_business_owner() r), 'true:false:false',
            'la invitación manda: espera que el equipo la active');
reset role;

-- ── Apagado: las cuentas nuevas esperan, como antes ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq(set_open_access(false), false, 'la dueña lo apaga');
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000038a4', 'tarde@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000038a4', false);
set role authenticated;
select t.eq((select r->>'active' from claim_business_owner() r), 'false', 'apagado: queda desactivada');
reset role;
-- Y aunque después lo prendan, esa cuenta ya fue revisada.
update settings set open_access = true;
set role authenticated;
select t.eq((select r->>'active' from claim_business_owner() r), 'false', 'revisada con el acceso apagado: no se activa después');
reset role;
update settings set open_access = false;

-- ── PIN de 6 dígitos ──
select t.eq(pos_pin_problem('123456'), null::text, '6 números: bien');
select t.eq(pos_pin_problem('1234'), 'El PIN debe tener 6 dígitos (solo números)', '4 ya no');
select t.eq(pos_pin_problem('12345a'), 'El PIN debe tener 6 dígitos (solo números)', 'solo números');
select t.eq(pos_pin_problem(null), 'El PIN debe tener 6 dígitos (solo números)', 'vacío');
select t.eq(pos_pin_problem('000000'), 'Elige un PIN que no sea el mismo número seis veces', 'seis iguales no');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select set_user_pin(auth.uid(), '2468')$$, '6 dígitos');
select set_user_pin(auth.uid(), '246813');
select t.eq((select result from check_my_pin('246813')), 'ok', 'entra con su PIN de 6');
reset role;
