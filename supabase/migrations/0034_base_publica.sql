-- 0034 (bloque 157: alta por escaneo con base pública de productos). Refleja en Postgres lo que hace la app:
-- 1. `settings.lookup` (jsonb): interruptor de la consulta a Open Food Facts al escanear un código desconocido
--    ({"enabled": true, "usePhoto": false}). `{}` = apagado (lo de fábrica). La consulta la hace el navegador: la base
--    solo guarda la elección. `pos_lookup_problem` repite las reglas de `normalizeLookup`/`lookupProblem` de
--    src/domain/productLookup.ts (solo esas dos claves, sí o no).
-- 2. `save_settings` guarda `business.lookup` y `settings_activity` lo anota en la bitácora como «base pública de
--    productos» (copias de 0033 con una línea más cada una).
-- Asociar el código real a un producto de la plantilla no necesita SQL: es un `save_products` normal (código, códigos
-- adicionales, precio y activo), que ya valida todo.

alter table settings add column lookup jsonb not null default '{}'::jsonb;

-- Primer problema del interruptor o null. `{}` vale (apagado).
create or replace function pos_lookup_problem(p jsonb) returns text
language plpgsql immutable as $$
declare
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'La base pública de productos debe ser un objeto'; end if;
  for k in select jsonb_object_keys(p) loop
    if k <> all (array['enabled', 'usePhoto']) then return 'Dato desconocido en la base pública de productos: ' || k; end if;
    if jsonb_typeof(p -> k) <> 'boolean' then return 'La base pública de productos debe ser sí o no'; end if;
  end loop;
  return null;
end;
$$;

alter table settings add constraint settings_lookup_ok check (pos_lookup_problem(lookup) is null);

-- ───────────────────────── Guardar la configuración (0033 + lookup) ─────────────────────────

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
    if b ? 'lookup' and pos_lookup_problem(b->'lookup') is not null then raise exception '%', pos_lookup_problem(b->'lookup'); end if;
    update settings s set
      business_name = case when b ? 'business_name' then btrim(b->>'business_name') else s.business_name end,
      ruc = case when b ? 'ruc' then btrim(coalesce(b->>'ruc', '')) else s.ruc end,
      address = case when b ? 'address' then btrim(coalesce(b->>'address', '')) else s.address end,
      phone = case when b ? 'phone' then btrim(coalesce(b->>'phone', '')) else s.phone end,
      scale = case when b ? 'scale' and jsonb_typeof(b->'scale') = 'object' then b->'scale' else s.scale end,
      daily_goal_cents = case when b ? 'daily_goal_cents' then (b->>'daily_goal_cents')::integer else s.daily_goal_cents end,
      min_margin_pct = case when b ? 'min_margin_pct' then (b->>'min_margin_pct')::numeric else s.min_margin_pct end,
      pricing = case when b ? 'pricing' then b->'pricing' else s.pricing end,
      lookup = case when b ? 'lookup' then b->'lookup' else s.lookup end,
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

-- ───────────────────────── Bitácora de configuración (0033 + lookup) ─────────────────────────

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
  if new.lookup is distinct from old.lookup then parts := parts || 'base pública de productos'::text; end if;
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

revoke execute on function pos_lookup_problem(jsonb) from public, anon;
grant execute on function pos_lookup_problem(jsonb) to authenticated;
