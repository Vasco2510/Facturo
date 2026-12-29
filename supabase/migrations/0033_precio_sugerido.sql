-- 0033 (bloque 156: precio sugerido desde el costo). Refleja en Postgres lo que hace la app:
-- 1. `settings.pricing` (jsonb): margen objetivo general y por categoría y terminaciones de los precios
--    ({"defaultPct": 25, "byCategory": {"bebidas": 40}, "endings": [10, 50, 90]}). `{}` = los valores de fábrica de la app
--    (25 %, .10 .50 .90). `pos_pricing_problem` repite las reglas de `pricingProblem` de src/domain/suggestedPrice.ts.
-- 2. `save_settings` guarda `business.pricing` (copia de 0023 con una línea más) y `settings_activity` lo anota en la
--    bitácora como «márgenes y terminaciones de precios» (copia de 0020 con una línea más).
-- 3. `apply_suggested_prices(p_changes, p_note)`: pone el precio sugerido a productos activos o inactivos (los de la
--    plantilla esperan precio) en una sola transacción; cada cambio queda en price_changes (trigger products_guard) y
--    una línea en la bitácora con el texto de la app. No activa ningún producto. Pide «Cambiar precios».

alter table settings add column pricing jsonb not null default '{}'::jsonb;

-- Primer problema de una configuración de márgenes o null. `{}` vale (fábrica).
create or replace function pos_pricing_problem(p jsonb) returns text
language plpgsql immutable as $$
declare
  k text;
  v jsonb;
  e jsonb;
  n numeric;
  v_ends numeric[] := '{}';
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'Los márgenes deben ser un objeto'; end if;
  for k in select jsonb_object_keys(p) loop
    if k <> all (array['defaultPct', 'byCategory', 'endings']) then return 'Dato desconocido en los márgenes: ' || k; end if;
  end loop;
  if p ? 'defaultPct' then
    if jsonb_typeof(p -> 'defaultPct') <> 'number' then return 'El margen general debe ser un número'; end if;
    n := (p ->> 'defaultPct')::numeric;
    if n <= 0 or n > 500 or n <> round(n, 1) then return 'El margen general debe estar entre 0 y 500 %, con hasta un decimal'; end if;
  end if;
  if p ? 'byCategory' then
    if jsonb_typeof(p -> 'byCategory') <> 'object' then return 'Los márgenes por categoría deben ser un objeto'; end if;
    for k, v in select * from jsonb_each(p -> 'byCategory') loop
      if btrim(k) = '' then return 'Hay un margen sin categoría'; end if;
      if jsonb_typeof(v) <> 'number' then return format('El margen de %s debe ser un número', k); end if;
      n := v::text::numeric;
      if n <= 0 or n > 500 or n <> round(n, 1) then return format('El margen de %s debe estar entre 0 y 500 %%, con hasta un decimal', k); end if;
    end loop;
  end if;
  if p ? 'endings' then
    if jsonb_typeof(p -> 'endings') <> 'array' or jsonb_array_length(p -> 'endings') not between 1 and 10 then
      return 'Las terminaciones son de 1 a 10 números distintos entre 0 y 99 céntimos';
    end if;
    for e in select * from jsonb_array_elements(p -> 'endings') loop
      if jsonb_typeof(e) <> 'number' then return 'Las terminaciones son de 1 a 10 números distintos entre 0 y 99 céntimos'; end if;
      n := e::text::numeric;
      if n <> trunc(n) or n < 0 or n > 99 or n = any (v_ends) then
        return 'Las terminaciones son de 1 a 10 números distintos entre 0 y 99 céntimos';
      end if;
      v_ends := v_ends || n;
    end loop;
  end if;
  return null;
end;
$$;

alter table settings add constraint settings_pricing_ok check (pos_pricing_problem(pricing) is null);

-- ───────────────────────── Guardar la configuración (0023 + pricing) ─────────────────────────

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
    if b ? 'pricing' and pos_pricing_problem(b->'pricing') is not null then raise exception '%', pos_pricing_problem(b->'pricing'); end if;
    update settings s set
      business_name = case when b ? 'business_name' then btrim(b->>'business_name') else s.business_name end,
      ruc = case when b ? 'ruc' then btrim(coalesce(b->>'ruc', '')) else s.ruc end,
      address = case when b ? 'address' then btrim(coalesce(b->>'address', '')) else s.address end,
      phone = case when b ? 'phone' then btrim(coalesce(b->>'phone', '')) else s.phone end,
      scale = case when b ? 'scale' and jsonb_typeof(b->'scale') = 'object' then b->'scale' else s.scale end,
      daily_goal_cents = case when b ? 'daily_goal_cents' then (b->>'daily_goal_cents')::integer else s.daily_goal_cents end,
      min_margin_pct = case when b ? 'min_margin_pct' then (b->>'min_margin_pct')::numeric else s.min_margin_pct end,
      pricing = case when b ? 'pricing' then b->'pricing' else s.pricing end,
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

-- ───────────────────────── Bitácora de configuración (0020 + pricing) ─────────────────────────

create or replace function settings_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  parts text[] := '{}';
  v_reason text := current_setting('pos.appearance_reason', true);
  v_from timestamptz := nullif(current_setting('pos.appearance_from', true), '')::timestamptz;
  v_how text;
begin
  if new.business_name is distinct from old.business_name then parts := parts || 'nombre del negocio'::text; end if;
  if new.ruc is distinct from old.ruc then parts := parts || 'RUC'::text; end if;
  if new.address is distinct from old.address then parts := parts || 'dirección'::text; end if;
  if new.phone is distinct from old.phone then parts := parts || 'teléfono'::text; end if;
  if new.ticket_footer is distinct from old.ticket_footer then parts := parts || 'pie del ticket'::text; end if;
  if new.texts is distinct from old.texts then parts := parts || 'textos'::text; end if;
  if new.theme is distinct from old.theme then parts := parts || 'colores'::text; end if;
  if new.theme_dark is distinct from old.theme_dark then parts := parts || 'colores oscuros'::text; end if;
  if new.color_mode is distinct from old.color_mode then parts := parts || 'modo claro u oscuro'::text; end if;
  if new.typography is distinct from old.typography then parts := parts || 'tipografía'::text; end if;
  if new.style is distinct from old.style then parts := parts || 'estilo'::text; end if;
  if new.logo_url is distinct from old.logo_url then parts := parts || 'logo'::text; end if;
  if new.scale is distinct from old.scale then parts := parts || 'balanza'::text; end if;
  if new.allow_negative_stock is distinct from old.allow_negative_stock then parts := parts || 'venta sin stock'::text; end if;
  if new.daily_goal_cents is distinct from old.daily_goal_cents then parts := parts || 'meta del día'::text; end if;
  if new.min_margin_pct is distinct from old.min_margin_pct then parts := parts || 'margen mínimo'::text; end if;
  if new.pricing is distinct from old.pricing then parts := parts || 'márgenes y terminaciones de precios'::text; end if;
  if cardinality(parts) > 0 then
    v_how := case v_reason
      when 'restaurada' then 'Apariencia: volvió a la versión' ||
        coalesce(' del ' || to_char(v_from at time zone 'America/Lima', 'DD/MM/YY, HH24:MI'), ' anterior') || ' · '
      when 'importada' then 'Apariencia: importada de un archivo .json · '
      else '' end;
    perform pos_log('configuracion', v_how || 'Cambió: ' || array_to_string(parts, ', '));
  end if;
  return null;
end;
$$;

-- ───────────────────────── Precio sugerido en lote ─────────────────────────

-- p_changes: [{product_id, price_cents}] (lo que calculó la vista previa de la app). La base revisa cada uno: producto
-- existente, precio entero de 10 céntimos a S/ 10 000 y que su precio por mayor siga siendo menor. Aplica todo o nada,
-- sin tocar «activo». p_note es la línea de la bitácora (la arma la app: «Precio sugerido desde el costo (…): N productos»).
create or replace function apply_suggested_prices(p_changes jsonb, p_note text default null)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c jsonb;
  v_id uuid;
  v_price integer;
  v_prod products;
  v_tier record;
  v_ids uuid[] := '{}';
  v_n integer := 0;
begin
  if not has_permission('cambiar_precios') then raise exception 'No tienes permiso para cambiar precios en lote'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then raise exception 'No hay precios para cambiar'; end if;
  if jsonb_array_length(p_changes) > 1000 then raise exception 'Son demasiados productos juntos (máximo 1000)'; end if;
  -- Primero se revisan todos: si uno falla, no se cambia ninguno.
  for c in select * from jsonb_array_elements(p_changes) loop
    if jsonb_typeof(c) <> 'object' or jsonb_typeof(c -> 'price_cents') is distinct from 'number'
       or (c ->> 'price_cents')::numeric <> trunc((c ->> 'price_cents')::numeric) then raise exception 'Precio inválido'; end if;
    v_id := (c ->> 'product_id')::uuid;
    v_price := (c ->> 'price_cents')::integer;
    if v_id = any (v_ids) then raise exception 'Un producto está repetido en la lista'; end if;
    v_ids := v_ids || v_id;
    if v_price < 10 or v_price > 1000000 then raise exception 'El precio quedaría en cero o negativo'; end if;
    select * into v_prod from products where id = v_id for update;
    if not found then raise exception 'Producto no encontrado'; end if;
    select t.min_qty, t.price_cents into v_tier from wholesale_tiers t where t.product_id = v_id and t.price_cents >= v_price order by t.min_qty limit 1;
    if found then
      raise exception '%: su precio por mayor desde % (%) dejaría de ser menor: cámbialo primero', v_prod.name, trim_scale(v_tier.min_qty), pos_pen(v_tier.price_cents);
    end if;
  end loop;
  for c in select * from jsonb_array_elements(p_changes) loop
    update products set price_cents = (c ->> 'price_cents')::integer where id = (c ->> 'product_id')::uuid;
    v_n := v_n + 1;
  end loop;
  perform pos_log('producto', coalesce(nullif(btrim(p_note), ''),
    format('Precio sugerido desde el costo: %s producto%s', v_n, case when v_n = 1 then '' else 's' end)));
  return v_n;
end;
$$;

-- ───────────────────────── Permisos ─────────────────────────

revoke execute on function pos_pricing_problem(jsonb), apply_suggested_prices(jsonb, text) from public, anon;
grant execute on function pos_pricing_problem(jsonb), apply_suggested_prices(jsonb, text) to authenticated;
