-- Decimotercera tanda (bloques 90 a 93): mapa de calor día × hora, clientes que dejaron de venir, historial de la meta
-- diaria y motivos de devoluciones y anulaciones. Todo es de solo lectura y solo para admin.

-- ───────────────────────── Mapa de calor (bloque 90) ─────────────────────────
-- Neto (vigentes menos lo devuelto de cada venta) por día de la semana (1 = lunes) y hora de Lima. Solo casillas con ventas.
create or replace function report_heatmap(p_from date, p_to date)
returns table (weekday integer, hour integer, sales_count bigint, net_cents bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  select extract(isodow from (x.created_at at time zone 'America/Lima'))::integer,
         extract(hour from (x.created_at at time zone 'America/Lima'))::integer,
         count(*),
         sum(x.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = x.id), 0))::bigint
  from sales x
  where x.status = 'completed' and (x.created_at at time zone 'America/Lima')::date between p_from and p_to
  group by 1, 2 order by 1, 2;
end;
$$;

-- ───────────────────────── Clientes que dejaron de venir (bloque 91) ─────────────────────────
-- 2 o más compras vigentes y la última antes de hoy menos p_days (el mismo corte que "sin movimiento"). Por gasto.
create or replace function report_lapsed_customers(p_days integer default 30)
returns table (doc_type doc_type, doc_number text, name text, sales_count bigint, spent_cents bigint, last_at timestamptz, days_away integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := pos_lima_today();
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_days is null or p_days < 7 or p_days > 365 then raise exception 'Elige entre 7 y 365 días'; end if;
  return query
  select cs.doc_type, cs.doc_number, cs.name, cs.sales_count, cs.spent_cents, cs.last_at,
         (v_today - (cs.last_at at time zone 'America/Lima')::date)::integer
  from customer_summaries cs
  where cs.sales_count >= 2 and cs.last_at is not null and (cs.last_at at time zone 'America/Lima')::date < v_today - p_days
  order by cs.spent_cents desc, 7, cs.doc_number;
end;
$$;

-- ───────────────────────── Historial de la meta diaria (bloque 92) ─────────────────────────
-- Cada día de [p_from, p_to] (hasta 366) con el neto de la barra de la caja (vendido ese día menos devuelto ese día) frente a
-- la meta guardada. best_streak y current_streak se repiten en cada fila. Sin meta, no devuelve filas.
create or replace function report_goal_history(p_from date, p_to date)
returns table (day date, net_cents bigint, pct integer, reached boolean, best_streak integer, current_streak integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_goal integer;
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  if p_to - p_from >= 366 then raise exception 'Elige hasta 366 días'; end if;
  select st.daily_goal_cents into v_goal from settings st;
  if v_goal is null then return; end if;
  return query
  with days as (
    select g::date as d from generate_series(p_from, p_to, interval '1 day') g
  ), net as (
    select dd.d,
           (coalesce((select sum(s.total_cents) from sales s where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date = dd.d), 0)
          - coalesce((select sum(r.refund_cents) from sale_returns r where (r.created_at at time zone 'America/Lima')::date = dd.d), 0))::bigint as n
    from days dd
  ), marked as (
    select x.d, x.n, floor(greatest(x.n, 0) * 100.0 / v_goal)::integer as p, greatest(x.n, 0) >= v_goal as ok from net x
  ), islands as (
    select m.*, m.d - (row_number() over (partition by m.ok order by m.d))::integer as grp from marked m
  ), runs as (
    select i.grp, count(*)::integer as len, max(i.d) as last_d from islands i where i.ok group by i.grp
  )
  select m.d, m.n, m.p, m.ok,
         coalesce((select max(r.len) from runs r), 0),
         coalesce((select r.len from runs r where r.last_d = p_to), 0)
  from marked m order by m.d desc;
end;
$$;

-- ───────────────────────── Motivos de devoluciones y anulaciones (bloque 93) ─────────────────────────
-- Clave del motivo: minúsculas, sin tildes y sin espacios de más (igual que reasonKey en la app).
create or replace function pos_reason_key(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(translate(lower(coalesce(p, '')), 'áéíóúüàèìòùäëïöñ', 'aeiouuaeiouaeion'), '\s+', ' ', 'g'))
$$;

-- Una devolución cuenta el día en que se hizo; una anulación, el día en que se anuló. Se muestra el texto más reciente.
create or replace function report_reasons(p_from date, p_to date)
returns table (kind text, reason text, times bigint, amount_cents bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  with ev as (
    select 'devolucion'::text as k, coalesce(nullif(btrim(regexp_replace(r.reason, '\s+', ' ', 'g')), ''), 'Sin motivo') as txt,
           r.created_at as at, r.refund_cents::bigint as cents
    from sale_returns r where (r.created_at at time zone 'America/Lima')::date between p_from and p_to
    union all
    select 'anulacion', coalesce(nullif(btrim(regexp_replace(coalesce(s.void_reason, ''), '\s+', ' ', 'g')), ''), 'Sin motivo'),
           s.voided_at, s.total_cents::bigint
    from sales s where s.status = 'voided' and s.voided_at is not null and (s.voided_at at time zone 'America/Lima')::date between p_from and p_to
  )
  select e.k, (array_agg(e.txt order by e.at desc))[1], count(*), sum(e.cents)::bigint
  from ev e group by e.k, pos_reason_key(e.txt)
  order by 3 desc, 4 desc, 1, 2;
end;
$$;

-- Productos más devueltos en [p_from, p_to].
create or replace function report_returned_products(p_from date, p_to date)
returns table (product_id uuid, name text, quantity numeric, times bigint, amount_cents bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  select ri.product_id, (array_agg(ri.name order by r.created_at desc))[1], sum(ri.quantity), count(*), sum(ri.amount_cents)::bigint
  from sale_returns r join sale_return_items ri on ri.return_id = r.id
  where (r.created_at at time zone 'America/Lima')::date between p_from and p_to
  group by ri.product_id order by 4 desc, 5 desc, 2;
end;
$$;

revoke execute on function report_heatmap(date, date), report_lapsed_customers(integer), report_goal_history(date, date),
  report_reasons(date, date), report_returned_products(date, date), pos_reason_key(text) from public, anon;
grant execute on function report_heatmap(date, date), report_lapsed_customers(integer), report_goal_history(date, date),
  report_reasons(date, date), report_returned_products(date, date), pos_reason_key(text) to authenticated;
