-- Etapa S, bloque 174: lo que necesita SupabaseRepository para el negocio y el catálogo (src/data/supabaseRepository.ts).
-- Mismas reglas que la app (src/domain/productSave.ts): la app valida antes de llamar y la base vuelve a revisar con
-- sus triggers (códigos, precios por mayor, combos, permisos).
--
-- Qué agrega:
-- - catalog_products: cada producto con sus códigos extra, precios por mayor y partes del combo (una sola lectura).
-- - team_names(): id y nombre del personal (para mostrar quién cambió un precio o creó una promoción). La tabla
--   profiles solo deja ver el perfil propio a quien no gestiona el equipo; los nombres sí los ve todo el personal.
-- - save_products(lista): alta o edición de uno o varios productos con todas sus partes, todo o nada.
-- - save_settings(config, motivo, desde): datos del negocio, apariencia (save_appearance) y teclas rápidas juntos.
-- - delete_test_product(id): borra un producto de prueba «zz-prueba-» sin ventas ni movimientos (la prueba contra
--   el proyecto real, scripts/supabase-smoke.ts). Los productos de verdad nunca se borran: se desactivan.

-- ───────────────────────── Catálogo en una lectura ─────────────────────────

create view catalog_products with (security_invoker = true) as
select p.id, p.barcode, p.name, p.price_cents, p.cost_cents, p.stock, p.unit, p.active, p.category, p.plu, p.min_stock,
       p.supplier_id, p.photo_path, p.created_at, p.updated_at,
       coalesce((select array_agg(c.code order by c.created_at, c.code) from product_codes c where c.product_id = p.id),
                '{}'::text[]) as alt_barcodes,
       coalesce((select jsonb_agg(jsonb_build_object('min_qty', t.min_qty, 'price_cents', t.price_cents) order by t.min_qty)
                 from wholesale_tiers t where t.product_id = p.id), '[]'::jsonb) as wholesale,
       coalesce((select jsonb_agg(jsonb_build_object('product_id', ci.part_id, 'quantity', ci.quantity) order by ci.part_id)
                 from combo_items ci where ci.combo_id = p.id), '[]'::jsonb) as combo
from products p;

-- ───────────────────────── Nombres del personal ─────────────────────────

create or replace function team_names() returns table (id uuid, display_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.display_name from profiles p where is_staff() order by p.display_name, p.id
$$;

-- ───────────────────────── Guardar productos ─────────────────────────

-- p_products: [{id (null = nuevo), barcode, name, price_cents, cost_cents, unit, active, category, plu, min_stock,
-- supplier_id, alt_barcodes: [..], wholesale: [{min_qty, price_cents}], combo: [{product_id, quantity}],
-- stock y stock_note (solo al crear: stock inicial como ingreso)}]. Cada producto llega completo: sus códigos extra,
-- precios por mayor y combo quedan exactamente como vienen. Devuelve los ids en el mismo orden.
-- Corre con los permisos de quien llama (RLS y los triggers de permisos de 0018 deciden quién puede qué).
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
        insert into products (barcode, name, price_cents, cost_cents, unit, active, category, plu, min_stock, supplier_id)
        values (btrim(x->>'barcode'), btrim(x->>'name'), (x->>'price_cents')::integer, (x->>'cost_cents')::integer,
                coalesce(x->>'unit', 'und'), coalesce((x->>'active')::boolean, true), nullif(btrim(coalesce(x->>'category', '')), ''),
                nullif(btrim(coalesce(x->>'plu', '')), ''), coalesce((x->>'min_stock')::numeric, 0), nullif(x->>'supplier_id', '')::uuid)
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
          supplier_id = nullif(x->>'supplier_id', '')::uuid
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

-- ───────────────────────── Guardar la configuración ─────────────────────────

-- p_settings: {business: {business_name, ruc, address, phone, scale, daily_goal_cents, min_margin_pct},
-- appearance: {claves de save_appearance (logoPath = ruta en el bucket branding)}, quick_keys: [{product_id, label}]}.
-- Cada parte es opcional. La apariencia deja su versión (motivo guardado / importada / restaurada con p_from) y las
-- teclas rápidas solo se reescriben si cambiaron. Todo en una transacción.
create or replace function save_settings(p_settings jsonb, p_reason text default 'guardado', p_from timestamptz default null)
returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  b jsonb;
  v_keys jsonb;
  v_cur jsonb;
  v_new jsonb;
begin
  if not has_permission('configuracion') then raise exception 'No tienes permiso para cambiar la configuración'; end if;
  if jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'Configuración inválida'; end if;
  b := p_settings->'business';
  if b is not null then
    if jsonb_typeof(b) <> 'object' then raise exception 'Datos del negocio inválidos'; end if;
    if b ? 'business_name' and coalesce(btrim(b->>'business_name'), '') = '' then raise exception 'El nombre del negocio es obligatorio'; end if;
    if b ? 'ruc' and btrim(coalesce(b->>'ruc', '')) <> '' and not pos_valid_ruc(btrim(b->>'ruc')) then
      raise exception 'RUC inválido (11 dígitos, empieza en 10, 15, 17 o 20)';
    end if;
    update settings s set
      business_name = case when b ? 'business_name' then btrim(b->>'business_name') else s.business_name end,
      ruc = case when b ? 'ruc' then btrim(coalesce(b->>'ruc', '')) else s.ruc end,
      address = case when b ? 'address' then btrim(coalesce(b->>'address', '')) else s.address end,
      phone = case when b ? 'phone' then btrim(coalesce(b->>'phone', '')) else s.phone end,
      scale = case when b ? 'scale' and jsonb_typeof(b->'scale') = 'object' then b->'scale' else s.scale end,
      daily_goal_cents = case when b ? 'daily_goal_cents' then (b->>'daily_goal_cents')::integer else s.daily_goal_cents end,
      min_margin_pct = case when b ? 'min_margin_pct' then (b->>'min_margin_pct')::numeric else s.min_margin_pct end,
      updated_at = now(),
      updated_by = (select p.id from profiles p where p.id = auth.uid())
    where s.id;
  end if;
  if p_settings ? 'appearance' then perform save_appearance(p_settings->'appearance', p_reason, p_from); end if;
  v_keys := p_settings->'quick_keys';
  if v_keys is not null then
    if jsonb_typeof(v_keys) <> 'array' then raise exception 'Las teclas deben ser una lista'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id::text, 'label', label) order by position), '[]'::jsonb)
      into v_cur from quick_keys;
    select coalesce(jsonb_agg(jsonb_build_object('product_id', k->>'product_id', 'label', nullif(btrim(coalesce(k->>'label', '')), ''))
                              order by o), '[]'::jsonb)
      into v_new from jsonb_array_elements(v_keys) with ordinality e(k, o);
    if v_cur is distinct from v_new then perform set_quick_keys(v_keys); end if;
  end if;
end;
$$;

-- ───────────────────────── Borrar un producto de prueba ─────────────────────────

-- Solo productos cuyo código y nombre empiezan con «zz-prueba-», sin ventas, movimientos, comprobantes ni combos que
-- los usen. Se llevan sus códigos, precios, promociones y las anotaciones de la bitácora que los nombran.
create or replace function delete_test_product(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare p products;
begin
  if not has_permission('productos') then raise exception 'No tienes permiso para borrar productos de prueba'; end if;
  select * into p from products where id = p_id for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if p.barcode not like 'zz-prueba-%' or p.name not like 'zz-prueba-%' then
    raise exception 'Solo se borran productos de prueba (código y nombre empiezan con zz-prueba-)';
  end if;
  if exists (select 1 from sale_items where product_id = p_id) or exists (select 1 from stock_movements where product_id = p_id)
     or exists (select 1 from purchase_doc_lines where product_id = p_id) then
    raise exception 'Ese producto de prueba ya tiene ventas, movimientos o comprobantes: no se borra';
  end if;
  if exists (select 1 from combo_items where part_id = p_id) then raise exception 'Es parte de un combo: borra primero el combo'; end if;
  delete from promotions where product_id = p_id;
  delete from price_changes where product_id = p_id;
  delete from product_codes where product_id = p_id;
  delete from products where id = p_id; -- con él: precios por mayor, partes de su combo, precios programados y teclas
  delete from activity_log where position(p.name in detail) > 0;
end;
$$;

-- ───────────────────────── Permisos ─────────────────────────

grant select on catalog_products to authenticated;
-- save_settings corre con los permisos de quien llama y revisa el RUC con esta función pura.
grant execute on function pos_valid_ruc(text) to authenticated;
revoke execute on function team_names(), save_products(jsonb), save_settings(jsonb, text, timestamptz), delete_test_product(uuid)
  from public, anon;
grant execute on function team_names(), save_products(jsonb), save_settings(jsonb, text, timestamptz), delete_test_product(uuid)
  to authenticated;
