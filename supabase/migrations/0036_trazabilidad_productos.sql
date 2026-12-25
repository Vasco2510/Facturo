-- 0036 — Bloque 195 (Etapa I3): quién registró cada producto, cuándo y por dónde, y el último cambio de la ficha.
-- Refleja domain/productAudit.ts (bloque 193). Solo AGREGA (src/data/migrationSafety.test.ts lo vigila): columnas
-- nuevas vacías, un trigger, una función envoltorio y la vista con dos columnas más al final.
--
-- Quién lo hizo lo pone la BASE con el usuario de la sesión (auth.uid()), nunca lo que mande la app. La vía
-- (formulario, voz, plantilla, importación, caja) sí la dice la app: `save_products_via(p_products, p_via)` la deja en
-- la transacción (`facturo.via`) y llama a la `save_products` de siempre; el trigger la lee al insertar.
-- Los productos que ya existen quedan sin dato (no se inventa); `created_at` ya existía.

-- ───────────────────────── 1. Columnas ─────────────────────────
alter table products add column if not exists created_by uuid references profiles (id) on delete set null;
alter table products add column if not exists created_via text
  check (created_via in ('formulario', 'voz', 'plantilla', 'importacion', 'caja'));
alter table products add column if not exists edited_at timestamptz;
alter table products add column if not exists edited_by uuid references profiles (id) on delete set null;

-- ───────────────────────── 2. Trigger ─────────────────────────
-- (products_zz_audit; ver abajo por qué ese nombre)
-- Al crear: quién (la sesión) y por dónde (facturo.via, si la puso save_products_via o quick_register_product).
-- Al cambiar la ficha: último cambio. Los movimientos de stock y la foto no cuentan como cambio de la ficha.
create or replace function pos_product_audit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_via text := nullif(current_setting('facturo.via', true), '');
  v_skip text[] := array['stock', 'updated_at', 'photo_path', 'created_at', 'created_by', 'created_via', 'edited_at', 'edited_by'];
begin
  if tg_op = 'INSERT' then
    -- Con sesión, manda la sesión. Sin sesión (scripts con el rol de la base, import_history copiando historia) se
    -- respeta lo que traiga la fila.
    if auth.uid() is not null then new.created_by := auth.uid(); end if;
    if v_via in ('formulario', 'voz', 'plantilla', 'importacion', 'caja') then new.created_via := v_via; end if;
    new.edited_at := null;
    new.edited_by := null;
    return new;
  end if;
  -- UPDATE: lo de la creación no se cambia nunca.
  new.created_by := old.created_by;
  new.created_via := old.created_via;
  new.created_at := old.created_at;
  if (to_jsonb(new) - v_skip) is distinct from (to_jsonb(old) - v_skip) then
    new.edited_at := now();
    new.edited_by := coalesce(auth.uid(), old.edited_by);
  else
    new.edited_at := old.edited_at;
    new.edited_by := old.edited_by;
  end if;
  return new;
end;
$$;

-- Los triggers corren en orden alfabético: este va AL FINAL («zz») para que las guardas de permisos (0018:
-- products_permission_guard compara la fila entera) vean solo lo que pidió la persona, no las columnas que pone este.
drop trigger if exists products_zz_audit on products;
create trigger products_zz_audit before insert or update on products
  for each row execute function pos_product_audit();

-- ───────────────────────── 3. Guardar con la vía ─────────────────────────
create or replace function save_products_via(p_products jsonb, p_via text) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_via is null or p_via not in ('formulario', 'voz', 'plantilla', 'importacion', 'caja') then
    raise exception 'Vía de registro inválida';
  end if;
  perform set_config('facturo.via', p_via, true); -- solo esta transacción
  return save_products(p_products);
end;
$$;

-- El alta rápida desde la caja (0026) queda «en la caja»: se envuelve igual, sin copiar la función.
create or replace function quick_register_product_via(p_product jsonb) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  perform set_config('facturo.via', 'caja', true);
  return quick_register_product(p_product);
end;
$$;

-- ───────────────────────── 4. La vista del catálogo ─────────────────────────
-- El nombre visible de quien registró o cambió: profiles tiene RLS (cada vendedora ve solo el suyo), así que se lee con
-- una función como team_names() (0023): solo el personal activo, y solo el nombre.
create or replace function pos_display_name(p_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select p.display_name from profiles p where p.id = p_id and is_staff()
$$;

-- Igual que la 0031, con cinco columnas más al final (create or replace solo permite agregar al final).
create or replace view catalog_products with (security_invoker = true) as
select p.id, p.barcode, p.name, p.price_cents, p.cost_cents, p.stock, p.unit, p.active, p.category, p.plu, p.min_stock,
       p.supplier_id, p.photo_path, p.created_at, p.updated_at,
       coalesce((select array_agg(c.code order by c.created_at, c.code) from product_codes c where c.product_id = p.id),
                '{}'::text[]) as alt_barcodes,
       coalesce((select jsonb_agg(jsonb_build_object('min_qty', t.min_qty, 'price_cents', t.price_cents) order by t.min_qty)
                 from wholesale_tiers t where t.product_id = p.id), '[]'::jsonb) as wholesale,
       coalesce((select jsonb_agg(jsonb_build_object('product_id', ci.part_id, 'quantity', ci.quantity) order by ci.part_id)
                 from combo_items ci where ci.combo_id = p.id), '[]'::jsonb) as combo,
       p.bulk,
       p.brand, p.content, p.note, p.case_units, p.igv_kind, p.perishable, p.shelf_life_days, p.location, p.max_stock, p.aliases, p.sunat_unit,
       p.created_via,
       pos_display_name(p.created_by) as created_by_name,
       p.edited_at,
       pos_display_name(p.edited_by) as edited_by_name,
       p.created_by
from products p;

-- ───────────────────────── 5. Permisos ─────────────────────────
revoke execute on function pos_product_audit() from public, anon, authenticated;
revoke execute on function pos_display_name(uuid) from public, anon;
grant execute on function pos_display_name(uuid) to authenticated;
revoke execute on function save_products_via(jsonb, text) from public, anon;
revoke execute on function quick_register_product_via(jsonb) from public, anon;
grant execute on function save_products_via(jsonb, text) to authenticated;
grant execute on function quick_register_product_via(jsonb) to authenticated;
