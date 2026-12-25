-- Etapa S (bloque 172): lo que cambia en Supabase real frente al Postgres de las pruebas.
-- 00_supabase_stub.sql imita los privilegios por defecto de Supabase (todo para anon y authenticated en lo nuevo de
-- public) y pone pgcrypto en el esquema extensions; aquí se comprueba que las migraciones lo neutralizan.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Lo que se cree después de 0001 nace cerrado para anon y authenticated ──
create table public.zz_prueba_privilegios (x integer);
create function public.zz_prueba_funcion() returns integer language sql as $$ select 1 $$;
create sequence public.zz_prueba_secuencia;
select t.eq(has_table_privilege('anon', 'public.zz_prueba_privilegios', 'select'), false, 'anon no lee una tabla nueva');
select t.eq(has_table_privilege('authenticated', 'public.zz_prueba_privilegios', 'select'), false, 'authenticated no lee una tabla nueva');
select t.eq(has_table_privilege('authenticated', 'public.zz_prueba_privilegios', 'truncate'), false, 'authenticated no vacía una tabla nueva');
select t.eq(has_table_privilege('service_role', 'public.zz_prueba_privilegios', 'select'), true, 'service_role conserva sus permisos');
select t.eq(has_sequence_privilege('anon', 'public.zz_prueba_secuencia', 'usage'), false, 'anon no usa una secuencia nueva');
select t.eq((select count(*) from pg_proc p, aclexplode(p.proacl) a
              where p.oid = 'public.zz_prueba_funcion()'::regprocedure and a.grantee in ('anon'::regrole, 'authenticated'::regrole)),
            0::bigint, 'una función nueva no da permiso explícito a anon ni a authenticated');
drop table public.zz_prueba_privilegios;
drop function public.zz_prueba_funcion();
drop sequence public.zz_prueba_secuencia;

-- ── Ninguna tabla, vista o secuencia de public da algo a anon ──
select t.eq((select count(*) from pg_class c, aclexplode(c.relacl) a
              where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'S') and a.grantee = 'anon'::regrole),
            0::bigint, 'anon sin permisos en public');
-- El número de venta sale de una secuencia que solo usan las funciones (security definer).
select t.eq(has_sequence_privilege('authenticated', 'public.sale_number_seq', 'usage'), false, 'authenticated no avanza el número de venta');

-- ── pgcrypto en el esquema extensions: el PIN se guarda y se verifica igual ──
select t.eq((select n.nspname::text from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto'),
            'extensions', 'pgcrypto vive en extensions, como en Supabase');
select t.eq(to_regprocedure('public.crypt(text,text)') is null, true, 'crypt no está en public');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select set_user_pin('00000000-0000-0000-0000-0000000000d0', '432100');
select t.eq((select ok from authorize_action('00000000-0000-0000-0000-0000000000d0', 'descuentos', '432100')), true, 'el PIN se verifica con pgcrypto de extensions');
reset role;
