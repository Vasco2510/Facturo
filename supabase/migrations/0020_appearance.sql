-- Apariencia (bloques 140 a 146): colores claros y oscuros, modo, letras, estilo, textos, versiones e íconos.
-- Mismas reglas que la app (src/domain/theme.ts, typography.ts, style.ts, texts.ts y appearanceVersions.ts).
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.
--
-- Qué cambia:
-- - settings suma theme_dark (jsonb), color_mode ('claro' / 'oscuro' / 'auto'), style (jsonb) y texts (jsonb).
--   theme, theme_dark, typography, style y texts se validan con las opciones de la app (un campo que falta = el de
--   fábrica, como normalize*; un campo desconocido o una opción que no existe se rechaza). ticket_footer hasta 200.
-- - settings.logo_url guarda la RUTA del archivo en el bucket "branding" (no la URL ni el dato): un nombre plano
--   como «logo-20261216-1030.png». Así cada versión de la apariencia guarda solo esa ruta y no el logo entero.
--   La app debe subir cada logo nuevo con otro nombre: un archivo que usa la configuración o alguna versión no se borra.
-- - appearance_versions: cada cambio de la apariencia deja una versión (últimas 15, la más nueva primero, con quién
--   y cuándo; el primer cambio deja también «inicial» = cómo estaba antes). La llena un trigger, así que vale para
--   save_appearance y para un update directo. Solo la lee quien tiene «Configuración del negocio».
-- - save_appearance(apariencia, motivo, desde) y restore_appearance_version(id): guardar, importar o volver a una
--   versión, con el motivo en la versión y en la bitácora («Apariencia: volvió a la versión del …»).
-- - Bucket público "app-icons" (PNG, máx. 256 KB) para los íconos de la app instalada: icon-192.png e icon-512.png.
-- Cambiar la apariencia pide has_permission('configuracion') (política de settings de 0018 y estas funciones).

-- ───────────────────────── Validación (bloques 141 a 144) ─────────────────────────

-- Colores: objeto con los 9 colores de Theme (todos opcionales), cada uno #rrggbb. La app guarda siempre 6 dígitos.
create or replace function pos_theme_problem(j jsonb, p_label text) returns text
language plpgsql immutable as $$
declare k text;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return p_label || ': deben ser un objeto'; end if;
  for k in select jsonb_object_keys(j) loop
    if k <> all (array['primary', 'accent', 'background', 'surface', 'text', 'header', 'button', 'warning', 'error']) then
      return p_label || ': color desconocido ' || k;
    end if;
    if jsonb_typeof(j -> k) <> 'string' or (j ->> k) !~ '^#[0-9a-fA-F]{6}$' then
      return p_label || ': color inválido en ' || k;
    end if;
  end loop;
  return null;
end;
$$;

-- Ayudante: qué opción de una lista no se reconoce (null si todo bien). p_opts: {campo: [opciones]}.
create or replace function pos_options_problem(j jsonb, p_label text, p_opts jsonb) returns text
language plpgsql immutable as $$
declare k text;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return p_label || ': debe ser un objeto'; end if;
  for k in select jsonb_object_keys(j) loop
    if not p_opts ? k then return p_label || ': campo desconocido ' || k; end if;
    if jsonb_typeof(j -> k) <> 'string' or not (p_opts -> k) ? (j ->> k) then
      return p_label || ': opción desconocida en ' || k;
    end if;
  end loop;
  return null;
end;
$$;

-- Letras (bloque 143): FONT_OPTIONS, SIZE_OPTIONS, HEADING_WEIGHT_OPTIONS y TOTAL_SIZE_OPTIONS.
create or replace function pos_typography_problem(j jsonb) returns text
language sql immutable as $$
  select pos_options_problem(j, 'Letras', '{
    "font": ["system", "serif", "rounded", "mono"],
    "size": ["small", "normal", "large"],
    "headingFont": ["system", "serif", "rounded", "mono"],
    "headingWeight": ["normal", "semibold", "bold", "black"],
    "totalSize": ["normal", "grande", "enorme"]
  }'::jsonb)
$$;

-- Estilo (bloque 142): CORNER_OPTIONS, DENSITY_OPTIONS y CASH_BUTTON_OPTIONS.
create or replace function pos_style_problem(j jsonb) returns text
language sql immutable as $$
  select pos_options_problem(j, 'Estilo', '{
    "corners": ["rectas", "suaves", "redondas"],
    "density": ["compacta", "normal", "amplia"],
    "cashButtons": ["normal", "grande", "enorme"]
  }'::jsonb)
$$;

-- Textos (bloque 144): largos de TEXT_LIMITS (sin espacios de más) y nombres de módulos sin repetir, como textsProblem.
create or replace function pos_texts_problem(j jsonb) returns text
language plpgsql immutable as $$
declare
  f record;
  k text;
  v_names jsonb;
  v_ids text[] := array['caja', 'vitrina', 'cuentas', 'finanzas', 'equipo'];
  v_defaults text[] := array['Caja', 'Vitrina', 'Cuentas', 'Finanzas', 'Equipo'];
  v_eff text[] := '{}';
  v_name text;
  i integer;
  m integer;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return 'Textos: debe ser un objeto'; end if;
  for k in select jsonb_object_keys(j) loop
    if k <> all (array['headerName', 'cashGreeting', 'ticketHeader', 'ticketSocial', 'ticketNote', 'moduleNames']) then
      return 'Textos: campo desconocido ' || k;
    end if;
  end loop;
  for f in select * from (values
      ('headerName', 'Nombre en la cabecera', 40, 1),
      ('cashGreeting', 'Saludo de la Caja', 80, 2),
      ('ticketHeader', 'Encabezado del ticket', 80, 3),
      ('ticketSocial', 'Redes o WhatsApp en el ticket', 60, 4),
      ('ticketNote', 'Pie del ticket', 120, 5)
    ) as x(key, label, max, ord) order by ord loop
    if j ? f.key then
      if jsonb_typeof(j -> f.key) <> 'string' then return f.label || ': debe ser texto'; end if;
      if char_length(trim(j ->> f.key)) > f.max then return f.label || ': hasta ' || f.max || ' caracteres'; end if;
    end if;
  end loop;
  v_names := coalesce(j -> 'moduleNames', '{}');
  if jsonb_typeof(v_names) <> 'object' then return 'Textos: los nombres de los módulos deben ser un objeto'; end if;
  for k in select jsonb_object_keys(v_names) loop
    if k <> all (v_ids) then return 'Módulo desconocido: ' || k; end if;
    if jsonb_typeof(v_names -> k) <> 'string' then return 'Nombre del módulo ' || k || ': debe ser texto'; end if;
  end loop;
  for i in 1 .. 5 loop
    v_name := coalesce(nullif(trim(v_names ->> v_ids[i]), ''), v_defaults[i]);
    if char_length(v_name) > 16 then return 'Nombre del módulo ' || v_defaults[i] || ': hasta 16 caracteres'; end if;
    m := array_position(v_eff, lower(v_name));
    if m is not null then return 'Los módulos ' || v_defaults[m] || ' y ' || v_defaults[i] || ' no pueden llamarse igual'; end if;
    v_eff := v_eff || lower(v_name);
  end loop;
  return null;
end;
$$;

-- Ruta del logo en el bucket "branding": un nombre plano, sin carpetas ni «..», PNG / JPEG / WebP.
create or replace function pos_logo_path_ok(p_name text) returns boolean
language sql immutable as $$
  select coalesce(p_name ~ '^[A-Za-z0-9_-][A-Za-z0-9._-]{0,79}\.(png|jpe?g|webp)$' and p_name not like '%..%', false)
$$;

-- ───────────────────────── Columnas nuevas de settings ─────────────────────────

alter table settings
  add column if not exists theme_dark jsonb not null default '{}', -- colores oscuros (bloque 141)
  add column if not exists color_mode text not null default 'claro', -- claro, oscuro o auto (bloque 141)
  add column if not exists style jsonb not null default '{}', -- esquinas, densidad y botones de la Caja (bloque 142)
  add column if not exists texts jsonb not null default '{}'; -- cabecera, saludo, ticket y módulos (bloque 144)

comment on column settings.logo_url is 'Ruta del logo en el bucket "branding" (nombre plano, p. ej. logo-20261216.png), no la URL';

alter table settings
  add constraint settings_color_mode_check check (color_mode in ('claro', 'oscuro', 'auto')),
  add constraint settings_theme_check check (pos_theme_problem(theme, 'Colores') is null),
  add constraint settings_theme_dark_check check (pos_theme_problem(theme_dark, 'Colores oscuros') is null),
  add constraint settings_typography_check check (pos_typography_problem(typography) is null),
  add constraint settings_style_check check (pos_style_problem(style) is null),
  add constraint settings_texts_check check (pos_texts_problem(texts) is null),
  add constraint settings_ticket_footer_check check (char_length(trim(ticket_footer)) <= 200),
  add constraint settings_logo_path_check check (logo_url is null or pos_logo_path_ok(logo_url));

-- ───────────────────────── Versiones de la apariencia (bloque 146) ─────────────────────────

-- La apariencia de una fila de settings, con las claves de AppearanceData (el logo como ruta: logoPath).
create or replace function pos_appearance_of(s settings) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'logoPath', s.logo_url, 'theme', s.theme, 'themeDark', s.theme_dark, 'colorMode', s.color_mode,
    'typography', s.typography, 'style', s.style, 'ticketFooter', s.ticket_footer, 'texts', s.texts)
$$;

-- Primer problema de una apariencia (completa o parcial) o null. Mismos textos que arriba.
create or replace function pos_appearance_problem(p jsonb) returns text
language plpgsql immutable as $$
declare k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'La apariencia debe ser un objeto'; end if;
  for k in select jsonb_object_keys(p) loop
    if k <> all (array['logoPath', 'theme', 'themeDark', 'colorMode', 'typography', 'style', 'ticketFooter', 'texts']) then
      return 'Campo desconocido: ' || k;
    end if;
  end loop;
  if p ? 'logoPath' and jsonb_typeof(p -> 'logoPath') <> 'null'
     and (jsonb_typeof(p -> 'logoPath') <> 'string' or not pos_logo_path_ok(p ->> 'logoPath')) then
    return 'Logo: ruta inválida en el bucket branding';
  end if;
  if p ? 'theme' and pos_theme_problem(p -> 'theme', 'Colores') is not null then return pos_theme_problem(p -> 'theme', 'Colores'); end if;
  if p ? 'themeDark' and pos_theme_problem(p -> 'themeDark', 'Colores oscuros') is not null then
    return pos_theme_problem(p -> 'themeDark', 'Colores oscuros');
  end if;
  if p ? 'colorMode' and (jsonb_typeof(p -> 'colorMode') <> 'string' or (p ->> 'colorMode') <> all (array['claro', 'oscuro', 'auto'])) then
    return 'Modo desconocido: usa claro, oscuro o auto';
  end if;
  if p ? 'typography' and pos_typography_problem(p -> 'typography') is not null then return pos_typography_problem(p -> 'typography'); end if;
  if p ? 'style' and pos_style_problem(p -> 'style') is not null then return pos_style_problem(p -> 'style'); end if;
  if p ? 'ticketFooter' then
    if jsonb_typeof(p -> 'ticketFooter') <> 'string' then return 'El agradecimiento del ticket debe ser texto'; end if;
    if char_length(trim(p ->> 'ticketFooter')) > 200 then return 'El agradecimiento del ticket puede tener hasta 200 caracteres'; end if;
  end if;
  if p ? 'texts' and pos_texts_problem(p -> 'texts') is not null then return pos_texts_problem(p -> 'texts'); end if;
  return null;
end;
$$;

create table appearance_versions (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity, -- orden exacto (dos versiones pueden nacer en el mismo instante)
  created_at timestamptz not null default now(),
  created_by uuid references profiles (id) on delete set null,
  created_by_name text not null, -- el nombre de ese momento (si el usuario cambia de nombre, la versión no cambia)
  reason text not null check (reason in ('guardado', 'restaurada', 'importada', 'inicial')),
  restored_from timestamptz, -- si es «restaurada»: fecha de la versión a la que se volvió
  appearance jsonb not null check (pos_appearance_problem(appearance) is null),
  check (restored_from is null or reason = 'restaurada')
);
create index appearance_versions_seq on appearance_versions (seq desc);

-- Tope de versiones (MAX_APPEARANCE_VERSIONS en la app).
create or replace function pos_max_appearance_versions() returns integer
language sql immutable as $$ select 15 $$;

-- Deja la versión cuando cambia la apariencia. El motivo y la fecha de la versión restaurada llegan por
-- set_config('pos.appearance_reason' / 'pos.appearance_from', …, true) desde save_appearance; si no, «guardado».
create or replace function settings_appearance_version() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reason text := coalesce(nullif(current_setting('pos.appearance_reason', true), ''), 'guardado');
  v_from timestamptz;
  v_by uuid;
  v_name text;
begin
  if v_reason <> all (array['guardado', 'restaurada', 'importada']) then v_reason := 'guardado'; end if;
  if v_reason = 'restaurada' then v_from := nullif(current_setting('pos.appearance_from', true), '')::timestamptz; end if;
  select p.id, p.display_name into v_by, v_name from profiles p where p.id = auth.uid();
  v_name := coalesce(v_name, 'Sistema');
  if not exists (select 1 from appearance_versions) then
    insert into appearance_versions (created_by, created_by_name, reason, appearance)
    values (v_by, v_name, 'inicial', pos_appearance_of(old));
  end if;
  insert into appearance_versions (created_by, created_by_name, reason, restored_from, appearance)
  values (v_by, v_name, v_reason, v_from, pos_appearance_of(new));
  delete from appearance_versions where id not in (
    select id from appearance_versions order by seq desc limit pos_max_appearance_versions());
  return null;
end;
$$;
create trigger settings_appearance_version after update on settings for each row
  when (pos_appearance_of(new) is distinct from pos_appearance_of(old)) execute function settings_appearance_version();

-- La bitácora de configuración suma las partes nuevas y, si no es un guardado normal, cómo se guardó
-- (como appearanceSaveNote: «Apariencia: volvió a la versión del 16/12/26, 10:30 · Cambió: colores»).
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

-- Guarda la apariencia (Vitrina › Apariencia). p_appearance trae las claves de AppearanceData; la que no viene
-- queda como está (logoPath: null = sin logo). Motivo: 'guardado', 'importada' o 'restaurada' (con p_from).
-- Devuelve la apariencia guardada. Si no cambia nada, no deja versión ni bitácora.
create or replace function save_appearance(p_appearance jsonb, p_reason text default 'guardado', p_from timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_problem text;
  s settings;
begin
  if not has_permission('configuracion') then raise exception 'No tienes permiso para cambiar la apariencia'; end if;
  if p_reason is null or p_reason <> all (array['guardado', 'importada', 'restaurada']) then
    raise exception 'Motivo desconocido: usa guardado, importada o restaurada';
  end if;
  v_problem := pos_appearance_problem(p_appearance);
  if v_problem is not null then raise exception '%', v_problem; end if;
  perform set_config('pos.appearance_reason', p_reason, true);
  perform set_config('pos.appearance_from', case when p_reason = 'restaurada' then coalesce(p_from::text, '') else '' end, true);
  update settings st set
    logo_url = case when p_appearance ? 'logoPath' then p_appearance ->> 'logoPath' else st.logo_url end,
    theme = coalesce(p_appearance -> 'theme', st.theme),
    theme_dark = coalesce(p_appearance -> 'themeDark', st.theme_dark),
    color_mode = coalesce(p_appearance ->> 'colorMode', st.color_mode),
    typography = coalesce(p_appearance -> 'typography', st.typography),
    style = coalesce(p_appearance -> 'style', st.style),
    ticket_footer = coalesce(trim(p_appearance ->> 'ticketFooter'), st.ticket_footer),
    texts = coalesce(p_appearance -> 'texts', st.texts),
    updated_at = now(),
    updated_by = (select p.id from profiles p where p.id = auth.uid())
  returning * into s;
  -- Los triggers deciden: sin cambio real no hay versión (WHEN) ni bitácora (sin partes).
  perform set_config('pos.appearance_reason', '', true);
  perform set_config('pos.appearance_from', '', true);
  return pos_appearance_of(s);
end;
$$;

-- Vuelve a una versión de la lista (queda como una versión nueva «restaurada», con la fecha de aquella).
create or replace function restore_appearance_version(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v appearance_versions;
begin
  if not has_permission('configuracion') then raise exception 'No tienes permiso para cambiar la apariencia'; end if;
  select * into v from appearance_versions where id = p_id;
  if not found then raise exception 'Esa versión ya no está en el historial (se guardan las últimas %)', pos_max_appearance_versions(); end if;
  return save_appearance(v.appearance, 'restaurada', v.created_at);
end;
$$;

alter table appearance_versions enable row level security;
create policy "configuración ve versiones de la apariencia" on appearance_versions for select to authenticated
  using (has_permission('configuracion'));
grant select on appearance_versions to authenticated;

-- ───────────────────────── Logo: nombre válido y sin borrar lo que se usa ─────────────────────────

-- ¿La configuración o alguna versión guardada usa este archivo del bucket "branding"?
create or replace function pos_branding_in_use(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from settings where logo_url = p_name)
      or exists (select 1 from appearance_versions where appearance ->> 'logoPath' = p_name)
$$;

-- Borrar o cambiar con un where pide además poder ver la fila (RLS): sin esta política nadie podía borrar un logo.
-- El bucket ya es público de lectura (el logo sale en el ticket).
create policy "personal ve el logo" on storage.objects for select to authenticated using (bucket_id = 'branding');
drop policy "configuración sube logo" on storage.objects;
drop policy "configuración cambia logo" on storage.objects;
drop policy "configuración borra logo" on storage.objects;
create policy "configuración sube logo" on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and has_permission('configuracion') and pos_logo_path_ok(name));
-- Cambiar un archivo en uso cambiaría versiones viejas: cada logo nuevo va con otro nombre.
create policy "configuración cambia logo" on storage.objects for update to authenticated
  using (bucket_id = 'branding' and has_permission('configuracion') and not pos_branding_in_use(name))
  with check (bucket_id = 'branding' and has_permission('configuracion') and pos_logo_path_ok(name));
create policy "configuración borra logo" on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and has_permission('configuracion') and not pos_branding_in_use(name));

-- ───────────────────────── Íconos de la app (bloque 145) ─────────────────────────

-- Público de lectura: el celular baja los íconos del manifest sin sesión. Solo PNG (los dibuja la app con canvas).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-icons', 'app-icons', true, 262144, array['image/png'])
on conflict (id) do nothing;

-- APP_ICON_SIZES: 192 y 512. Nombres fijos; la app agrega ?v=<updated_at> para que el celular no use el viejo.
create or replace function pos_app_icon_name_ok(p_name text) returns boolean
language sql immutable as $$
  select coalesce(p_name in ('icon-192.png', 'icon-512.png'), false)
$$;

create policy "personal ve íconos de la app" on storage.objects for select to authenticated
  using (bucket_id = 'app-icons');
create policy "configuración sube íconos" on storage.objects for insert to authenticated
  with check (bucket_id = 'app-icons' and has_permission('configuracion') and pos_app_icon_name_ok(name));
create policy "configuración cambia íconos" on storage.objects for update to authenticated
  using (bucket_id = 'app-icons' and has_permission('configuracion'))
  with check (bucket_id = 'app-icons' and has_permission('configuracion') and pos_app_icon_name_ok(name));
create policy "configuración borra íconos" on storage.objects for delete to authenticated
  using (bucket_id = 'app-icons' and has_permission('configuracion'));

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke execute on function pos_theme_problem(jsonb, text), pos_options_problem(jsonb, text, jsonb), pos_typography_problem(jsonb),
  pos_style_problem(jsonb), pos_texts_problem(jsonb), pos_logo_path_ok(text), pos_appearance_of(settings),
  pos_appearance_problem(jsonb), pos_max_appearance_versions(), settings_appearance_version(), save_appearance(jsonb, text, timestamptz),
  restore_appearance_version(uuid), pos_branding_in_use(text), pos_app_icon_name_ok(text) from public, anon;
-- Las validaciones corren en los checks con el rol de quien escribe (update directo con la política de 0018);
-- pos_logo_path_ok, pos_branding_in_use y pos_app_icon_name_ok las usan las políticas de storage.
grant execute on function pos_theme_problem(jsonb, text), pos_options_problem(jsonb, text, jsonb), pos_typography_problem(jsonb),
  pos_style_problem(jsonb), pos_texts_problem(jsonb), pos_logo_path_ok(text), pos_appearance_of(settings),
  pos_appearance_problem(jsonb), pos_max_appearance_versions(), save_appearance(jsonb, text, timestamptz),
  restore_appearance_version(uuid), pos_branding_in_use(text), pos_app_icon_name_ok(text) to authenticated;
