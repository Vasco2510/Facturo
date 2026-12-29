-- 0031 (bloque 154: ficha de producto más completa). Campos nuevos, todos opcionales, que la app guarda en su propio
-- campo (antes el dictado y la IA metían la marca y el contenido dentro del nombre):
--   marca, contenido («500 ml»), nota, unidades por caja del proveedor (caja x 12), afectación del IGV (gravado /
--   exonerado / inafecto), perecible y vida útil en días, ubicación, stock máximo, alias de búsqueda y unidad SUNAT.
-- Y en el proveedor, los días que tarda en entregar. Mismas reglas que cleanProfile (src/domain/productProfile.ts) y
-- cleanSupplier (src/domain/suppliers.ts). Lo de siempre no cambia: igv_kind = 'gravado', perishable = false, sin
-- unidad SUNAT (= NIU, o KGM en un producto en kg), así los productos que ya hay quedan como estaban.
--
-- 1. products: las columnas nuevas y suppliers.lead_days.
-- 2. pos_profile_problem(...) y el trigger products_profile_guard: dicen en español qué campo no sirve.
-- 3. catalog_products suma las columnas al final y save_products las guarda con el producto (edición completa: lo que
--    no viene queda vacío, como el resto de la ficha).
-- 4. products_activity anota también los cambios de la ficha (mismo texto que profileChangeParts de la app).
--
-- Quién puede cambiarlas: las mismas reglas de siempre (permiso «Ver y editar productos», products_permission_guard).

alter table products
  add column brand text,
  add column content text,
  add column note text,
  add column case_units integer,
  add column igv_kind text not null default 'gravado' check (igv_kind in ('gravado', 'exonerado', 'inafecto')),
  add column perishable boolean not null default false,
  add column shelf_life_days integer,
  add column location text,
  add column max_stock numeric(12, 3) check (max_stock is null or max_stock >= 0),
  add column aliases text[] not null default '{}',
  add column sunat_unit text;

alter table suppliers add column lead_days integer check (lead_days is null or lead_days between 0 and 365);

create or replace function pos_profile_problem(
  p_brand text, p_content text, p_note text, p_case_units integer, p_igv_kind text, p_perishable boolean, p_shelf_life_days integer,
  p_location text, p_max_stock numeric, p_min_stock numeric, p_aliases text[], p_sunat_unit text, p_unit text
) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_alias text;
  v_seen text[] := '{}';
begin
  if char_length(coalesce(p_brand, '')) > 40 then return 'La marca puede tener hasta 40 caracteres'; end if;
  if char_length(coalesce(p_content, '')) > 30 then return 'El contenido puede tener hasta 30 caracteres'; end if;
  if char_length(coalesce(p_note, '')) > 200 then return 'La nota puede tener hasta 200 caracteres'; end if;
  if char_length(coalesce(p_location, '')) > 30 then return 'La ubicación puede tener hasta 30 caracteres'; end if;
  if p_case_units is not null and (p_case_units < 2 or p_case_units > 9999) then
    return 'Las unidades por caja deben ser un entero de 2 a 9999';
  end if;
  if p_igv_kind is null or p_igv_kind not in ('gravado', 'exonerado', 'inafecto') then
    return 'La afectación del IGV debe ser gravado, exonerado o inafecto';
  end if;
  if p_shelf_life_days is not null then
    if p_shelf_life_days < 1 or p_shelf_life_days > 3650 then return 'La vida útil debe ser un entero de 1 a 3650 días'; end if;
    if not p_perishable then return 'La vida útil solo se indica en un producto perecible'; end if;
  end if;
  if p_max_stock is not null and p_max_stock > 0 then
    if p_max_stock > 1000000 then return 'El stock máximo debe ser un número desde 0'; end if;
    if p_unit = 'und' and p_max_stock <> trunc(p_max_stock) then return 'El stock máximo de un producto por unidad va en números enteros'; end if;
    if coalesce(p_min_stock, 0) > p_max_stock then
      return format('El stock máximo (%s) no puede ser menor que el mínimo (%s)', trim_scale(p_max_stock)::text, trim_scale(coalesce(p_min_stock, 0))::text);
    end if;
  end if;
  if cardinality(coalesce(p_aliases, '{}'::text[])) > 10 then return 'Como máximo 10 alias por producto'; end if;
  foreach v_alias in array coalesce(p_aliases, '{}'::text[]) loop
    if btrim(v_alias) = '' or v_alias <> btrim(v_alias) then return 'Alias inválidos'; end if;
    if char_length(v_alias) > 30 then return 'Cada alias puede tener hasta 30 caracteres'; end if;
    if lower(v_alias) = any (v_seen) then return 'Hay alias repetidos'; end if;
    v_seen := v_seen || lower(v_alias);
  end loop;
  if p_sunat_unit is not null and p_sunat_unit !~ '^[A-Z0-9]{2,3}$' then
    return 'La unidad SUNAT es un código de 2 o 3 letras (NIU, KGM…)';
  end if;
  return null;
end;
$$;

create or replace function products_profile_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare v_problem text;
begin
  v_problem := pos_profile_problem(new.brand, new.content, new.note, new.case_units, new.igv_kind, new.perishable, new.shelf_life_days,
                                   new.location, new.max_stock, new.min_stock, new.aliases, new.sunat_unit, new.unit);
  if v_problem is not null then raise exception '%', v_problem; end if;
  return new;
end;
$$;

create trigger products_profile_guard before insert or update on products for each row execute function products_profile_guard();

-- catalog_products: igual que en 0029 más la ficha al final.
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
       p.brand, p.content, p.note, p.case_units, p.igv_kind, p.perishable, p.shelf_life_days, p.location, p.max_stock, p.aliases, p.sunat_unit
from products p;

-- save_products de 0029 más la ficha. Cada producto trae todos sus campos (edición completa).
create or replace function save_products(p_products jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  x jsonb;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
  v_n integer;
  v_i integer := 0;
  v_stock numeric;
  v_codes text[];
  v_tiers jsonb;
  v_combo jsonb;
  v_old_tiers jsonb;
  v_old_combo jsonb;
  v_clash text;
  v_bulk jsonb;
  v_aliases text[];
  v_owner text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil activo en la tienda'; end if;
  if jsonb_typeof(p_products) is distinct from 'array' then raise exception 'Lista de productos inválida'; end if;
  v_n := jsonb_array_length(p_products);
  if v_n > 2000 then raise exception 'Como máximo 2000 productos por vez'; end if;
  for x in select value from jsonb_array_elements(p_products) loop
    v_i := v_i + 1;
    begin
      if jsonb_typeof(x) is distinct from 'object' then raise exception 'Producto inválido'; end if;
      if coalesce(btrim(x->>'barcode'), '') = '' or coalesce(btrim(x->>'name'), '') = '' then
        raise exception 'El código y el nombre son obligatorios';
      end if;
      if (x->>'price_cents') is null or (x->>'price_cents')::integer < 0 then raise exception 'El precio no puede ser negativo'; end if;
      if (x->>'cost_cents')::integer < 0 then raise exception 'El costo no puede ser negativo'; end if;
      v_id := nullif(x->>'id', '')::uuid;
      v_bulk := case when jsonb_typeof(x->'bulk') = 'object' then x->'bulk' else null end;
      -- Ficha (0031): cada campo vacío queda null; sin igv_kind = gravado, sin perishable = no perecible.
      v_aliases := coalesce(array(select btrim(a) from jsonb_array_elements_text(case when jsonb_typeof(x->'aliases') = 'array' then x->'aliases' else '[]'::jsonb end) a where btrim(a) <> ''), '{}'::text[]);
      v_stock := 0;
      v_codes := coalesce(array(select jsonb_array_elements_text(coalesce(x->'alt_barcodes', '[]'::jsonb))), '{}'::text[]);
      v_tiers := coalesce((select jsonb_agg(jsonb_build_object('min_qty', (t->>'min_qty')::numeric, 'price_cents', (t->>'price_cents')::integer)
                                            order by (t->>'min_qty')::numeric)
                           from jsonb_array_elements(coalesce(x->'wholesale', '[]'::jsonb)) t), '[]'::jsonb);
      v_combo := coalesce((select jsonb_agg(jsonb_build_object('product_id', c->>'product_id', 'quantity', (c->>'quantity')::numeric)
                                            order by c->>'product_id')
                           from jsonb_array_elements(coalesce(x->'combo', '[]'::jsonb)) c), '[]'::jsonb);
      if v_id is null then
        v_stock := coalesce((x->>'stock')::numeric, 0);
        if v_stock < 0 then raise exception 'Stock inicial inválido'; end if;
        if v_stock <> 0 and jsonb_array_length(v_combo) > 0 then
          raise exception 'Un combo no lleva stock propio: se cuenta con el de sus partes';
        end if;
        insert into products (barcode, name, price_cents, cost_cents, unit, active, category, plu, min_stock, supplier_id, bulk,
                              brand, content, note, case_units, igv_kind, perishable, shelf_life_days, location, max_stock, aliases, sunat_unit)
        values (btrim(x->>'barcode'), btrim(x->>'name'), (x->>'price_cents')::integer, (x->>'cost_cents')::integer,
                coalesce(x->>'unit', 'und'), coalesce((x->>'active')::boolean, true), nullif(btrim(coalesce(x->>'category', '')), ''),
                nullif(btrim(coalesce(x->>'plu', '')), ''), coalesce((x->>'min_stock')::numeric, 0), nullif(x->>'supplier_id', '')::uuid, v_bulk,
                nullif(btrim(coalesce(x->>'brand', '')), ''), nullif(btrim(coalesce(x->>'content', '')), ''), nullif(btrim(coalesce(x->>'note', '')), ''),
                (x->>'case_units')::integer, coalesce(nullif(x->>'igv_kind', ''), 'gravado'), coalesce((x->>'perishable')::boolean, false),
                (x->>'shelf_life_days')::integer, nullif(btrim(coalesce(x->>'location', '')), ''), (x->>'max_stock')::numeric, v_aliases,
                nullif(upper(btrim(coalesce(x->>'sunat_unit', ''))), ''))
        returning id into v_id;
        v_old_tiers := '[]'::jsonb;
        v_old_combo := '[]'::jsonb;
      else
        perform 1 from products where id = v_id;
        if not found then raise exception 'Producto no encontrado'; end if;
        select coalesce(jsonb_agg(jsonb_build_object('min_qty', min_qty, 'price_cents', price_cents) order by min_qty), '[]'::jsonb)
          into v_old_tiers from wholesale_tiers where product_id = v_id;
        select coalesce(jsonb_agg(jsonb_build_object('product_id', part_id::text, 'quantity', quantity) order by part_id::text), '[]'::jsonb)
          into v_old_combo from combo_items where combo_id = v_id;
        -- Primero se quitan los precios por mayor que cambian: así bajar el precio normal no choca con los de antes.
        if v_old_tiers is distinct from v_tiers then delete from wholesale_tiers where product_id = v_id; end if;
        update products set
          barcode = btrim(x->>'barcode'),
          name = btrim(x->>'name'),
          price_cents = (x->>'price_cents')::integer,
          cost_cents = (x->>'cost_cents')::integer,
          unit = coalesce(x->>'unit', 'und'),
          active = coalesce((x->>'active')::boolean, true),
          category = nullif(btrim(coalesce(x->>'category', '')), ''),
          plu = nullif(btrim(coalesce(x->>'plu', '')), ''),
          min_stock = coalesce((x->>'min_stock')::numeric, 0),
          supplier_id = nullif(x->>'supplier_id', '')::uuid,
          bulk = v_bulk,
          brand = nullif(btrim(coalesce(x->>'brand', '')), ''),
          content = nullif(btrim(coalesce(x->>'content', '')), ''),
          note = nullif(btrim(coalesce(x->>'note', '')), ''),
          case_units = (x->>'case_units')::integer,
          igv_kind = coalesce(nullif(x->>'igv_kind', ''), 'gravado'),
          perishable = coalesce((x->>'perishable')::boolean, false),
          shelf_life_days = (x->>'shelf_life_days')::integer,
          location = nullif(btrim(coalesce(x->>'location', '')), ''),
          max_stock = (x->>'max_stock')::numeric,
          aliases = v_aliases,
          sunat_unit = nullif(upper(btrim(coalesce(x->>'sunat_unit', ''))), '')
        where id = v_id;
        if not found then raise exception 'No tienes permiso para editar productos'; end if;
      end if;
      if v_old_combo is distinct from v_combo then perform set_combo(v_id, v_combo); end if;
      delete from product_codes where product_id = v_id and not (code = any (v_codes));
      select c.code, o.name into v_clash, v_owner from product_codes c join products o on o.id = c.product_id
      where c.code = any (v_codes) and c.product_id <> v_id order by c.code limit 1;
      if found then raise exception 'El código % ya es de "%"', v_clash, v_owner; end if;
      insert into product_codes (code, product_id, created_at)
      select u.c, v_id, clock_timestamp() from unnest(v_codes) with ordinality u(c, o)
      where not exists (select 1 from product_codes pc where pc.code = u.c and pc.product_id = v_id)
      order by u.o;
      if v_old_tiers is distinct from v_tiers then
        insert into wholesale_tiers (product_id, min_qty, price_cents)
        select v_id, (t->>'min_qty')::numeric, (t->>'price_cents')::integer
        from jsonb_array_elements(v_tiers) t order by (t->>'min_qty')::numeric;
      end if;
      if v_stock > 0 then
        perform add_stock_movement(v_id, 'purchase', v_stock, coalesce(nullif(btrim(x->>'stock_note'), ''), 'Stock inicial'));
      end if;
    exception when others then
      -- Con varios productos (importación), el error dice cuál fue; nada queda guardado.
      if v_n > 1 then raise exception 'Producto % (%): %', v_i, x->>'barcode', sqlerrm; end if;
      raise;
    end;
    v_ids := v_ids || to_jsonb(v_id::text);
  end loop;
  return v_ids;
end;
$$;

-- products_activity de 0006 más los cambios de la ficha (el mismo texto que profileChangeParts de la app).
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
  if new.supplier_id is distinct from old.supplier_id then
    parts := parts || format('proveedor habitual: %s', coalesce((select name from suppliers where id = new.supplier_id), 'ninguno'));
  end if;
  if new.brand is distinct from old.brand then parts := parts || format('marca: %s', coalesce(new.brand, '—')); end if;
  if new.content is distinct from old.content then parts := parts || format('contenido: %s', coalesce(new.content, '—')); end if;
  if new.note is distinct from old.note then parts := parts || format('nota: %s', coalesce(new.note, '—')); end if;
  if new.case_units is distinct from old.case_units then parts := parts || format('unidades por caja: %s', coalesce(new.case_units::text, '—')); end if;
  if new.igv_kind is distinct from old.igv_kind then parts := parts || format('igv: %s', new.igv_kind); end if;
  if new.perishable is distinct from old.perishable then parts := parts || format('perecible: %s', case when new.perishable then 'sí' else 'no' end); end if;
  if new.shelf_life_days is distinct from old.shelf_life_days then parts := parts || format('vida útil (días): %s', coalesce(new.shelf_life_days::text, '—')); end if;
  if new.location is distinct from old.location then parts := parts || format('ubicación: %s', coalesce(new.location, '—')); end if;
  if new.max_stock is distinct from old.max_stock then parts := parts || format('stock máximo: %s', coalesce(trim_scale(new.max_stock)::text, '—')); end if;
  if new.aliases is distinct from old.aliases then parts := parts || format('alias: %s', coalesce(nullif(array_to_string(new.aliases, ', '), ''), '—')); end if;
  if new.sunat_unit is distinct from old.sunat_unit then parts := parts || format('unidad sunat: %s', coalesce(new.sunat_unit, '—')); end if;
  if new.active is distinct from old.active then parts := parts || case when new.active then 'reactivado' else 'desactivado' end; end if;
  if cardinality(parts) > 0 then perform pos_log('producto', new.name || ': ' || array_to_string(parts, ' · ')); end if;
  return null;
end;
$$;

revoke execute on function pos_profile_problem(text, text, text, integer, text, boolean, integer, text, numeric, numeric, text[], text, text),
  products_profile_guard(), save_products(jsonb), products_activity() from public, anon;
grant execute on function pos_profile_problem(text, text, text, integer, text, boolean, integer, text, numeric, numeric, text[], text, text) to authenticated;
grant execute on function save_products(jsonb) to authenticated;
