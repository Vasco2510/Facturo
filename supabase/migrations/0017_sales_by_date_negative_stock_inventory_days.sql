-- Decimoquinta tanda (bloques 100 a 102): ventas por fecha, stock negativo y días de inventario por categoría.
-- Mismas reglas que la app (src/domain/salesByDate.ts, negativeStock.ts, inventoryDays.ts). Solo lectura y solo admin.
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.

-- ───────────────────────── Ventas por fecha (bloque 100) ─────────────────────────
-- Una fila por día de Lima del período (también los días sin ventas, en cero), del más viejo al más nuevo, y al final
-- una fila de total con day nulo. Como el reporte de ventas: solo vigentes, neto ya con descuentos y menos lo devuelto.
-- - average_ticket_cents: neto / tickets, redondeado (nulo sin tickets).
-- - items_per_ticket: unidades vendidas de productos por unidad (no kg; un combo cuenta como uno) por ticket, un decimal.
-- - margin_cents: ganancia de los productos con costo en todas sus líneas del día (del período, en el total); nulo si
--   ninguno lo tiene.
-- Como la app, el período se corta a 366 días desde p_from (truncated = true en todas las filas).
create or replace function report_sales_by_date(p_from date, p_to date)
returns table (day date, tickets bigint, net_cents bigint, average_ticket_cents bigint, items_per_ticket numeric,
               margin_cents bigint, truncated boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_to date;
  v_cut boolean;
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  v_cut := p_to > p_from + 365;
  v_to := least(p_to, p_from + 365);
  return query
  with l as (
    select rl.day as d, rl.sale_id, rl.product_id, rl.quantity, rl.net_cents, rl.cost_cents, coalesce(p.unit, 'und') <> 'kg' as per_unit
    from report_lines rl left join products p on p.id = rl.product_id
    where rl.day between p_from and v_to
  ), per_day_product as (
    select l.d, l.product_id, sum(l.net_cents) as net,
           case when bool_and(l.cost_cents is not null) then sum(l.net_cents) - sum(l.cost_cents) end as margin
    from l group by l.d, l.product_id
  ), per_product as (
    select l.product_id, case when bool_and(l.cost_cents is not null) then sum(l.net_cents) - sum(l.cost_cents) end as margin
    from l group by l.product_id
  ), days as (
    select g::date as d from generate_series(p_from, v_to, interval '1 day') g
  ), by_day as (
    select days.d,
           (select count(distinct l.sale_id) from l where l.d = days.d) as n,
           (select coalesce(sum(l.net_cents), 0) from l where l.d = days.d) as net,
           (select coalesce(sum(l.quantity) filter (where l.per_unit), 0) from l where l.d = days.d) as items,
           (select sum(x.margin) from per_day_product x where x.d = days.d) as margin
    from days
  ), total as (
    select null::date as d,
           (select count(distinct l.sale_id) from l) as n,
           (select coalesce(sum(l.net_cents), 0) from l) as net,
           (select coalesce(sum(l.quantity) filter (where l.per_unit), 0) from l) as items,
           (select sum(x.margin) from per_product x) as margin
  )
  select r.d, r.n, r.net::bigint,
         case when r.n > 0 then round(r.net::numeric / r.n)::bigint end,
         case when r.n > 0 then round(r.items / r.n, 1) end,
         r.margin::bigint, v_cut
  from (select * from by_day union all select * from total) r
  order by r.d nulls last;
end;
$$;

-- ───────────────────────── Stock negativo (bloque 101) ─────────────────────────
-- Productos activos (no combos) con stock bajo cero. since es el primer movimiento de la racha final con saldo bajo cero
-- (desde ahí no volvió a subir a cero o más); nulo si ningún movimiento lo explica. movements_since cuenta esa racha.
-- Primero los más antiguos; los que no tienen fecha, al final.
create view negative_stock with (security_invoker = true) as
with last_ok as (
  select m.product_id, max(m.created_at) as at from stock_movements m where m.stock_after >= 0 group by m.product_id
)
select p.id as product_id, p.barcode, p.name, p.unit, p.stock,
       -p.stock as missing,
       min(m.created_at) as since,
       count(m.id) as movements_since
from products p
left join last_ok lo on lo.product_id = p.id
left join stock_movements m on m.product_id = p.id and m.stock_after < 0 and m.created_at > coalesce(lo.at, '-infinity'::timestamptz)
where p.active and p.stock < 0 and not pos_is_combo(p.id) and is_admin()
group by p.id
order by min(m.created_at) nulls last, -p.stock desc, p.name;

-- ───────────────────────── Días de inventario por categoría (bloque 102) ─────────────────────────
-- Por categoría: stock positivo al costo actual, costo de lo vendido por día en los últimos p_window_days días (hasta
-- hoy en Lima; vigentes menos lo devuelto, un combo cuenta como sus partes con pos_sold_lines) y cuántos días alcanza.
-- Los combos no entran (no tienen stock propio). Un producto inactivo sin ventas en la ventana, o sin stock y sin ventas,
-- no cuenta. Los productos sin costo se cuentan aparte (without_cost). days es nulo si no se vendió nada con costo.
-- Primero lo que más tarda en venderse (nulo arriba), luego más stock.
create or replace function report_inventory_days(p_window_days integer default 30)
returns table (category text, stock_at_cost_cents bigint, sold_cost_per_day_cents bigint, days bigint, without_cost bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := pos_lima_today();
begin
  if not is_admin() then raise exception 'Solo un administrador ve el inventario valorizado'; end if;
  if p_window_days is null or p_window_days < 1 or p_window_days > 365 then raise exception 'Elige entre 1 y 365 días'; end if;
  return query
  with sold as (
    select x.product_id, sum(x.quantity) as qty from pos_sold_lines(v_today - (p_window_days - 1), v_today) x group by x.product_id
  ), prod as (
    select coalesce(nullif(btrim(p.category), ''), 'Sin categoría') as cat, p.cost_cents,
           greatest(p.stock, 0) as stock, coalesce(s.qty, 0) as qty
    from products p left join sold s on s.product_id = p.id
    where not pos_is_combo(p.id)
      and (p.active or coalesce(s.qty, 0) > 0)
      and (greatest(p.stock, 0) > 0 or coalesce(s.qty, 0) > 0)
  ), g as (
    select prod.cat,
           coalesce(sum(prod.stock * prod.cost_cents), 0) as stock_cost,
           coalesce(sum(prod.qty * prod.cost_cents), 0) / p_window_days as per_day,
           count(*) filter (where prod.cost_cents is null) as wc
    from prod group by prod.cat
  )
  select g.cat, round(g.stock_cost)::bigint, round(g.per_day)::bigint,
         case when g.per_day > 0 then round(g.stock_cost / g.per_day)::bigint end, g.wc
  from g
  order by case when g.per_day > 0 then round(g.stock_cost / g.per_day) end desc nulls first, round(g.stock_cost) desc, g.cat;
end;
$$;

revoke execute on function report_sales_by_date(date, date), report_inventory_days(integer) from public, anon;
grant execute on function report_sales_by_date(date, date), report_inventory_days(integer) to authenticated;
grant select on negative_stock to authenticated;
