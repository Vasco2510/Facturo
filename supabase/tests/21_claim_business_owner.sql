-- Pruebas de 0022 (bloque 173: el primer usuario que entra a un negocio vacío queda como dueño). Corre después de 20.
-- Usuarios de antes: la dueña d0, el admin 'a' y Beto vendedor (d3). El negocio vacío se prueba dentro de una
-- transacción que se revierte.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── La regla, sola ──
select t.eq(pos_claim_owner_allowed(false, 0, 'cajero'), true, 'negocio vacío: queda como dueño');
select t.eq(pos_claim_owner_allowed(true, 0, 'cajero'), false, 'con dueño, no');
select t.eq(pos_claim_owner_allowed(false, 1, 'cajero'), false, 'con más gente, no');
select t.eq(pos_claim_owner_allowed(false, 0, 'admin'), false, 'el admin de una base de antes no se toca');
select t.eq(pos_claim_owner_allowed(null, null, null), false, 'sin datos, no');

-- ── Permisos: anon no la llama; sin sesión, error claro ──
select t.eq(has_function_privilege('anon', 'public.claim_business_owner()', 'execute'), false, 'anon no reclama el negocio');
select t.eq(has_function_privilege('authenticated', 'public.claim_business_owner()', 'execute'), true, 'authenticated sí');
select set_config('request.jwt.claim.sub', '', false);
set role authenticated;
select t.fails($$select claim_business_owner()$$, 'Sin sesión');
reset role;

-- ── Con dueña: nada cambia ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'active') || ':' || (r->>'became_owner') from claim_business_owner() r),
            'vendedor:true:false', 'el vendedor sigue vendedor');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'became_owner') || ':' || (r->>'display_name') from claim_business_owner() r),
            'owner:false:Dueña', 'la dueña sigue dueña, sin anotar nada');
reset role;
select t.eq((select count(*) from activity_log where detail like '%quedó como dueño%'), 0::bigint, 'sin nota en la bitácora');

-- ── Usuario de Auth sin perfil (creado antes de las migraciones): se le crea, desactivado porque hay dueña ──
begin;
set local session_replication_role = replica; -- sin el trigger handle_new_user, como si no existiera
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e9', 'nuevo@tienda.test');
set local session_replication_role = origin;
select t.eq((select count(*) from profiles where id = '00000000-0000-0000-0000-0000000000e9'), 0::bigint, 'todavía sin perfil');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e9', true);
set local role authenticated;
select t.eq((select r->>'display_name' || ':' || (r->>'role') || ':' || (r->>'active') from claim_business_owner() r),
            'nuevo:vendedor:false', 'perfil creado como vendedor desactivado');
reset role;
rollback;

-- ── Negocio vacío: el primero queda como dueño; el segundo no ──
begin;
set local session_replication_role = replica; -- borra todo el equipo sin revisar las referencias (se revierte)
delete from user_pins;
delete from profiles;
set local session_replication_role = origin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'primera@tienda.test');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e2', 'segundo@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', true);
set local role authenticated;
-- Hay dos perfiles (el trigger los creó como cajeros activos, sin dueño): no es un negocio vacío.
select t.eq((select r->>'became_owner' from claim_business_owner() r), 'false', 'con dos perfiles nadie reclama');
reset role;
set local session_replication_role = replica;
delete from profiles where id = '00000000-0000-0000-0000-0000000000e2';
delete from auth.users where id = '00000000-0000-0000-0000-0000000000e2';
set local session_replication_role = origin;
set local role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'active') || ':' || (r->>'became_owner') from claim_business_owner() r),
            'owner:true:true', 'la primera queda como dueña');
select t.eq((select r->>'became_owner' from claim_business_owner() r), 'false', 'la segunda vez no cambia nada');
reset role;
select t.eq((select jsonb_array_length(permissions) from profiles where id = '00000000-0000-0000-0000-0000000000e1'), 17, 'con todos los permisos');
select t.eq((select count(*) from activity_log where kind = 'equipo' and detail = 'primera quedó como dueño del negocio (primer usuario)'
               and user_id = '00000000-0000-0000-0000-0000000000e1'), 1::bigint, 'anotado en la bitácora');
-- Quien llega después nace vendedor desactivado (handle_new_user) y no reclama nada.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e3', 'tercero@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e3', true);
set local role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'active') || ':' || (r->>'became_owner') from claim_business_owner() r),
            'vendedor:false:false', 'el que llega después espera que lo activen');
reset role;
rollback;
select t.eq((select role::text from profiles where id = '00000000-0000-0000-0000-0000000000d0'), 'owner', 'todo vuelve como estaba');
