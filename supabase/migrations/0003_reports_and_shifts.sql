-- Segunda tanda: vistas de reportes (bloque 33) y turnos de caja (bloque 34).
-- Mismas reglas que la app (src/domain/reports.ts y src/domain/shifts.ts). Día y hora locales de Lima.

-- ───────────────────────── Reportes ─────────────────────────
-- Una fila por producto de cada venta vigente: lo cobrado (con descuentos) menos lo reembolsado de esa venta,
-- aunque la devolución haya sido otro día. El costo es el actual del producto (guía, no contabilidad).
-- Solo los administradores ven filas (en la app, Reportes está dentro de Admin).

create view report_lines with (security_invoker = true) as
with returned as (
  select r.sale_id, ri.product_id, sum(ri.quantity) as qty, sum(ri.amount_cents) as cents
  from sale_returns r join sale_return_items ri on ri.return_id = r.id
  group by 1, 2
)
select s.id as sale_id,
       (s.created_at at time zone 'America/Lima')::date as day,
       extract(hour from s.created_at at time zone 'America/Lima')::integer as hour,
       l.product_id,
       coalesce(p.name, l.name) as name,
       coalesce(nullif(trim(p.category), ''), 'Sin categoría') as category,
       l.quantity - coalesce(rt.qty, 0) as quantity,
       l.paid_cents - coalesce(rt.cents, 0)::integer as net_cents,
       case when p.cost_cents is null then null
            else round(p.cost_cents * (l.quantity - coalesce(rt.qty, 0)))::integer end as cost_cents
from sales s
cross join lateral sale_item_paid(s.id) l
left join products p on p.id = l.product_id
left join returned rt on rt.sale_id = s.id and rt.product_id = l.product_id
where s.status = 'completed' and is_admin();

-- Por día y producto. Para un rango, sumar los días: where day between '2026-12-01' and '2026-12-07'.
create view report_daily_products with (security_invoker = true) as
select day, product_id, name, category,
       sum(quantity) as quantity,
       sum(net_cents)::bigint as net_cents,
       -- null si a alguna fila le falta costo, para no mostrar un margen engañoso
       case when bool_and(cost_cents is not null) then sum(cost_cents)::bigint end as cost_cents,
       case when bool_and(cost_cents is not null) then (sum(net_cents) - sum(cost_cents))::bigint end as margin_cents
from report_lines
group by day, product_id, name, category;

-- Por día y hora: cuántas ventas y cuánto, para ver las horas punta.
create view report_hourly with (security_invoker = true) as
select day, hour, count(distinct sale_id) as sales_count, sum(net_cents)::bigint as net_cents
from report_lines
group by day, hour;

-- ───────────────────────── Turnos de caja ─────────────────────────
-- Un turno se abre con un fondo y se cierra contando el efectivo. Solo uno abierto a la vez.
-- Se escribe solo con open_shift y close_shift; el personal lo lee.

create table cash_shifts (
  id uuid primary key default gen_random_uuid(),
  opened_at timestamptz not null default now(),
  opened_by uuid not null references profiles (id),
  opened_by_name text not null,
  opening_float_cents integer not null check (opening_float_cents >= 0),
  closed_at timestamptz,
  closed_by uuid references profiles (id),
  closed_by_name text,
  counted_cents integer check (counted_cents >= 0),
  expected_cents integer,
  difference_cents integer,
  sales_count integer,
  note text check (char_length(note) <= 200),
  check (
    (closed_at is null and closed_by is null and counted_cents is null and expected_cents is null and difference_cents is null and sales_count is null)
    or (closed_at is not null and closed_by is not null and counted_cents is not null and expected_cents is not null
        and difference_cents = counted_cents - expected_cents and sales_count is not null and closed_at >= opened_at)
  )
);
create unique index cash_shifts_one_open on cash_shifts ((true)) where closed_at is null;
create index on cash_shifts (opened_at desc);

-- Efectivo de un turno entre dos instantes [desde, hasta]: entradas en efectivo de las ventas vigentes
-- (sin el vuelto) menos los reembolsos en efectivo hechos en ese lapso. Las anuladas no suman.
create or replace function pos_shift_cash(p_from timestamptz, p_to timestamptz,
  out sales_count integer, out cash_in_cents integer, out cash_refund_cents integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select (select count(*)::integer from sales s where s.status = 'completed' and s.created_at between p_from and p_to),
         (select coalesce(sum(p.amount_cents), 0)::integer from payments p join sales s on s.id = p.sale_id
           where s.status = 'completed' and p.method = 'efectivo' and s.created_at between p_from and p_to),
         (select coalesce(sum(r.refund_cents), 0)::integer from sale_returns r
           where r.refund_method = 'efectivo' and r.created_at between p_from and p_to);
$$;

create or replace function open_shift(p_opening_float_cents integer)
returns cash_shifts language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v cash_shifts;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if p_opening_float_cents is null or p_opening_float_cents < 0 then raise exception 'Fondo inicial inválido'; end if;
  if exists (select 1 from cash_shifts where closed_at is null) then raise exception 'Ya hay un turno abierto: ciérralo primero'; end if;
  insert into cash_shifts (opened_by, opened_by_name, opening_float_cents)
  values (auth.uid(), (select display_name from profiles where id = auth.uid()), p_opening_float_cents)
  returning * into v;
  return v;
exception when unique_violation then
  raise exception 'Ya hay un turno abierto: ciérralo primero';
end;
$$;

create or replace function close_shift(p_counted_cents integer, p_note text default null)
returns cash_shifts language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v cash_shifts;
  c record;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_at timestamptz := clock_timestamp();
  v_expected integer;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if p_counted_cents is null or p_counted_cents < 0 then raise exception 'Monto contado inválido'; end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  select * into v from cash_shifts where closed_at is null for update;
  if not found then raise exception 'No hay un turno abierto'; end if;
  c := pos_shift_cash(v.opened_at, v_at);
  v_expected := v.opening_float_cents + c.cash_in_cents - c.cash_refund_cents;
  if p_counted_cents <> v_expected and char_length(coalesce(v_note, '')) < 3 then
    raise exception 'Hay diferencia: escribe una nota (por ejemplo, qué pasó)';
  end if;
  update cash_shifts set closed_at = v_at, closed_by = auth.uid(),
         closed_by_name = (select display_name from profiles where id = auth.uid()),
         counted_cents = p_counted_cents, expected_cents = v_expected,
         difference_cents = p_counted_cents - v_expected, sales_count = c.sales_count, note = v_note
  where id = v.id returning * into v;
  return v;
end;
$$;

alter table cash_shifts enable row level security;
create policy "personal lee turnos" on cash_shifts for select to authenticated using (is_staff());

revoke all on cash_shifts from anon, authenticated;
grant select on cash_shifts to authenticated;
revoke all on report_lines, report_daily_products, report_hourly from anon;
grant select on report_lines, report_daily_products, report_hourly to authenticated;

revoke execute on function pos_shift_cash(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function open_shift(integer), close_shift(integer, text) from public, anon;
grant execute on function open_shift(integer) to authenticated;
grant execute on function close_shift(integer, text) to authenticated;
