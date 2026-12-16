-- Décima tanda (bloques 75 a 78): teclas rápidas de la caja, margen bajo y ventas por cajero.
-- La lista de precios imprimible (bloque 78) solo lee products: no necesita nada nuevo aquí.

-- ───────────────────────── Teclas rápidas (bloque 75) ─────────────────────────

create table quick_keys (
  position smallint primary key check (position between 1 and 24),
  product_id uuid not null unique references products (id) on delete cascade,
  label text check (label is null or char_length(label) between 1 and 14)
);

alter table quick_keys enable row level security;
create policy "personal lee teclas rápidas" on quick_keys for select to authenticated using (is_staff());

-- Reemplaza todas las teclas: [{product_id, label?}] en orden. Solo admin.
create or replace function set_quick_keys(p_keys jsonb) returns setof quick_keys
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  v_label text;
  v_name text;
begin
  if not is_admin() then raise exception 'Solo un administrador cambia las teclas rápidas'; end if;
  if jsonb_typeof(p_keys) is distinct from 'array' then raise exception 'Las teclas deben ser una lista'; end if;
  if jsonb_array_length(p_keys) > 24 then raise exception 'Máximo 24 teclas rápidas'; end if;
  delete from quick_keys where true;
  for r in select k.value as v, k.ordinality::smallint as pos from jsonb_array_elements(p_keys) with ordinality k loop
    select name into v_name from products where id = (r.v->>'product_id')::uuid;
    if not found then raise exception 'Producto no encontrado en la tecla %', r.pos; end if;
    if exists (select 1 from quick_keys where product_id = (r.v->>'product_id')::uuid) then
      raise exception '"%" ya tiene una tecla', v_name;
    end if;
    v_label := nullif(btrim(coalesce(r.v->>'label', '')), '');
    if v_label is not null and char_length(v_label) > 14 then raise exception 'El texto de "%" es muy largo (máx. 14)', v_name; end if;
    insert into quick_keys (position, product_id, label) values (r.pos, (r.v->>'product_id')::uuid, v_label);
  end loop;
  perform pos_log('configuracion', 'Cambió: teclas rápidas');
  return query select * from quick_keys order by position;
end;
$$;

-- Botones de la caja: solo productos activos, en orden, con el texto corto o el nombre.
create view quick_key_buttons with (security_invoker = true) as
select row_number() over (order by k.position)::integer as position, p.id as product_id, coalesce(k.label, p.name) as label,
       p.barcode, p.price_cents, p.unit
from quick_keys k join products p on p.id = k.product_id
where p.active;

-- ───────────────────────── Margen bajo (bloque 76) ─────────────────────────

alter table settings add column min_margin_pct numeric(4, 1) check (min_margin_pct > 0 and min_margin_pct < 100);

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
  if new.min_margin_pct is distinct from old.min_margin_pct then parts := parts || 'margen mínimo'::text; end if;
  if cardinality(parts) > 0 then perform pos_log('configuracion', 'Cambió: ' || array_to_string(parts, ', ')); end if;
  return null;
end;
$$;

-- Costo de un producto: el suyo, o para un combo la suma de sus partes (null si alguna parte no tiene costo).
create or replace function pos_unit_cost(p_product_id uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when pos_is_combo(p_product_id) then
      (select case when bool_and(p.cost_cents is not null) then round(sum(p.cost_cents * ci.quantity))::integer end
       from combo_items ci join products p on p.id = ci.part_id where ci.combo_id = p_product_id)
    else (select cost_cents from products where id = p_product_id)
  end
$$;

-- Productos activos que se venden a pérdida, sin ganancia o bajo el margen mínimo. Solo los ve un admin.
create view low_margin_products with (security_invoker = true) as
with c as (
  select p.id, p.name, p.price_cents, pos_unit_cost(p.id) as cost_cents
  from products p where p.active
), m as (
  select c.*, case when c.price_cents > 0 then round((c.price_cents - c.cost_cents) * 100.0 / c.price_cents, 1)
                   when c.cost_cents > 0 then -100.0 else 0.0 end as margin_pct
  from c where c.cost_cents is not null
)
select m.id as product_id, m.name, m.price_cents, m.cost_cents, m.margin_pct,
       case when m.price_cents < m.cost_cents then 'perdida'
            when m.price_cents = m.cost_cents then 'sin-ganancia'
            else 'bajo' end as alert
from m cross join settings st
where is_admin()
  and (m.price_cents <= m.cost_cents or (st.min_margin_pct is not null and m.margin_pct < st.min_margin_pct))
order by m.margin_pct, m.name;

-- ───────────────────────── Ventas por cajero (bloque 77) ─────────────────────────

-- Días de Lima [p_from, p_to]. Ventas, neto, ticket y descuentos: ventas vigentes que cobró;
-- anuladas: las que cobró y se anularon; devoluciones: las que registró en esas fechas. Solo admin.
create or replace function report_by_cashier(p_from date, p_to date)
returns table (cashier_id uuid, cashier_name text, sales_count bigint, net_cents bigint, average_ticket_cents bigint,
               discount_cents bigint, voided_count bigint, voided_cents bigint, returns_count bigint, refunds_cents bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve las ventas por cajero'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  with s as (
    select x.* from sales x where (x.created_at at time zone 'America/Lima')::date between p_from and p_to
  ), sold as (
    select s.cashier_id as uid,
           count(*) filter (where s.status = 'completed') as n,
           coalesce(sum(s.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = s.id), 0))
                    filter (where s.status = 'completed'), 0) as net,
           coalesce(sum(s.discount_cents + coalesce((select sum(i.discount_cents) from sale_items i where i.sale_id = s.id), 0))
                    filter (where s.status = 'completed'), 0) as disc,
           count(*) filter (where s.status = 'voided') as nv,
           coalesce(sum(s.total_cents) filter (where s.status = 'voided'), 0) as vc
    from s group by s.cashier_id
  ), ret as (
    select r.user_id as uid, count(*) as nr, sum(r.refund_cents) as rc
    from sale_returns r where (r.created_at at time zone 'America/Lima')::date between p_from and p_to
    group by r.user_id
  )
  select u.uid, coalesce(pr.display_name, 'Sin nombre'),
         coalesce(so.n, 0)::bigint, coalesce(so.net, 0)::bigint,
         case when coalesce(so.n, 0) > 0 then round(so.net::numeric / so.n)::bigint end,
         coalesce(so.disc, 0)::bigint, coalesce(so.nv, 0)::bigint, coalesce(so.vc, 0)::bigint,
         coalesce(re.nr, 0)::bigint, coalesce(re.rc, 0)::bigint
  from (select sold.uid from sold union select ret.uid from ret) u
  left join sold so on so.uid = u.uid
  left join ret re on re.uid = u.uid
  left join profiles pr on pr.id = u.uid
  order by coalesce(so.net, 0) desc, 2;
end;
$$;

-- ───────────────────────── Permisos ─────────────────────────

revoke execute on function set_quick_keys(jsonb), pos_unit_cost(uuid), report_by_cashier(date, date) from public, anon;
grant execute on function set_quick_keys(jsonb), pos_unit_cost(uuid), report_by_cashier(date, date) to authenticated;
grant select on quick_keys, quick_key_buttons, low_margin_products to authenticated;
