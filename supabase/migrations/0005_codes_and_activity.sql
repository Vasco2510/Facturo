-- Cuarta tanda (bloques 45 a 49): códigos extra por producto y bitácora de actividad.
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.
-- Las ventas en espera (bloque 45) viven solo en el equipo de la caja: no van a la base.

-- ───────────────────────── Códigos extra por producto (bloque 46) ─────────────────────────

create table product_codes (
  code text primary key check (code ~ '^\S{1,32}$'),
  product_id uuid not null references products (id),
  created_at timestamptz not null default now(),
  created_by uuid references profiles (id) default auth.uid()
);
create index on product_codes (product_id);

-- Un código no puede ser de dos productos: ni repetir un código principal como extra, ni al revés.
-- (Dos altas exactamente simultáneas podrían cruzarse; el lock de abajo lo evita.)
create or replace function product_codes_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner text;
begin
  perform pg_advisory_xact_lock(hashtext('pos.product_codes'));
  if tg_table_name = 'product_codes' then
    select name into v_owner from products where barcode = new.code;
    if found then raise exception 'El código % ya es de "%"', new.code, v_owner; end if;
    if (select count(*) from product_codes where product_id = new.product_id and code <> new.code) >= 5 then
      raise exception 'Como máximo 5 códigos extra por producto';
    end if;
  else
    select p.name into v_owner from product_codes c join products p on p.id = c.product_id where c.code = new.barcode and c.product_id <> new.id;
    if found then raise exception 'El código % ya es de "%"', new.barcode, v_owner; end if;
    -- Si el producto pasa a usar como principal uno de sus extra, ese extra sobra.
    delete from product_codes where code = new.barcode and product_id = new.id;
  end if;
  return new;
end;
$$;
create trigger product_codes_guard before insert or update on product_codes for each row execute function product_codes_guard();
create trigger products_code_guard before insert or update of barcode on products for each row execute function product_codes_guard();

-- Busca un producto activo por cualquiera de sus códigos; el principal gana.
create or replace function find_product_by_code(p_code text) returns setof products
language sql stable security invoker set search_path = public, pg_temp as $$
  (select p.* from products p where p.barcode = p_code and p.active)
  union all
  (select p.* from product_codes c join products p on p.id = c.product_id where c.code = p_code and p.active
     and not exists (select 1 from products x where x.barcode = p_code and x.active))
  limit 1
$$;

-- ───────────────────────── Bitácora de actividad (bloque 47) ─────────────────────────

-- Anotaciones de lo que no deja otro rastro. Las escriben los triggers de abajo (no la app),
-- salvo las restauraciones y uniones de respaldos, que anota un admin con log_activity.
create table activity_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  user_id uuid references profiles (id),
  kind text not null check (kind in ('producto', 'promocion', 'configuracion', 'seguridad', 'respaldo')),
  detail text not null check (char_length(detail) between 1 and 500)
);
create index on activity_log (at desc);

create or replace function pos_pen(c integer) returns text language sql immutable as $$
  select 'S/ ' || to_char(c / 100.0, 'FM999999990.00')
$$;

create or replace function pos_log(p_kind text, p_detail text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into activity_log (user_id, kind, detail) values (auth.uid(), p_kind, left(p_detail, 500));
$$;
revoke execute on function pos_log(text, text) from public;

-- Para la app: solo restauraciones y uniones, y solo un admin.
create or replace function log_activity(p_detail text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador'; end if;
  if char_length(coalesce(trim(p_detail), '')) < 3 then raise exception 'Describe qué se hizo'; end if;
  perform pos_log('respaldo', trim(p_detail));
end;
$$;

-- Productos: alta y cambios que no son precio ni stock (esos ya tienen su registro).
create or replace function products_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare parts text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform pos_log('producto', format('Creó %s (código %s, %s)', new.name, new.barcode, pos_pen(new.price_cents)));
    return null;
  end if;
  if new.name is distinct from old.name then parts := parts || format('nombre "%s" → "%s"', old.name, new.name); end if;
  if new.barcode is distinct from old.barcode then parts := parts || format('código %s → %s', old.barcode, new.barcode); end if;
  if new.category is distinct from old.category then parts := parts || format('categoría: %s', coalesce(new.category, 'ninguna')); end if;
  if new.cost_cents is distinct from old.cost_cents then parts := parts || format('costo: %s', coalesce(pos_pen(new.cost_cents), 'sin costo')); end if;
  if new.unit is distinct from old.unit then parts := parts || format('unidad: %s', new.unit); end if;
  if new.plu is distinct from old.plu then parts := parts || format('PLU: %s', coalesce(new.plu, 'ninguno')); end if;
  if new.min_stock is distinct from old.min_stock then parts := parts || format('stock mínimo: %s', new.min_stock::text); end if;
  if new.active is distinct from old.active then parts := parts || case when new.active then 'reactivado' else 'desactivado' end; end if;
  if cardinality(parts) > 0 then perform pos_log('producto', new.name || ': ' || array_to_string(parts, ' · ')); end if;
  return null;
end;
$$;
create trigger products_activity after insert or update on products for each row execute function products_activity();

create or replace function product_codes_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    perform pos_log('producto', format('%s: código extra %s', (select name from products where id = new.product_id), new.code));
  else
    perform pos_log('producto', format('%s: quitó el código extra %s', (select name from products where id = old.product_id), old.code));
  end if;
  return null;
end;
$$;
create trigger product_codes_activity after insert or delete on product_codes for each row execute function product_codes_activity();

create or replace function pos_promo_label(p promotions) returns text language sql immutable as $$
  select case when p.kind = 'nxm' then format('Lleva %s, paga %s', p.n, p.m) else format('%s por %s', p.n, pos_pen(p.price_cents)) end
$$;

create or replace function promotions_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare parts text[] := '{}';
begin
  if pos_promo_label(new) <> pos_promo_label(old) then parts := parts || format('"%s" → "%s"', pos_promo_label(old), pos_promo_label(new)); end if;
  if new.from_day is distinct from old.from_day or new.to_day is distinct from old.to_day then
    parts := parts || format('vigencia %s a %s', coalesce(new.from_day::text, '…'), coalesce(new.to_day::text, '…'));
  end if;
  if new.active is distinct from old.active then parts := parts || case when new.active then 'activada' else 'desactivada' end; end if;
  if cardinality(parts) > 0 then
    perform pos_log('promocion', format('Promoción de %s: %s', (select name from products where id = new.product_id), array_to_string(parts, ' · ')));
  end if;
  return null;
end;
$$;
create trigger promotions_activity after update on promotions for each row execute function promotions_activity();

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
  if cardinality(parts) > 0 then perform pos_log('configuracion', 'Cambió: ' || array_to_string(parts, ', ')); end if;
  return null;
end;
$$;
create trigger settings_activity after update on settings for each row execute function settings_activity();

create or replace function admin_secrets_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.pin_hash is distinct from old.pin_hash then
    perform pos_log('seguridad', case when old.pin_hash is null then 'Creó el PIN de Admin' else 'Cambió el PIN de Admin' end);
  end if;
  return null;
end;
$$;
create trigger admin_secrets_activity after update on admin_secrets for each row execute function admin_secrets_activity();

-- La bitácora completa: lo anotado más lo que ya guardan las demás tablas. Solo admin.
create view activity with (security_invoker = true) as
with entries as (
  select c.created_at as at, c.user_id, 'precio'::text as kind,
         format('%s: %s → %s', p.name, pos_pen(c.old_price_cents), pos_pen(c.new_price_cents)) as detail
  from price_changes c join products p on p.id = c.product_id
  union all
  select m.created_at, m.user_id, 'stock',
         format('%s %s%s de %s (queda %s)%s', case m.type when 'purchase' then 'Ingreso' else 'Ajuste' end,
                case when m.quantity > 0 then '+' else '' end, trim_scale(m.quantity), p.name, trim_scale(m.stock_after),
                coalesce(' · ' || m.note, ''))
  from stock_movements m join products p on p.id = m.product_id
  where m.type in ('purchase', 'adjustment')
  union all
  select s.voided_at, s.voided_by, 'anulacion', format('Venta #%s por %s · %s', s.number, pos_pen(s.total_cents), s.void_reason)
  from sales s where s.status = 'voided'
  union all
  select r.created_at, r.user_id, 'devolucion',
         format('Venta #%s: %s · reembolso %s (%s) · %s', s.number,
                (select string_agg(format('%s × %s', trim_scale(i.quantity), i.name), ', ') from sale_return_items i where i.return_id = r.id),
                pos_pen(r.refund_cents), r.refund_method, r.reason)
  from sale_returns r join sales s on s.id = r.sale_id
  union all
  select s.created_at, coalesce(s.discount_by, s.cashier_id), 'descuento',
         format('Venta #%s, %s: −%s · %s', s.number, i.name, pos_pen(i.discount_cents), i.discount_reason)
  from sale_items i join sales s on s.id = i.sale_id
  where i.discount_cents > 0 and i.promotion_id is null
  union all
  select s.created_at, coalesce(s.discount_by, s.cashier_id), 'descuento',
         format('Venta #%s, a toda la venta: −%s · %s', s.number, pos_pen(s.discount_cents), s.discount_reason)
  from sales s where s.discount_cents > 0
  union all
  select pr.created_at, pr.created_by, 'promocion', format('Creó "%s" para %s', pos_promo_label(pr), p.name)
  from promotions pr join products p on p.id = pr.product_id
  union all
  select sh.opened_at, sh.opened_by, 'turno', format('Abrió turno con fondo %s', pos_pen(sh.opening_float_cents))
  from cash_shifts sh
  union all
  select sh.closed_at, sh.closed_by, 'turno',
         format('Cerró turno: contó %s, esperado %s (%s)%s', pos_pen(sh.counted_cents), pos_pen(sh.expected_cents),
                case when sh.difference_cents = 0 then 'cuadra'
                     when sh.difference_cents > 0 then 'sobra ' || pos_pen(sh.difference_cents)
                     else 'falta ' || pos_pen(-sh.difference_cents) end,
                coalesce(' · ' || sh.note, ''))
  from cash_shifts sh where sh.closed_at is not null
  union all
  select a.at, a.user_id, a.kind, a.detail from activity_log a
)
select e.at, e.user_id, coalesce(pf.display_name, 'Sistema') as user_name, e.kind, e.detail
from entries e left join profiles pf on pf.id = e.user_id
where is_admin();

-- ───────────────────────── Ventas unidas (bloque 48) ─────────────────────────
-- En la app local, una venta traída de otro equipo guarda su número original. En la nube todos los
-- equipos escriben en la misma base, así que no hace falta unir; se deja la columna para importar
-- respaldos viejos.
alter table sales add column merged_from_number bigint;

-- ───────────────────────── Permisos ─────────────────────────

alter table product_codes enable row level security;
create policy "personal lee códigos" on product_codes for select to authenticated using (is_staff());
create policy "admin agrega códigos" on product_codes for insert to authenticated with check (is_admin());
create policy "admin quita códigos" on product_codes for delete to authenticated using (is_admin());
grant select, insert, delete on product_codes to authenticated;

alter table activity_log enable row level security;
create policy "admin lee anotaciones" on activity_log for select to authenticated using (is_admin());
-- Sin políticas de escritura: solo los triggers y log_activity (security definer) escriben.
grant select on activity_log to authenticated;
grant select on activity to authenticated;
grant execute on function find_product_by_code(text) to authenticated;
grant execute on function log_activity(text) to authenticated;
