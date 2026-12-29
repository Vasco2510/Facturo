-- SOLO PARA PROBAR EN UN POSTGRES LOCAL VACÍO. No se usa en Supabase (allí ya existen).
-- Imita lo mínimo de Supabase: roles, auth.users, auth.uid() y el esquema storage.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner uuid);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to authenticated;
grant usage on schema public to anon, authenticated;
-- Como Supabase: todo lo nuevo de public nace con permisos para anon, authenticated y service_role
-- (0001 se los quita a anon y authenticated; la prueba de abajo, en tests/20_*, lo comprueba).
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
-- Como Supabase: pgcrypto vive en el esquema extensions (las funciones con PIN lo ponen en su search_path).
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
