-- Etapa A (bloques 105 a 110): equipo con roles owner / admin / vendedor y permisos por usuario.
-- Mismas reglas que la app (src/domain/permissions.ts, users.ts, team.ts, authorize.ts y login.ts).
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.
--
-- Qué cambia:
-- - user_role suma 'owner' y 'vendedor'. 'cajero' queda como el nombre viejo de vendedor (mismos permisos).
-- - profiles suma permissions (jsonb, lista de ids del catálogo) y active. has_permission(perm) dice si quien
--   llama puede: el owner siempre; un usuario desactivado nada.
-- - El owner (o quien tenga «gestionar el equipo», solo con vendedores) cambia usuarios con save_team_member,
--   deactivate_team_member y set_user_pin, con las mismas reglas que userChangeProblem.
-- - Las políticas RLS que decían "admin" ahora piden el permiso que corresponde.
--
-- Bases de antes de la Etapa A (sin ningún owner): todo sigue como antes (perfiles nuevos de cajero, solo un
-- admin cambia roles, siempre queda un admin). Desde que se nombra al primer owner (en el editor SQL, ver
-- supabase/README.md) rigen las reglas nuevas: los perfiles nuevos nacen vendedor y desactivados hasta que el
-- equipo los active, y siempre queda un owner activo.
--
-- Nota: si `supabase db push` corre este archivo en una sola transacción, los valores nuevos del enum no se
-- pueden usar hasta el commit. Por eso aquí solo aparecen dentro de funciones plpgsql (se evalúan al llamarlas)
-- o comparados como texto (role::text = 'owner').

alter type user_role add value if not exists 'owner' before 'admin';
alter type user_role add value if not exists 'vendedor';

-- ───────────────────────── Catálogo de permisos ─────────────────────────

-- Mismo orden, ids, módulos y textos que PERMISSIONS en src/domain/permissions.ts.
create or replace function permission_catalog() returns table (id text, module text, label text, ord integer)
language sql immutable as $$
  select c.id, c.module, c.label, c.ord::integer from (values
    ('vender', 'caja', 'Vender', 1),
    ('consultar_precios', 'caja', 'Consultar precios', 2),
    ('ver_historial', 'caja', 'Ver historial de ventas', 3),
    ('anular_devolver', 'caja', 'Anular y devolver', 4),
    ('descuentos', 'caja', 'Dar descuentos', 5),
    ('productos', 'vitrina', 'Ver y editar productos', 6),
    ('cambiar_precios', 'vitrina', 'Cambiar precios', 7),
    ('ajustar_stock', 'vitrina', 'Ajustar stock', 8),
    ('importar_lote', 'vitrina', 'Importar en lote', 9),
    ('registrar_compras', 'cuentas', 'Registrar compras', 10),
    ('ver_movimiento_dia', 'cuentas', 'Ver el movimiento del día', 11),
    ('ver_finanzas', 'finanzas', 'Ver finanzas', 12),
    ('registrar_finanzas', 'finanzas', 'Registrar y corregir finanzas', 13),
    ('ver_reportes', 'reportes', 'Ver reportes', 14),
    ('configuracion', 'negocio', 'Configuración del negocio', 15),
    ('respaldo', 'negocio', 'Respaldo y restauración', 16),
    ('gestionar_equipo', 'equipo', 'Gestionar el equipo', 17)
  ) as c(id, module, label, ord)
  order by c.ord
$$;

create or replace function pos_permission_ids() returns text[]
language sql immutable as $$
  select array_agg(c.id order by c.ord) from permission_catalog() c
$$;

-- 'cajero' es el nombre viejo de vendedor.
create or replace function pos_role(p_role text) returns text
language sql immutable as $$
  select case when p_role = 'cajero' then 'vendedor' else p_role end
$$;

-- Permisos con que nace cada rol (defaultPermissions): admin y owner todos; vendedor vender, consultar e historial.
create or replace function pos_default_permissions(p_role text) returns jsonb
language sql immutable as $$
  select case when pos_role(p_role) = 'vendedor' then '["vender", "consultar_precios", "ver_historial"]'::jsonb
              else to_jsonb(pos_permission_ids()) end
$$;

-- can(): el owner siempre puede; desactivado, nada.
create or replace function pos_can(p_role text, p_permissions jsonb, p_active boolean, p_perm text) returns boolean
language sql immutable as $$
  select coalesce(p_active, false) and (p_role = 'owner' or coalesce(p_permissions ? p_perm, false))
$$;

-- Lista limpia: sin repetidos y en el orden del catálogo (los desconocidos se quitan; la regla los rechaza antes).
create or replace function pos_clean_permissions(p jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_agg(c.id order by c.ord), '[]'::jsonb) from permission_catalog() c where p ? c.id
$$;

-- ───────────────────────── Perfiles: permisos y activo ─────────────────────────

alter table profiles add column if not exists permissions jsonb;
alter table profiles add column if not exists active boolean not null default true;
update profiles set permissions = pos_default_permissions(role::text) where permissions is null;
alter table profiles alter column permissions set not null;
alter table profiles add constraint profiles_permissions_list check (jsonb_typeof(permissions) = 'array');

-- Permisos por defecto: al crear sin permisos, o al cambiar de rol sin tocar los permisos (como buildUser).
-- El owner siempre guarda todos.
create or replace function profiles_defaults() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' and new.permissions is null then
    new.permissions := pos_default_permissions(new.role::text);
  elsif tg_op = 'UPDATE' and new.role is distinct from old.role and new.permissions is not distinct from old.permissions then
    new.permissions := pos_default_permissions(new.role::text);
  end if;
  if new.role::text = 'owner' then new.permissions := to_jsonb(pos_permission_ids()); end if;
  return new;
end;
$$;
create trigger profiles_defaults before insert or update on profiles for each row execute function profiles_defaults();

create or replace function pos_has_owner() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from profiles where role::text = 'owner' and active)
$$;

-- ───────────────────────── Roles y permisos de quien llama ─────────────────────────

create or replace function has_permission(p_perm text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v boolean;
begin
  if not (p_perm = any (pos_permission_ids())) then raise exception 'Permiso desconocido: %', p_perm; end if;
  select pos_can(role::text, permissions, active, p_perm) into v from profiles where id = auth.uid();
  return coalesce(v, false);
end;
$$;

-- is_admin() sigue en las funciones de reportes y operaciones de antes: ahora es "owner o admin activo".
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select active and role::text in ('owner', 'admin') from profiles where id = auth.uid()), false)
$$;

-- Un usuario desactivado ya no es personal de la tienda.
create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from profiles where id = auth.uid() and active)
$$;

-- Usuario nuevo de Supabase Auth. Sin owner (base de antes): cajero activo, como antes. Con owner: vendedor
-- desactivado, hasta que el equipo lo active (en la app el usuario lo crea el owner, no se registra solo).
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner boolean := pos_has_owner();
begin
  insert into profiles (id, display_name, role, active)
  values (new.id, coalesce(nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Vendedor'),
          (case when v_owner then 'vendedor' else 'cajero' end)::user_role, not v_owner)
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ───────────────────────── Reglas del equipo ─────────────────────────

-- ¿Puede el actor editar a este usuario? (canManageUser) El owner a todos; con «gestionar el equipo», solo vendedores.
create or replace function pos_can_manage(p_actor uuid, p_target uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a profiles; b profiles;
begin
  select * into a from profiles where id = p_actor;
  if not found or not pos_can(a.role::text, a.permissions, a.active, 'gestionar_equipo') then return false; end if;
  select * into b from profiles where id = p_target;
  if not found then return false; end if;
  return a.role::text = 'owner' or pos_role(b.role::text) = 'vendedor';
end;
$$;

-- userChangeProblem + userNameProblem para quien llama (auth.uid()): el problema en español, o null si se puede guardar.
-- La app puede usarlo para avisar antes de guardar.
-- - Solo el owner, o quien tenga «gestionar el equipo», toca el equipo.
-- - Solo el owner crea o cambia owners y admins (antes o después del cambio).
-- - Nombre de 2 a 40 letras y sin repetir (sin mayúsculas ni espacios de más).
-- - Nadie da permisos que no tiene: cada permiso que se agrega debe tenerlo el actor.
-- - Siempre queda al menos un owner activo.
create or replace function pos_team_change_problem(p_target uuid, p_name text, p_role text, p_permissions jsonb, p_active boolean)
returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  a profiles;
  b profiles;
  v_found boolean;
  v_role text := pos_role(p_role);
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_list text;
begin
  select * into a from profiles where id = auth.uid();
  if not found or not pos_can(a.role::text, a.permissions, a.active, 'gestionar_equipo') then
    return 'No tienes permiso para gestionar el equipo';
  end if;
  select * into b from profiles where id = p_target;
  v_found := found;
  if (v_role <> 'vendedor' or (v_found and pos_role(b.role::text) <> 'vendedor')) and a.role::text <> 'owner' then
    return 'Solo el dueño puede crear o cambiar administradores y dueños';
  end if;
  if char_length(v_name) < 2 then return 'El nombre debe tener al menos 2 letras'; end if;
  if char_length(v_name) > 40 then return 'El nombre es muy largo (máx. 40 caracteres)'; end if;
  if exists (select 1 from profiles p where p.id is distinct from p_target
             and lower(regexp_replace(trim(p.display_name), '\s+', ' ', 'g')) = lower(v_name)) then
    return format('Ya hay un usuario llamado «%s»', v_name);
  end if;
  if p_permissions is null or jsonb_typeof(p_permissions) <> 'array' then return 'Los permisos deben ser una lista'; end if;
  select string_agg(x, ', ') into v_list from jsonb_array_elements_text(p_permissions) x where not (x = any (pos_permission_ids()));
  if v_list is not null then return 'Permiso desconocido: ' || v_list; end if;
  -- Permisos que se agregan (frente a los que de verdad tenía) y que el actor no tiene.
  select string_agg(c.label, ', ' order by c.ord) into v_list
  from permission_catalog() c
  where p_permissions ? c.id
    and not (v_found and pos_can(b.role::text, b.permissions, b.active, c.id))
    and not pos_can(a.role::text, a.permissions, a.active, c.id);
  if v_list is not null then return 'No puedes dar permisos que no tienes: ' || v_list; end if;
  if v_found and b.active and b.role::text = 'owner' and not (coalesce(p_active, true) and v_role = 'owner')
     and not exists (select 1 from profiles p where p.role::text = 'owner' and p.active and p.id <> b.id) then
    return 'Debe quedar al menos un dueño activo';
  end if;
  return null;
end;
$$;

-- Cambios directos a profiles (update desde la app). Las funciones de abajo revisan antes y corren como dueño
-- de la base, así que aquí solo se revisa lo que llega con el rol "authenticated" o "anon".
create or replace function profiles_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_owner boolean := pos_has_owner();
  v_problem text;
begin
  if current_user in ('authenticated', 'anon') then
    if v_owner then
      if new.role is distinct from old.role or new.permissions is distinct from old.permissions
         or new.active is distinct from old.active or new.display_name is distinct from old.display_name then
        v_problem := pos_team_change_problem(old.id, new.display_name, new.role::text, new.permissions, new.active);
        if v_problem is not null then raise exception '%', v_problem; end if;
      end if;
    elsif new.role is distinct from old.role and not is_admin() then
      raise exception 'Solo un administrador cambia roles';
    end if;
  end if;
  -- Siempre queda un owner activo.
  if old.active and old.role::text = 'owner' and not (new.active and new.role::text = 'owner')
     and not exists (select 1 from profiles where role::text = 'owner' and active and id <> old.id) then
    raise exception 'Debe quedar al menos un dueño activo';
  end if;
  -- Base de antes (sin owner): siempre queda un admin.
  if not v_owner and old.role::text = 'admin' and new.role::text <> 'admin'
     and not exists (select 1 from profiles where role::text = 'admin' and id <> old.id) then
    raise exception 'Debe quedar al menos un administrador';
  end if;
  return new;
end;
$$;

-- La bitácora suma la clase 'equipo'.
alter table activity_log drop constraint activity_log_kind_check;
alter table activity_log add constraint activity_log_kind_check
  check (kind in ('producto', 'promocion', 'configuracion', 'seguridad', 'respaldo', 'fiado', 'equipo'));

create or replace function pos_role_word(p_role text) returns text
language sql immutable as $$
  select case pos_role(p_role) when 'owner' then 'dueño' when 'admin' then 'administrador' else 'vendedor' end
$$;

-- Guarda un usuario del equipo (userChangeProblem + buildUser). El usuario ya existe en Supabase Auth (se invita
-- desde el panel o la API de administración); aquí se le pone nombre, rol, permisos y si está activo.
-- Sin p_permissions: los que ya tenía si no cambia de rol, o los del rol nuevo. Sin p_active: como estaba.
-- Deja una anotación en la bitácora (como userChangeText).
create or replace function save_team_member(p_id uuid, p_name text, p_role user_role, p_permissions jsonb default null, p_active boolean default null)
returns profiles
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b profiles;
  r profiles;
  v_role text := pos_role(p_role::text);
  v_perms jsonb;
  v_active boolean;
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_problem text;
  v_parts text[] := '{}';
  v_list text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  select * into b from profiles where id = p_id for update;
  if not found then raise exception 'No existe ese usuario: primero invítalo en Supabase Auth'; end if;
  v_perms := coalesce(p_permissions, case when pos_role(b.role::text) = v_role then b.permissions else pos_default_permissions(v_role) end);
  v_active := coalesce(p_active, b.active);
  v_problem := pos_team_change_problem(p_id, v_name, v_role, v_perms, v_active);
  if v_problem is not null then raise exception '%', v_problem; end if;
  v_perms := case when v_role = 'owner' then to_jsonb(pos_permission_ids()) else pos_clean_permissions(v_perms) end;

  update profiles set display_name = v_name, role = v_role::user_role, permissions = v_perms, active = v_active
  where id = p_id returning * into r;

  if b.display_name <> r.display_name then v_parts := v_parts || format('nombre %s → %s', b.display_name, r.display_name); end if;
  if pos_role(b.role::text) <> pos_role(r.role::text) then
    v_parts := v_parts || format('rol %s → %s', pos_role_word(b.role::text), pos_role_word(r.role::text));
  end if;
  select string_agg(x, ', ') into v_list from jsonb_array_elements_text(r.permissions) x where not (b.permissions ? x);
  if v_list is not null then v_parts := v_parts || ('dio ' || v_list); end if;
  select string_agg(x, ', ') into v_list from jsonb_array_elements_text(b.permissions) x where not (r.permissions ? x);
  if v_list is not null then v_parts := v_parts || ('quitó ' || v_list); end if;
  if b.active <> r.active then v_parts := v_parts || (case when r.active then 'lo reactivó' else 'lo desactivó' end); end if;
  if cardinality(v_parts) > 0 then
    perform pos_log('equipo', format('Cambió el usuario %s: %s', r.display_name, array_to_string(v_parts, '; ')));
  end if;
  return r;
end;
$$;

-- Desactivar: la misma revisión que editar con active = false (deactivateProblem).
create or replace function deactivate_team_member(p_id uuid) returns profiles
language plpgsql security definer set search_path = public, pg_temp as $$
declare b profiles;
begin
  select * into b from profiles where id = p_id;
  if not found then raise exception 'No existe ese usuario'; end if;
  return save_team_member(p_id, b.display_name, b.role, b.permissions, false);
end;
$$;

-- ───────────────────────── PIN de cada usuario ─────────────────────────

-- Para autorizar en la caja de otro (descuento, anulación…). Hash bcrypt; nadie lo lee desde la app.
-- failures / locked_until: 5 PIN errados bloquean 1 minuto (como login.ts).
create table user_pins (
  user_id uuid primary key references profiles (id) on delete cascade,
  pin_hash text not null,
  failures integer not null default 0 check (failures >= 0),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table user_pins enable row level security;
-- Sin políticas a propósito: solo set_user_pin y authorize_action.
revoke all on user_pins from anon, authenticated;

-- Pone o cambia el PIN: el propio, o el de alguien que el actor puede editar (newPinProblem: 4 a 6 dígitos, no 0000).
create or replace function set_user_pin(p_user_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_name text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  select display_name into v_name from profiles where id = p_user_id;
  if not found then raise exception 'No existe ese usuario'; end if;
  if p_user_id <> auth.uid() and not pos_can_manage(auth.uid(), p_user_id) then
    raise exception 'No puedes cambiar el PIN de ese usuario';
  end if;
  if coalesce(p_pin, '') !~ '^\d{4,6}$' then raise exception 'El PIN debe tener de 4 a 6 dígitos'; end if;
  if p_pin = '0000' then raise exception 'Elige un PIN distinto de 0000'; end if;
  insert into user_pins (user_id, pin_hash) values (p_user_id, crypt(p_pin, gen_salt('bf')))
  on conflict (user_id) do update set pin_hash = excluded.pin_hash, failures = 0, locked_until = null, updated_at = now();
  perform pos_log('equipo', case when p_user_id = auth.uid() then format('%s cambió su PIN', v_name)
                                 else format('Cambió el PIN de %s', v_name) end);
end;
$$;

-- Autorizar un paso con el permiso de otro usuario (authorize.ts). Quien está en la caja se autoriza a sí mismo
-- sin PIN; otro usuario, con su PIN y el mismo bloqueo del ingreso. No lanza error en un PIN errado (así queda
-- contado el intento): devuelve ok, quién quedó como responsable (authorizedByText) y el problema.
create or replace function authorize_action(p_authorizer uuid, p_permission text, p_pin text)
returns table (ok boolean, authorized_by text, error text)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  cur profiles;
  u profiles;
  pin user_pins;
  v_label text;
  v_failures integer;
  v_secs integer;
begin
  select * into cur from profiles where id = auth.uid() and active;
  if not found then raise exception 'Usuario sin perfil en la tienda'; end if;
  select lower(c.label) into v_label from permission_catalog() c where c.id = p_permission;
  if v_label is null then raise exception 'Permiso desconocido: %', p_permission; end if;
  if p_authorizer is null then return query select false, null::text, 'Elige quién autoriza'; return; end if;
  select * into u from profiles where id = p_authorizer;
  if not found or not u.active then return query select false, null::text, 'Ese usuario no existe o está desactivado'; return; end if;
  if not pos_can(u.role::text, u.permissions, u.active, p_permission) then
    return query select false, null::text, format('%s no tiene permiso para %s', u.display_name, v_label); return;
  end if;
  if u.id = cur.id then return query select true, u.display_name, null::text; return; end if;

  select * into pin from user_pins where user_id = u.id for update;
  if not found then
    return query select false, null::text, format('%s aún no tiene PIN: debe entrar una vez para crearlo', u.display_name); return;
  end if;
  if pin.locked_until > now() then
    v_secs := ceil(extract(epoch from pin.locked_until - now()))::integer;
    return query select false, null::text,
      format('Demasiados PIN errados. Espera %s segundo%s para volver a intentar.', v_secs, case when v_secs = 1 then '' else 's' end);
    return;
  end if;
  if p_pin is not null and crypt(p_pin, pin.pin_hash) = pin.pin_hash then
    update user_pins set failures = 0, locked_until = null where user_id = u.id;
    return query select true, format('%s (pidió %s)', u.display_name, cur.display_name), null::text;
    return;
  end if;
  -- Un bloqueo que ya pasó no cuenta: se empieza de cero. Al quinto error, 1 minuto de bloqueo.
  v_failures := (case when pin.locked_until is not null then 0 else pin.failures end) + 1;
  if v_failures >= 5 then
    update user_pins set failures = 0, locked_until = now() + interval '1 minute' where user_id = u.id;
    return query select false, null::text, 'Demasiados PIN errados. Espera 60 segundos para volver a intentar.';
  else
    update user_pins set failures = v_failures, locked_until = null where user_id = u.id;
    return query select false, null::text,
      format('PIN de %s incorrecto. Quedan %s intento%s.', u.display_name, 5 - v_failures, case when 5 - v_failures = 1 then '' else 's' end);
  end if;
end;
$$;

-- ───────────────────────── Operaciones de antes, con permisos ─────────────────────────

-- Descuento, devolución y anulación: los hace sin PIN quien tiene el permiso; si no, el PIN de administrador
-- de antes (set_admin_pin). Devuelve true si se usó el PIN.
create or replace function pos_authorize(p_pin text, p_what text) returns boolean
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_hash text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if has_permission(case when p_what ilike '%descuento%' then 'descuentos' else 'anular_devolver' end) then return false; end if;
  select pin_hash into v_hash from admin_secrets;
  if v_hash is null or p_pin is null or crypt(p_pin, v_hash) <> v_hash then
    raise exception '% requiere el PIN de administrador', p_what;
  end if;
  return true;
end;
$$;

-- Ingreso (purchase) con «Registrar compras»; ajuste por conteo (adjustment) con «Ajustar stock».
create or replace function add_stock_movement(p_product_id uuid, p_type movement_type, p_quantity numeric, p_note text default null)
returns stock_movements
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  m stock_movements;
begin
  if p_type not in ('purchase', 'adjustment') then raise exception 'Tipo de movimiento no permitido: %', p_type; end if;
  if not has_permission(case when p_type = 'purchase' then 'registrar_compras' else 'ajustar_stock' end) then
    raise exception 'Solo un administrador o quien tenga el permiso mueve stock a mano';
  end if;
  if p_quantity is null or p_quantity = 0 or p_quantity <> round(p_quantity, 3) then raise exception 'Cantidad inválida'; end if;
  if p_type = 'purchase' and p_quantity < 0 then raise exception 'Un ingreso debe ser positivo'; end if;
  select * into p from products where id = p_product_id for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if p.unit = 'und' and p_quantity <> trunc(p_quantity) then raise exception 'Este producto se cuenta en unidades enteras'; end if;
  if p_type = 'adjustment' and nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Escribe el motivo del ajuste'; end if;
  perform pos_move_stock(p_product_id, p_type, p_quantity, null, nullif(trim(coalesce(p_note, '')), ''));
  select * into m from stock_movements where product_id = p_product_id order by created_at desc, id desc limit 1;
  return m;
end;
$$;

-- Productos desde la app: el precio pide «Cambiar precios»; lo demás, «Ver y editar productos».
create or replace function products_permission_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if not has_permission('productos') then raise exception 'No tienes permiso para crear productos'; end if;
    return new;
  end if;
  if new.price_cents is distinct from old.price_cents and not has_permission('cambiar_precios') then
    raise exception 'No tienes permiso para cambiar precios';
  end if;
  if (to_jsonb(new) - '{price_cents,stock,updated_at,updated_by}'::text[]) is distinct from
     (to_jsonb(old) - '{price_cents,stock,updated_at,updated_by}'::text[]) and not has_permission('productos') then
    raise exception 'No tienes permiso para editar productos';
  end if;
  return new;
end;
$$;
create trigger products_permission_guard before insert or update on products for each row execute function products_permission_guard();

-- ───────────────────────── RLS: permisos donde decía admin ─────────────────────────

drop policy "perfil propio o admin" on profiles;
drop policy "admin edita perfiles" on profiles;
create policy "perfil propio o equipo" on profiles for select to authenticated using (id = auth.uid() or has_permission('gestionar_equipo'));
create policy "equipo edita perfiles" on profiles for update to authenticated
  using (has_permission('gestionar_equipo')) with check (has_permission('gestionar_equipo'));

drop policy "admin crea productos" on products;
drop policy "admin edita productos" on products;
create policy "crea productos" on products for insert to authenticated with check (has_permission('productos'));
create policy "edita productos o precios" on products for update to authenticated
  using (has_permission('productos') or has_permission('cambiar_precios'))
  with check (has_permission('productos') or has_permission('cambiar_precios'));

drop policy "admin edita configuración" on settings;
create policy "edita configuración" on settings for update to authenticated
  using (has_permission('configuracion')) with check (has_permission('configuracion'));

drop policy "admin lee cambios de precio" on price_changes;
create policy "lee cambios de precio" on price_changes for select to authenticated
  using (has_permission('productos') or has_permission('cambiar_precios') or has_permission('ver_reportes'));

drop policy "admin sube logo" on storage.objects;
drop policy "admin cambia logo" on storage.objects;
drop policy "admin borra logo" on storage.objects;
create policy "configuración sube logo" on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and has_permission('configuracion'));
create policy "configuración cambia logo" on storage.objects for update to authenticated
  using (bucket_id = 'branding' and has_permission('configuracion')) with check (bucket_id = 'branding' and has_permission('configuracion'));
create policy "configuración borra logo" on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and has_permission('configuracion'));

-- Clientes y fiado (Cuentas): con el movimiento del día o finanzas.
drop policy "admin corrige clientes" on customers;
create policy "corrige clientes" on customers for update to authenticated
  using (has_permission('ver_movimiento_dia') or has_permission('ver_finanzas'))
  with check (has_permission('ver_movimiento_dia') or has_permission('ver_finanzas'));

-- Promociones y precios por mayor: son precios.
drop policy "admin crea promociones" on promotions;
drop policy "admin edita promociones" on promotions;
create policy "crea promociones" on promotions for insert to authenticated with check (has_permission('cambiar_precios'));
create policy "edita promociones" on promotions for update to authenticated
  using (has_permission('cambiar_precios')) with check (has_permission('cambiar_precios'));

drop policy "admin agrega precios por mayor" on wholesale_tiers;
drop policy "admin cambia precios por mayor" on wholesale_tiers;
drop policy "admin quita precios por mayor" on wholesale_tiers;
create policy "agrega precios por mayor" on wholesale_tiers for insert to authenticated with check (has_permission('cambiar_precios'));
create policy "cambia precios por mayor" on wholesale_tiers for update to authenticated
  using (has_permission('cambiar_precios')) with check (has_permission('cambiar_precios'));
create policy "quita precios por mayor" on wholesale_tiers for delete to authenticated using (has_permission('cambiar_precios'));

drop policy "admin agrega códigos" on product_codes;
drop policy "admin quita códigos" on product_codes;
create policy "agrega códigos" on product_codes for insert to authenticated with check (has_permission('productos'));
create policy "quita códigos" on product_codes for delete to authenticated using (has_permission('productos'));

-- La bitácora es la pantalla Equipo › Actividad.
drop policy "admin lee anotaciones" on activity_log;
create policy "lee anotaciones" on activity_log for select to authenticated using (has_permission('ver_reportes'));

-- Proveedores: con las compras.
drop policy "admin agrega proveedores" on suppliers;
drop policy "admin cambia proveedores" on suppliers;
drop policy "admin quita proveedores" on suppliers;
create policy "agrega proveedores" on suppliers for insert to authenticated with check (has_permission('registrar_compras'));
create policy "cambia proveedores" on suppliers for update to authenticated
  using (has_permission('registrar_compras')) with check (has_permission('registrar_compras'));
create policy "quita proveedores" on suppliers for delete to authenticated using (has_permission('registrar_compras'));

-- ───────────────────────── Permisos de ejecución ─────────────────────────

-- Los triggers de profiles y products corren con el rol de quien llama: las funciones que usan (puras o que solo
-- miran a quien llama) quedan abiertas al personal. pos_can_manage y pos_role_word son internas.
revoke execute on function permission_catalog(), pos_permission_ids(), pos_role(text), pos_default_permissions(text),
  pos_can(text, jsonb, boolean, text), pos_clean_permissions(jsonb), pos_has_owner(), pos_can_manage(uuid, uuid),
  pos_team_change_problem(uuid, text, text, jsonb, boolean), pos_role_word(text), profiles_defaults(),
  products_permission_guard(), has_permission(text), save_team_member(uuid, text, user_role, jsonb, boolean),
  deactivate_team_member(uuid), set_user_pin(uuid, text), authorize_action(uuid, text, text) from public, anon;
grant execute on function permission_catalog(), pos_permission_ids(), pos_role(text), pos_default_permissions(text),
  pos_can(text, jsonb, boolean, text), pos_clean_permissions(jsonb), pos_has_owner(),
  pos_team_change_problem(uuid, text, text, jsonb, boolean), has_permission(text),
  save_team_member(uuid, text, user_role, jsonb, boolean), deactivate_team_member(uuid), set_user_pin(uuid, text),
  authorize_action(uuid, text, text) to authenticated;
