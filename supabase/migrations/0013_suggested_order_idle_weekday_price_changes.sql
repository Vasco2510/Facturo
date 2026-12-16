-- Undécima tanda (bloques 80 a 83): pedido por ventas, productos sin movimiento, ventas por día de la semana
-- y reporte de cambios de precio. Todo es de solo lectura.

-- Cantidades vendidas por línea en días de Lima [p_from, p_to]: ventas vigentes menos lo devuelto de esa venta;
-- un combo cuenta como venta de sus partes (las guardadas en la línea).
create or replace function pos_sold_lines(p_from date, p_to date)
returns table (product_id uuid, quantity numeric, sold_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with l as (
    select si.product_id, si.combo, s.created_at,
           si.quantity - coalesce((select sum(ri.quantity) from sale_return_items ri join sale_returns r on r.id = ri.return_id
                                   where r.sale_id = s.id and ri.product_id = si.product_id), 0) as qty
    from sales s join sale_items si on si.sale_id = s.id
    where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date between p_from and p_to
  )
  select l.product_id, l.qty, l.created_at from l where l.qty > 0 and l.combo is null
  union all
  select (c->>'product_id')::uuid, round(l.qty * (c->>'quantity')::numeric, 3), l.created_at
  from l cross join lateral jsonb_array_elements(l.combo) c where l.qty > 0 and l.combo is not null
$$;

-- Proveedor de cada producto: el habitual o, si no tiene, el de su última recepción (si ese nombre está en la lista).
create or replace function pos_product_supplier(p_product uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select p.supplier_id from products p where p.id = p_product),
    (select sp.id from stock_movements m join suppliers sp on lower(btrim(sp.name)) = lower(btrim(m.supplier))
     where m.product_id = p_product and m.type = 'purchase' and m.supplier is not null
     order by m.created_at desc limit 1))
$$;

-- ───────────────────────── Pedido por ventas (bloque 80) ─────────────────────────

-- Para cubrir p_cover_days según la venta diaria promedio de los últimos p_window_days días, sin bajar del mínimo.
-- Por unidad redondea hacia arriba a enteros; por kg, a 3 decimales. Los combos no se piden.
create or replace function report_suggested_order(p_cover_days integer default 7, p_window_days integer default 28)
returns table (supplier_id uuid, supplier_name text, product_id uuid, barcode text, name text, unit text,
               stock numeric, min_stock numeric, sold numeric, daily_avg numeric, quantity numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := pos_lima_today();
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if p_cover_days is null or p_cover_days < 1 or p_cover_days > 60 then raise exception 'Elige entre 1 y 60 días'; end if;
  if p_window_days is null or p_window_days < 7 or p_window_days > 365 then raise exception 'La historia debe ser de 7 a 365 días'; end if;
  return query
  with sold as (
    select x.product_id, round(sum(x.quantity), 3) as qty from pos_sold_lines(v_today - (p_window_days - 1), v_today) x group by x.product_id
  ), calc as (
    select p.*, coalesce(so.qty, 0) as sold_qty, round(coalesce(so.qty, 0) / p_window_days, 3) as avg_qty
    from products p left join sold so on so.product_id = p.id
    where p.active and not pos_is_combo(p.id)
  ), need as (
    select c.*, greatest(c.avg_qty * p_cover_days, c.min_stock) - greatest(c.stock, 0) as raw from calc c
  )
  select pos_product_supplier(n.id), sp.name, n.id, n.barcode, n.name, n.unit, n.stock, n.min_stock, n.sold_qty, n.avg_qty,
         case when n.unit = 'kg' then ceil(round(n.raw * 1000, 3)) / 1000 else ceil(round(n.raw, 3)) end
  from need n left join suppliers sp on sp.id = pos_product_supplier(n.id)
  where n.raw > 0
  order by sp.name nulls last, n.avg_qty desc, n.name;
end;
$$;

-- ───────────────────────── Productos sin movimiento (bloque 81) ─────────────────────────

-- Activos con stock sin ventas desde hace p_days días (como la app: última venta antes de hoy menos p_days), de mayor a menor valor al costo. Solo admin.
create or replace function report_idle_products(p_days integer default 30)
returns table (product_id uuid, barcode text, name text, category text, unit text, stock numeric,
               value_at_cost_cents bigint, value_at_price_cents bigint, last_sold_at timestamptz, days_without_sale integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := pos_lima_today();
begin
  if not is_admin() then raise exception 'Solo un administrador ve el inventario valorizado'; end if;
  if p_days is null or p_days < 1 or p_days > 365 then raise exception 'Elige entre 1 y 365 días'; end if;
  return query
  with lastsale as (select x.product_id, max(x.sold_at) as last_at from pos_sold_lines('2000-01-01', v_today) x group by x.product_id)
  select p.id, p.barcode, p.name, coalesce(nullif(btrim(p.category), ''), 'Sin categoría'), p.unit, p.stock,
         case when p.cost_cents is null then null else round(p.stock * p.cost_cents)::bigint end,
         round(p.stock * p.price_cents)::bigint,
         l.last_at, case when l.last_at is null then null else (v_today - (l.last_at at time zone 'America/Lima')::date) end
  from products p left join lastsale l on l.product_id = p.id
  where p.active and not pos_is_combo(p.id) and p.stock > 0
    and (l.last_at is null or (l.last_at at time zone 'America/Lima')::date < v_today - p_days)
  order by case when p.cost_cents is null then -1 else round(p.stock * p.cost_cents) end desc, round(p.stock * p.price_cents) desc, p.name;
end;
$$;

-- ───────────────────────── Ventas por día de la semana (bloque 82) ─────────────────────────

-- 1 = lunes … 7 = domingo. El mejor día va por el promedio por día. Solo admin.
create or replace function report_by_weekday(p_from date, p_to date)
returns table (weekday integer, label text, days integer, sales_count bigint, net_cents bigint,
               average_ticket_cents bigint, per_day_cents bigint, best boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  with d as (
    select extract(isodow from g)::integer as wd, count(*)::integer as n
    from generate_series(p_from, p_to, interval '1 day') g group by 1
  ), s as (
    select extract(isodow from (x.created_at at time zone 'America/Lima'))::integer as wd, count(*) as n,
           sum(x.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = x.id), 0)) as net
    from sales x where x.status = 'completed' and (x.created_at at time zone 'America/Lima')::date between p_from and p_to
    group by 1
  ), wrows as (
    select w, (array['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'])[w] as lbl,
           coalesce(d.n, 0) as nd, coalesce(s.n, 0)::bigint as ns, coalesce(s.net, 0)::bigint as net
    from generate_series(1, 7) w left join d on d.wd = w left join s on s.wd = w
  ), calc as (
    select r.*, case when r.ns > 0 then round(r.net::numeric / r.ns)::bigint end as avg_t,
           case when r.nd > 0 then round(r.net::numeric / r.nd)::bigint end as per_day
    from wrows r
  )
  select c.w, c.lbl, c.nd, c.ns, c.net, c.avg_t, c.per_day,
         c.w = (select c2.w from calc c2 where c2.ns > 0 order by c2.per_day desc, c2.w limit 1)
  from calc c order by c.w;
end;
$$;

-- ───────────────────────── Cambios de precio (bloque 83) ─────────────────────────

-- Cambios en días de Lima [p_from, p_to], del más nuevo al más viejo; opcionalmente de un producto. Solo admin.
create or replace function report_price_changes(p_from date, p_to date, p_product uuid default null)
returns table (id uuid, created_at timestamptz, product_id uuid, barcode text, name text,
               old_price_cents integer, new_price_cents integer, change_pct numeric, user_name text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los cambios de precio'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  select c.id, c.created_at, c.product_id, p.barcode, p.name, c.old_price_cents, c.new_price_cents,
         case when c.old_price_cents > 0 then round((c.new_price_cents - c.old_price_cents) * 100.0 / c.old_price_cents, 1) end,
         coalesce(pr.display_name, 'Sistema')
  from price_changes c join products p on p.id = c.product_id left join profiles pr on pr.id = c.user_id
  where c.old_price_cents <> c.new_price_cents
    and (p_product is null or c.product_id = p_product)
    and (c.created_at at time zone 'America/Lima')::date between p_from and p_to
  order by c.created_at desc, c.id;
end;
$$;

-- ───────────────────────── Permisos ─────────────────────────

revoke execute on function pos_sold_lines(date, date), pos_product_supplier(uuid), report_suggested_order(integer, integer),
  report_idle_products(integer), report_by_weekday(date, date), report_price_changes(date, date, uuid) from public, anon;
grant execute on function report_suggested_order(integer, integer), report_idle_products(integer), report_by_weekday(date, date),
  report_price_changes(date, date, uuid) to authenticated;
