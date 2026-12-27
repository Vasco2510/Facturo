-- 0043 (bloque 266, pedido de V45C0 el 2026-12-27): cobro con Yape mostrando el QR de la tienda.
-- 1. `settings.yape` (jsonb): {"qrText": lo que dice el QR de Yape, "phone": celular de 9 dígitos que empieza en 9,
--    "holder": titular}. `{}` = sin Yape (lo de fábrica). No se guarda ninguna imagen: la app lee el QR de la foto y
--    guarda su texto. `pos_yape_problem` repite las reglas de `yapeProblem` de src/domain/yapeQr.ts.
-- 2. `save_settings` guarda `business.yape` y `settings_activity` lo anota como «QR de Yape» (copias de 0034 con una
--    línea más cada una).

alter table settings add column if not exists yape jsonb not null default '{}'::jsonb;

-- Primer problema de los datos de Yape o null. `{}` vale (sin Yape).
create or replace function pos_yape_problem(p jsonb) returns text
language plpgsql immutable as $$
declare
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'Los datos de Yape no tienen la forma esperada'; end if;
  for k in select jsonb_object_keys(p) loop
    if k <> all (array['qrText', 'phone', 'holder']) then return 'Dato desconocido en Yape: ' || k; end if;
    if jsonb_typeof(p -> k) <> 'string' then return 'Los datos de Yape no tienen la forma esperada'; end if;
  end loop;
  if char_length(coalesce(p ->> 'qrText', '')) > 1200 then return 'El QR de Yape es demasiado largo (hasta 1200 caracteres)'; end if;
  if coalesce(p ->> 'qrText', '') ~ '[[:cntrl:]]' then return 'El QR de Yape tiene caracteres que no se pueden guardar'; end if;
  if coalesce(p ->> 'phone', '') <> '' and (p ->> 'phone') !~ '^9[0-9]{8}$' then
    return 'El celular de Yape debe tener 9 dígitos y empezar en 9';
  end if;
  if coalesce(p ->> 'holder', '') <> btrim(coalesce(p ->> 'holder', '')) then return 'El titular de Yape no debe empezar ni terminar con espacios'; end if;
  if char_length(coalesce(p ->> 'holder', '')) > 60 then return 'El titular de Yape puede tener hasta 60 caracteres'; end if;
  return null;
end;
$$;

alter table settings add constraint settings_yape_ok check (pos_yape_problem(yape) is null);

-- ───────────────────────── Guardar la configuración (0034 + yape) ─────────────────────────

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
    if b ? 'yape' and pos_yape_problem(b->'yape') is not null then raise exception '%', pos_yape_problem(b->'yape'); end if;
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
      yape = case when b ? 'yape' then b->'yape' else s.yape end,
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

-- ───────────────────────── Bitácora de configuración (0034 + yape) ─────────────────────────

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
  if new.yape is distinct from old.yape then parts := parts || 'QR de Yape'::text; end if;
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

revoke execute on function pos_yape_problem(jsonb) from public, anon;
grant execute on function pos_yape_problem(jsonb) to authenticated;
