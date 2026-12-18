-- Etapa R, bloque 184: tope mensual de consultas a la IA (función de Supabase `ai-proxy`, supabase/functions/ai-proxy/).
-- La función de borde llama a estas dos funciones con la sesión de quien dicta (su JWT), así que valen las reglas de
-- siempre: solo personal activo con «Ver y editar productos» cuenta una consulta. El tope lo fija la función
-- (AI_MONTHLY_LIMIT, por defecto 300) y la base lo hace cumplir de forma atómica, sin carreras entre dos celulares.
--
-- - ai_usage: una fila por mes («AAAA-MM», mes de Lima) con las consultas contadas. Solo la lee quien tiene
--   «Configuración del negocio»; nadie escribe directo: se cuenta con ai_consume_query / ai_release_query.
-- - ai_consume_query(p_limit): suma una consulta si no se pasó el tope; devuelve {allowed, used, limit, month}.
-- - ai_release_query(): devuelve una consulta (cuando Anthropic falló y no hubo respuesta), sin bajar de 0.
-- El negocio es uno solo por proyecto (como settings), por eso no hay columna de negocio.

create table ai_usage (
  month text primary key check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  queries integer not null default 0 check (queries >= 0),
  updated_at timestamptz not null default now()
);
alter table ai_usage enable row level security;
create policy "configuración ve el uso de la IA" on ai_usage for select to authenticated using (has_permission('configuracion'));
grant select on ai_usage to authenticated;

create or replace function pos_ai_month() returns text
language sql stable set search_path = public, pg_temp as $$ select to_char(pos_lima_today(), 'YYYY-MM') $$;

create or replace function ai_consume_query(p_limit integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_month text := pos_ai_month();
  v_used integer;
begin
  if not is_staff() then raise exception 'Usuario sin perfil activo en la tienda'; end if;
  if not has_permission('productos') then raise exception 'No tienes permiso para usar la IA al registrar productos'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 100000 then raise exception 'El tope mensual debe estar entre 1 y 100000'; end if;
  insert into ai_usage (month, queries) values (v_month, 1)
  on conflict (month) do update set queries = ai_usage.queries + 1, updated_at = now()
    where ai_usage.queries < p_limit
  returning queries into v_used;
  if v_used is null then
    select queries into v_used from ai_usage where month = v_month;
    return jsonb_build_object('allowed', false, 'used', v_used, 'limit', p_limit, 'month', v_month);
  end if;
  return jsonb_build_object('allowed', true, 'used', v_used, 'limit', p_limit, 'month', v_month);
end;
$$;

create or replace function ai_release_query() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_staff() then raise exception 'Usuario sin perfil activo en la tienda'; end if;
  update ai_usage set queries = greatest(queries - 1, 0), updated_at = now() where month = pos_ai_month();
end;
$$;

revoke execute on function pos_ai_month(), ai_consume_query(integer), ai_release_query() from public, anon;
grant execute on function pos_ai_month(), ai_consume_query(integer), ai_release_query() to authenticated;
