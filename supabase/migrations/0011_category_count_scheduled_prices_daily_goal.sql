-- 0011: novena tanda. Conteo por categoría (bloque 70), precio programado (72) y meta de venta del día (73).
-- Mismas reglas que la app (src/domain/categoryCount.ts, scheduledPrices.ts, dailyGoal.ts). La comparación con el
-- período anterior (71) no necesita SQL nuevo: basta consultar report_lines o accounting_daily con las dos fechas.

-- ───────────────────────── Conteo por categoría (bloque 70) ─────────────────────────
-- p_counts: [{product_id, counted, system_seen?}]. Solo productos activos de la categoría (sin combos); lo demás se ignora.
-- Todo o nada: si una cantidad está mal o el stock cambió desde que se vio (system_seen), no ajusta nada. Solo admin.

create or replace function pos_category(p_category text) returns text language sql immutable as $$
  select coalesce(nullif(trim(p_category), ''), 'Sin categoría')
$$;

create or replace function apply_category_count(p_category text, p_counts jsonb, p_reason text)
returns table (product_id uuid, name text, system_stock numeric, counted numeric, diff numeric)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
  v_cat text := trim(coalesce(p_category, ''));
  v_note text;
  v_counted integer;
  v_changed integer;
  r record;
begin
  if not is_admin() then raise exception 'Solo un administrador ajusta el stock por conteo'; end if;
  if v_cat = '' then raise exception 'Elige la categoría que contaste'; end if;
  if char_length(v_reason) < 3 then raise exception 'Escribe el motivo del conteo'; end if;
  if char_length(v_reason) > 120 then raise exception 'El motivo es muy largo (máx. 120 caracteres)'; end if;
  if jsonb_typeof(p_counts) is distinct from 'array' then raise exception 'Lista de conteo inválida'; end if;

  drop table if exists pg_temp.count_plan;
  create temp table count_plan on commit drop as
  select p.id as product_id, p.name, p.unit, p.stock as system_stock,
         (x->>'counted')::numeric as counted, (x->>'system_seen')::numeric as seen
  from jsonb_array_elements(p_counts) x
  join products p on p.id = (x->>'product_id')::uuid
  where p.active and not pos_is_combo(p.id) and lower(pos_category(p.category)) = lower(v_cat);

  -- Bloquea en orden y revisa contra el stock de ahora.
  for r in select c.*, p.stock as now_stock from count_plan c join products p on p.id = c.product_id order by c.product_id for update of p loop
    if r.counted is null or r.counted < 0 or r.counted <> round(r.counted, 3) or (r.unit = 'und' and r.counted <> trunc(r.counted)) then
      raise exception 'Cantidad inválida de %', r.name;
    end if;
    if r.seen is not null and round(r.seen, 3) <> r.now_stock then
      raise exception 'El stock de % cambió mientras contabas (era %, ahora %): cuenta de nuevo', r.name, trim_scale(r.seen), trim_scale(r.now_stock);
    end if;
  end loop;
  update count_plan c set system_stock = p.stock from products p where p.id = c.product_id;

  select count(*), count(*) filter (where c.counted <> c.system_stock) into v_counted, v_changed from count_plan c;
  if v_counted = 0 then raise exception 'Escribe lo que contaste de al menos un producto'; end if;
  if v_changed = 0 then raise exception 'Todo lo contado coincide con el sistema: no hay nada que ajustar'; end if;

  v_note := format('Conteo de %s: %s', v_cat, v_reason);
  for r in select * from count_plan c where c.counted <> c.system_stock order by c.name loop
    perform pos_move_stock(r.product_id, 'adjustment', round(r.counted - r.system_stock, 3), null, v_note);
  end loop;
  perform pos_log('producto', format('%s · %s ajuste%s de %s contado%s', v_note, v_changed, case when v_changed = 1 then '' else 's' end,
                                      v_counted, case when v_counted = 1 then '' else 's' end));
  return query select c.product_id, c.name, c.system_stock, c.counted, round(c.counted - c.system_stock, 3)
               from count_plan c order by c.name;
end;
$$;

-- ───────────────────────── Precio programado (bloque 72) ─────────────────────────

create table scheduled_prices (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id) on delete cascade,
  price_cents integer not null check (price_cents >= 10),
  starts_on date not null,
  created_at timestamptz not null default now(),
  user_id uuid not null references profiles (id),
  status text not null default 'pendiente' check (status in ('pendiente', 'aplicado', 'cancelado', 'omitido')),
  previous_price_cents integer,
  done_at timestamptz,
  done_by uuid references profiles (id),
  reason text
);
create unique index scheduled_prices_one_pending on scheduled_prices (product_id) where status = 'pendiente';
create index on scheduled_prices (starts_on) where status = 'pendiente';
alter table scheduled_prices enable row level security;
create policy "personal lee precios programados" on scheduled_prices for select to authenticated using (is_staff());
grant select on scheduled_prices to authenticated;

create or replace function pos_lima_today() returns date language sql stable as $$
  select (now() at time zone 'America/Lima')::date
$$;

create or replace function pos_wholesale_conflict(p_product uuid, p_price integer) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select format('Su precio por mayor desde %s (%s) dejaría de ser menor: cámbialo primero', trim_scale(t.min_qty), pos_pen(t.price_cents))
  from wholesale_tiers t where t.product_id = p_product and t.price_cents >= p_price
  order by t.min_qty limit 1
$$;

create or replace function schedule_price(p_product_id uuid, p_price_cents integer, p_starts_on date)
returns scheduled_prices language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  v scheduled_prices;
  v_conflict text;
begin
  if not is_admin() then raise exception 'Solo un administrador programa precios'; end if;
  select * into p from products where id = p_product_id for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if p_price_cents is null or p_price_cents < 10 then raise exception 'El precio debe ser de al menos S/ 0.10'; end if;
  if p_starts_on is null then raise exception 'Elige la fecha desde la que rige'; end if;
  if p_starts_on <= pos_lima_today() then raise exception 'Elige una fecha desde mañana: para hoy cambia el precio directamente'; end if;
  if p_starts_on - pos_lima_today() > 366 then raise exception 'Como máximo un año adelante'; end if;
  if p_price_cents = p.price_cents then raise exception 'Es el mismo precio de ahora'; end if;
  v_conflict := pos_wholesale_conflict(p.id, p_price_cents);
  if v_conflict is not null then raise exception '%', v_conflict; end if;
  if exists (select 1 from scheduled_prices where product_id = p.id and status = 'pendiente') then
    raise exception 'Ya hay un precio programado para %: cancélalo primero', p.name;
  end if;
  insert into scheduled_prices (product_id, price_cents, starts_on, user_id) values (p.id, p_price_cents, p_starts_on, auth.uid())
  returning * into v;
  perform pos_log('producto', format('Precio programado: %s: %s → %s desde el %s', p.name, pos_pen(p.price_cents), pos_pen(p_price_cents), p_starts_on));
  return v;
end;
$$;

create or replace function cancel_scheduled_price(p_id uuid)
returns scheduled_prices language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v scheduled_prices;
begin
  if not is_admin() then raise exception 'Solo un administrador cancela precios programados'; end if;
  select * into v from scheduled_prices where id = p_id for update;
  if not found then raise exception 'Precio programado no encontrado'; end if;
  if v.status <> 'pendiente' then raise exception 'Ese precio ya no está pendiente'; end if;
  update scheduled_prices set status = 'cancelado', done_at = now(), done_by = auth.uid() where id = p_id returning * into v;
  perform pos_log('producto', format('Precio programado cancelado: %s a %s desde el %s',
                                     (select name from products where id = v.product_id), pos_pen(v.price_cents), v.starts_on));
  return v;
end;
$$;

-- Aplica los que ya rigen hoy (Lima). Se puede llamar al abrir la app, o una vez al día con pg_cron
-- (select cron.schedule('precios', '5 5 * * *', 'select apply_due_prices()'); son las 00:05 de Lima).
-- Corre como el dueño de la función: el historial de precios queda con el usuario que lo programó.
create or replace function apply_due_prices()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  p products;
  v_conflict text;
  n integer := 0;
begin
  if auth.uid() is not null and not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  for r in select * from scheduled_prices where status = 'pendiente' and starts_on <= pos_lima_today()
           order by starts_on, created_at for update skip locked loop
    select * into p from products where id = r.product_id for update;
    v_conflict := pos_wholesale_conflict(r.product_id, r.price_cents);
    if v_conflict is not null then
      update scheduled_prices set status = 'omitido', done_at = now(), reason = v_conflict where id = r.id;
      insert into activity_log (user_id, kind, detail)
      values (r.user_id, 'producto', left(format('Precio programado no aplicado (%s): %s', r.starts_on, v_conflict), 500));
    else
      update scheduled_prices set status = 'aplicado', done_at = now(), previous_price_cents = p.price_cents where id = r.id;
      if p.price_cents <> r.price_cents then
        update products set price_cents = r.price_cents where id = p.id;
        -- products_guard anota el cambio con quien llama; aquí queda con quien lo programó.
        update price_changes set user_id = r.user_id
        where id = (select id from price_changes where product_id = p.id and new_price_cents = r.price_cents
                    order by created_at desc limit 1);
        insert into activity_log (user_id, kind, detail)
        values (r.user_id, 'producto', left(format('Precio programado aplicado: %s: %s → %s desde el %s',
                                                   p.name, pos_pen(p.price_cents), pos_pen(r.price_cents), r.starts_on), 500));
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ───────────────────────── Meta de venta del día (bloque 73) ─────────────────────────

alter table settings add column daily_goal_cents integer check (daily_goal_cents > 0 and daily_goal_cents <= 100000000);

create or replace function settings_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare parts text[] := '{}';
begin
  if new.business_name is distinct from old.business_name then parts := parts || 'nombre del negocio'::text; end if;
  if new.ruc is distinct from old.ruc then parts := parts || 'RUC'::text; end if;
  if new.address is distinct from old.address then parts := parts || 'dirección'::text; end if;
  if new.phone is distinct from old.phone then parts := parts || 'teléfono'::text; end if;
  if new.ticket_footer is distinct from old.ticket_footer then parts := parts || 'pie del ticket'::text; end if;
  if new.theme is distinct from old.theme then parts := parts || 'colores'::text; end if;
  if new.typography is distinct from old.typography then parts := parts || 'tipografía'::text; end if;
  if new.logo_url is distinct from old.logo_url then parts := parts || 'logo'::text; end if;
  if new.scale is distinct from old.scale then parts := parts || 'balanza'::text; end if;
  if new.allow_negative_stock is distinct from old.allow_negative_stock then parts := parts || 'venta sin stock'::text; end if;
  if new.daily_goal_cents is distinct from old.daily_goal_cents then parts := parts || 'meta del día'::text; end if;
  if cardinality(parts) > 0 then perform pos_log('configuracion', 'Cambió: ' || array_to_string(parts, ', ')); end if;
  return null;
end;
$$;

-- Avance de hoy (Lima): vendido (vigentes) menos devuelto hoy, contra la meta. Sin meta, no devuelve filas.
create view daily_goal_progress with (security_invoker = true) as
with today as (select pos_lima_today() as day),
net as (
  select coalesce((select sum(s.total_cents) from sales s, today t
                   where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date = t.day), 0)
       - coalesce((select sum(r.refund_cents) from sale_returns r, today t
                   where (r.created_at at time zone 'America/Lima')::date = t.day), 0) as net_cents
)
select t.day, st.daily_goal_cents as goal_cents, greatest(n.net_cents, 0)::bigint as done_cents,
       greatest(st.daily_goal_cents - greatest(n.net_cents, 0), 0)::bigint as left_cents,
       floor(greatest(n.net_cents, 0) * 100.0 / st.daily_goal_cents)::integer as pct,
       greatest(n.net_cents, 0) >= st.daily_goal_cents as reached
from settings st cross join today t cross join net n
where st.daily_goal_cents is not null;

-- ───────────────────────── Permisos ─────────────────────────

revoke execute on function apply_category_count(text, jsonb, text), schedule_price(uuid, integer, date),
  cancel_scheduled_price(uuid), apply_due_prices(), pos_wholesale_conflict(uuid, integer) from public, anon;
grant execute on function apply_category_count(text, jsonb, text), schedule_price(uuid, integer, date),
  cancel_scheduled_price(uuid), apply_due_prices() to authenticated;
revoke execute on function pos_wholesale_conflict(uuid, integer) from authenticated;
grant select on daily_goal_progress to authenticated;
