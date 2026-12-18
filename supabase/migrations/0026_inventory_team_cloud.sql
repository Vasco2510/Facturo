-- 0026: bloque 176 (SupabaseRepository III: inventario, compras y equipo). Lo que la app necesita para que `repo` pase a
-- la nube. Casi todo el inventario y las compras ya existían (register_receipt, add_stock_movement, register_waste,
-- return_to_supplier, apply_category_count, bulk_change_prices, comprobantes de 0021); esto agrega lo que faltaba:
--
-- 1. apply_import(productos, movimientos, resumen): «importar que crea y actualiza» todo o nada (save_products +
--    add_stock_movement en una transacción), con los permisos de quien llama. pos_import_log anota el resumen.
-- 2. Autorizar un paso sensible con el PIN de OTRO usuario (useAuthorizer en la app):
--    - authorize_action (de 0018) ahora, cuando el PIN de otro es correcto, deja un PERMISO DE UN SOLO USO
--      (action_grants) para quien lo pidió y ese permiso, válido 10 minutos, y lo anota en la bitácora «seguridad».
--    - pos_authorize (descuento, anular, devolver) lo consume si quien llama no tiene el permiso. El PIN nunca viaja a
--      la operación ni se guarda en claro: se compara con el hash bcrypt de user_pins dentro de la base, con el
--      mismo bloqueo de 5 intentos / 1 minuto que el ingreso.
--    - quick_register_product: registrar un código nuevo desde la caja con «Ver y editar productos» propio o con
--      ese permiso de un solo uso.
-- 3. check_my_pin(pin): el PIN del ingreso en la nube se revisa en la base (bcrypt, 5 intentos y 1 minuto).
-- 4. team_members(): el equipo para la app (nombre, rol, permisos, activo, si tiene PIN; el correo solo para quien
--    gestiona el equipo) y las invitaciones pendientes. Nunca devuelve el hash del PIN.
-- 5. Invitaciones (team_invites, save_team_invite, cancel_team_invite): el dueño «crea» un usuario de la nube con su
--    correo, nombre, rol y permisos SIN la clave secreta de Supabase. La persona crea su cuenta con ese correo
--    («Crear mi cuenta» en la app o la invitación del panel de Supabase); claim_business_owner (redefinida aquí) le
--    pone los datos de la invitación, pero el perfil queda DESACTIVADO hasta que el equipo lo active en Equipo: así,
--    aunque alguien se registre con un correo ajeno, no entra hasta que el dueño lo revise.
-- 6. purge_test_purchase_doc(id): limpieza de la prueba contra el proyecto real (comprobante «zz-prueba-»).

-- ───────────────────────── 1. Importar que crea y actualiza ─────────────────────────

create or replace function pos_import_log(p_detail text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_permission('importar_lote') then raise exception 'No tienes permiso para importar en lote'; end if;
  perform pos_log('producto', left(btrim(coalesce(p_detail, '')), 300));
end;
$$;

-- p_products: filas de save_products (altas sin id con su stock inicial; ediciones completas con id).
-- p_moves: [{product_id, type: 'adjustment' | 'purchase', quantity, note, line, barcode}] sobre productos que ya existen.
-- Corre con los permisos de quien llama: los triggers y add_stock_movement revisan precios, edición y stock.
create or replace function apply_import(p_products jsonb, p_moves jsonb, p_summary text) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_products jsonb := coalesce(p_products, '[]'::jsonb);
  v_moves jsonb := coalesce(p_moves, '[]'::jsonb);
  v_ids jsonb := '[]'::jsonb;
  m jsonb;
begin
  if not is_staff() then raise exception 'Usuario sin perfil activo en la tienda'; end if;
  if not has_permission('importar_lote') then raise exception 'No tienes permiso para importar en lote'; end if;
  if jsonb_typeof(v_products) <> 'array' or jsonb_typeof(v_moves) <> 'array' then raise exception 'Importación inválida'; end if;
  if jsonb_array_length(v_products) + jsonb_array_length(v_moves) = 0 then raise exception 'No hay nada que importar'; end if;
  if jsonb_array_length(v_moves) > 2000 then raise exception 'Como máximo 2000 movimientos por vez'; end if;
  if jsonb_array_length(v_products) > 0 then v_ids := save_products(v_products); end if;
  for m in select value from jsonb_array_elements(v_moves) loop
    begin
      if coalesce(m->>'type', '') not in ('adjustment', 'purchase') then raise exception 'Movimiento inválido'; end if;
      perform add_stock_movement((m->>'product_id')::uuid, (m->>'type')::movement_type, (m->>'quantity')::numeric, m->>'note');
    exception when others then
      raise exception 'Fila % (%): %', coalesce(m->>'line', '?'), coalesce(m->>'barcode', ''), sqlerrm;
    end;
  end loop;
  if nullif(btrim(coalesce(p_summary, '')), '') is not null then perform pos_import_log(p_summary); end if;
  return v_ids;
end;
$$;

-- ───────────────────────── 2. Autorizar con el PIN de otro ─────────────────────────

-- Permiso de un solo uso: lo deja authorize_action cuando OTRO usuario con el permiso escribió bien su PIN. Solo lo
-- puede usar quien lo pidió, para ese permiso, una vez y dentro de 10 minutos. Sin políticas: solo las funciones.
create table action_grants (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null references profiles (id) on delete cascade,
  authorized_by uuid not null references profiles (id) on delete cascade,
  permission text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_for text check (used_for is null or char_length(used_for) <= 120),
  check (expires_at > created_at)
);
create index on action_grants (requested_by, permission) where used_at is null;
alter table action_grants enable row level security;
revoke all on action_grants from anon, authenticated;

-- 10 minutos: un descuento se autoriza al ponerlo en el carrito y se gasta al cobrar, que puede tardar un poco.
create or replace function pos_grant_minutes() returns integer language sql immutable as $$ select 10 $$;

-- Igual que en 0018 (mismos textos y bloqueo), más el permiso de un solo uso cuando autoriza otro usuario.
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
    -- Un permiso nuevo reemplaza al que quedara sin usar para lo mismo.
    delete from action_grants where requested_by = cur.id and permission = p_permission and used_at is null;
    insert into action_grants (requested_by, authorized_by, permission, expires_at)
    values (cur.id, u.id, p_permission, now() + make_interval(mins => pos_grant_minutes()));
    perform pos_log('seguridad', format('%s autorizó con su PIN «%s» para %s', u.display_name, v_label, cur.display_name));
    return query select true, format('%s (pidió %s)', u.display_name, cur.display_name), null::text;
    return;
  end if;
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

-- Usa (y gasta) el permiso de un solo uso de quien llama, si hay uno vigente y quien autorizó todavía puede.
create or replace function pos_use_grant(p_permission text, p_what text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  select g.id into v_id
  from action_grants g join profiles a on a.id = g.authorized_by
  where g.requested_by = auth.uid() and g.permission = p_permission and g.used_at is null and g.expires_at > now()
    and pos_can(a.role::text, a.permissions, a.active, p_permission)
  order by g.created_at desc limit 1
  for update of g skip locked;
  if v_id is null then return false; end if;
  update action_grants set used_at = now(), used_for = left(coalesce(p_what, ''), 120) where id = v_id;
  return true;
end;
$$;

-- Descuento, devolución y anulación: sin PIN quien tiene el permiso; si no, el permiso de un solo uso que dejó otro
-- usuario con su PIN (authorize_action); si no, el PIN de administrador de antes (admin_secrets). Devuelve true si
-- se autorizó con un PIN. Ya no es «stable»: gastar el permiso escribe.
create or replace function pos_authorize(p_pin text, p_what text) returns boolean
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
declare
  v_hash text;
  v_perm text := case when p_what ilike '%descuento%' then 'descuentos' else 'anular_devolver' end;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if has_permission(v_perm) then return false; end if;
  if pos_use_grant(v_perm, p_what) then return true; end if;
  select pin_hash into v_hash from admin_secrets;
  if v_hash is null or p_pin is null or crypt(p_pin, v_hash) <> v_hash then
    raise exception '% requiere el PIN de administrador', p_what;
  end if;
  return true;
end;
$$;

-- Registrar desde la caja un código que no existe (QuickRegister): nombre, precio, stock inicial y categoría. Con
-- «Ver y editar productos» propio o con el permiso de un solo uso de quien lo tenga. El stock inicial entra como
-- ingreso «Stock inicial». Devuelve el id.
create or replace function quick_register_product(p_product jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_barcode text := btrim(coalesce(p_product->>'barcode', ''));
  v_name text := btrim(regexp_replace(coalesce(p_product->>'name', ''), '\s+', ' ', 'g'));
  v_category text := nullif(btrim(coalesce(p_product->>'category', '')), '');
  v_price integer;
  v_stock numeric;
  v_id uuid;
  v_owner text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if jsonb_typeof(p_product) is distinct from 'object' then raise exception 'Producto inválido'; end if;
  if v_barcode = '' or v_name = '' then raise exception 'El código y el nombre son obligatorios'; end if;
  if char_length(v_name) > 80 then raise exception 'El nombre es muy largo (máx. 80 caracteres)'; end if;
  begin
    v_price := (p_product->>'price_cents')::integer;
    v_stock := coalesce((p_product->>'stock')::numeric, 0);
  exception when others then
    raise exception 'Precio o stock inválido';
  end;
  if v_price is null or v_price <= 0 then raise exception 'Precio inválido'; end if;
  if v_stock < 0 or v_stock <> trunc(v_stock) then raise exception 'Stock inicial inválido'; end if;
  select name into v_owner from products where barcode = v_barcode;
  if found then raise exception 'El código % ya es de "%"', v_barcode, v_owner; end if;
  select p.name into v_owner from product_codes c join products p on p.id = c.product_id where c.code = v_barcode;
  if found then raise exception 'El código % ya es de "%"', v_barcode, v_owner; end if;
  -- Al final: sin errores de datos, el permiso de un solo uso no se gasta en vano.
  if not has_permission('productos') and not pos_use_grant('productos', 'Registrar un producto en la caja') then
    raise exception 'Registrar un producto pide la autorización de alguien con «Ver y editar productos»';
  end if;
  insert into products (barcode, name, price_cents, unit, active, category)
  values (v_barcode, v_name, v_price, 'und', true, v_category)
  returning id into v_id;
  if v_stock > 0 then perform pos_move_stock(v_id, 'purchase', v_stock, null, 'Stock inicial'); end if;
  return v_id;
end;
$$;

-- ───────────────────────── 3. PIN del ingreso ─────────────────────────

-- El PIN propio (quien tiene la sesión), con el bloqueo de login.ts: 5 errados → 1 minuto. resultado: 'ok',
-- 'sin_pin', 'errado' (quedan intentos) o 'bloqueado' (segundos que faltan). Mientras está bloqueado ni se mira el PIN.
create or replace function check_my_pin(p_pin text)
returns table (result text, attempts_left integer, wait_seconds integer)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  pin user_pins;
  v_failures integer;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  select * into pin from user_pins where user_id = auth.uid() for update;
  if not found then return query select 'sin_pin'::text, 0, 0; return; end if;
  if pin.locked_until > now() then
    return query select 'bloqueado'::text, 0, ceil(extract(epoch from pin.locked_until - now()))::integer; return;
  end if;
  if coalesce(p_pin, '') ~ '^\d{4,6}$' and crypt(p_pin, pin.pin_hash) = pin.pin_hash then
    update user_pins set failures = 0, locked_until = null where user_id = pin.user_id;
    return query select 'ok'::text, 5, 0; return;
  end if;
  v_failures := (case when pin.locked_until is not null then 0 else pin.failures end) + 1;
  if v_failures >= 5 then
    update user_pins set failures = 0, locked_until = now() + interval '1 minute' where user_id = pin.user_id;
    return query select 'bloqueado'::text, 0, 60;
  else
    update user_pins set failures = v_failures, locked_until = null where user_id = pin.user_id;
    return query select 'errado'::text, 5 - v_failures, 0;
  end if;
end;
$$;

-- ───────────────────────── 5. Invitaciones ─────────────────────────

create table team_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and char_length(email) <= 254 and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  display_name text not null check (char_length(display_name) between 2 and 40),
  role text not null check (role in ('admin', 'vendedor')),
  permissions jsonb not null check (jsonb_typeof(permissions) = 'array'),
  created_at timestamptz not null default now(),
  created_by uuid references profiles (id) on delete set null,
  accepted_at timestamptz,
  accepted_by uuid references profiles (id) on delete set null
);
create unique index team_invites_pending_email on team_invites (email) where accepted_at is null;
alter table team_invites enable row level security;
revoke all on team_invites from anon, authenticated;

-- ───────────────────────── 4. El equipo para la app ─────────────────────────

-- Todo el personal ve a los activos (para elegir quién autoriza); quien gestiona el equipo ve también a los
-- desactivados, los correos y las invitaciones pendientes (id «invitacion:<uuid>»). has_pin dice si tiene PIN; el
-- hash nunca sale de la base.
create or replace function team_members()
returns table (id text, display_name text, role text, permissions jsonb, active boolean, has_pin boolean,
               created_at timestamptz, email text, invited boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select x.id, x.display_name, x.role, x.permissions, x.active, x.has_pin, x.created_at, x.email, x.invited
  from (
    select p.id::text as id, p.display_name, pos_role(p.role::text) as role, p.permissions, p.active,
           exists (select 1 from user_pins u where u.user_id = p.id) as has_pin, p.created_at,
           case when p.id = auth.uid() or has_permission('gestionar_equipo') then au.email end as email, false as invited
    from profiles p left join auth.users au on au.id = p.id
    where is_staff() and (p.active or p.id = auth.uid() or has_permission('gestionar_equipo'))
    union all
    select 'invitacion:' || i.id::text, i.display_name, i.role, i.permissions, false, false, i.created_at, i.email, true
    from team_invites i
    where i.accepted_at is null and is_staff() and has_permission('gestionar_equipo')
  ) x
  order by x.created_at, x.id
$$;

-- Crea (p_id nulo) o cambia una invitación pendiente. Mismas reglas que al crear un usuario (pos_team_change_problem:
-- nombre, quién da qué rol y permisos), más el correo: válido, sin cuenta y sin otra invitación pendiente.
-- Un dueño no se invita: se invita como administrador y luego se le cambia el rol.
create or replace function save_team_invite(p_id uuid, p_email text, p_name text, p_role text, p_permissions jsonb default null)
returns team_invites
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  i team_invites;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_role text := pos_role(coalesce(p_role, ''));
  v_perms jsonb;
  v_problem text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if v_role = 'owner' then raise exception 'Un dueño nuevo se invita como administrador; después le cambias el rol'; end if;
  if v_role not in ('admin', 'vendedor') then raise exception 'Rol desconocido'; end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then raise exception 'Ese correo no parece válido'; end if;
  if p_id is not null then
    select * into i from team_invites where id = p_id for update;
    if not found or i.accepted_at is not null then raise exception 'Esa invitación ya no está pendiente'; end if;
    if i.role = 'admin' and not exists (select 1 from profiles where id = auth.uid() and role::text = 'owner' and active) then
      raise exception 'Solo el dueño puede crear o cambiar administradores y dueños';
    end if;
  end if;
  v_perms := coalesce(p_permissions, pos_default_permissions(v_role));
  -- Un id que no existe: para las reglas es un usuario nuevo.
  v_problem := pos_team_change_problem(gen_random_uuid(), v_name, v_role, v_perms, true);
  if v_problem is not null then raise exception '%', v_problem; end if;
  if exists (select 1 from team_invites x where x.accepted_at is null and x.id is distinct from p_id
             and lower(x.display_name) = lower(v_name)) then
    raise exception 'Ya hay un usuario llamado «%»', v_name;
  end if;
  if exists (select 1 from auth.users u join profiles p on p.id = u.id where lower(u.email) = v_email) then
    raise exception 'Ese correo ya tiene cuenta: búscalo en la lista del equipo';
  end if;
  if exists (select 1 from team_invites x where x.accepted_at is null and x.email = v_email and x.id is distinct from p_id) then
    raise exception 'Ese correo ya tiene una invitación pendiente';
  end if;
  v_perms := pos_clean_permissions(v_perms);
  if p_id is null then
    insert into team_invites (email, display_name, role, permissions, created_by)
    values (v_email, v_name, v_role, v_perms, auth.uid()) returning * into i;
    perform pos_log('equipo', format('Invitó a %s (%s) con el correo %s', v_name, pos_role_word(v_role), v_email));
  else
    update team_invites set email = v_email, display_name = v_name, role = v_role, permissions = v_perms
    where id = p_id returning * into i;
    perform pos_log('equipo', format('Cambió la invitación de %s (%s, %s)', v_name, pos_role_word(v_role), v_email));
  end if;
  return i;
end;
$$;

create or replace function cancel_team_invite(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare i team_invites;
begin
  if not has_permission('gestionar_equipo') then raise exception 'No tienes permiso para gestionar el equipo'; end if;
  select * into i from team_invites where id = p_id for update;
  if not found or i.accepted_at is not null then raise exception 'Esa invitación ya no está pendiente'; end if;
  if i.role = 'admin' and not exists (select 1 from profiles where id = auth.uid() and role::text = 'owner' and active) then
    raise exception 'Solo el dueño puede crear o cambiar administradores y dueños';
  end if;
  delete from team_invites where id = p_id;
  perform pos_log('equipo', format('Quitó la invitación de %s (%s)', i.display_name, i.email));
end;
$$;

-- Como en 0022 (el perfil si falta y el primer dueño de un negocio vacío), más: si quien entra tiene una invitación
-- pendiente con su correo, su perfil toma el nombre (si no lo usa otro), el rol y los permisos de la invitación, pero
-- sigue DESACTIVADO hasta que el equipo lo active en Equipo.
create or replace function claim_business_owner() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_others integer;
  v_became boolean := false;
  v_invited boolean := false;
  r profiles;
  i team_invites;
begin
  if v_uid is null then raise exception 'Sin sesión: entra con tu correo y contraseña'; end if;
  lock table profiles in share row exclusive mode;
  select email into v_email from auth.users where id = v_uid;
  select * into r from profiles where id = v_uid;
  if not found then
    if v_email is null and not exists (select 1 from auth.users where id = v_uid) then
      raise exception 'Usuario de la nube no encontrado';
    end if;
    insert into profiles (id, display_name, role, active)
    values (v_uid, coalesce(nullif(split_part(coalesce(v_email, ''), '@', 1), ''), 'Vendedor'),
            (case when pos_has_owner() then 'vendedor' else 'cajero' end)::user_role, not pos_has_owner())
    returning * into r;
  end if;
  if not r.active and v_email is not null then
    select * into i from team_invites where accepted_at is null and email = lower(btrim(v_email)) for update;
    if found then
      update profiles set
        display_name = case when exists (select 1 from profiles p where p.id <> v_uid and lower(p.display_name) = lower(i.display_name))
                            then display_name else i.display_name end,
        role = i.role::user_role, permissions = i.permissions
      where id = v_uid returning * into r;
      update team_invites set accepted_at = now(), accepted_by = v_uid where id = i.id;
      v_invited := true;
      perform pos_log('equipo', format('%s creó su cuenta con la invitación (%s): falta que el equipo lo active', r.display_name, i.email));
    end if;
  end if;
  select count(*) into v_others from profiles where id <> v_uid;
  if pos_claim_owner_allowed(pos_has_owner(), v_others, r.role::text) then
    update profiles set role = 'owner', active = true where id = v_uid returning * into r;
    v_became := true;
    perform pos_log('equipo', format('%s quedó como dueño del negocio (primer usuario)', r.display_name));
  end if;
  return jsonb_build_object('id', r.id, 'display_name', r.display_name, 'role', pos_role(r.role::text),
                            'active', r.active, 'became_owner', v_became, 'invited', v_invited);
end;
$$;

-- ───────────────────────── 6. Limpieza de la prueba contra el proyecto real ─────────────────────────

-- Borra un comprobante de prueba (proveedor «zz-prueba-…», solo con productos «zz-prueba-») con sus pagos, la salida
-- de caja de un pago en efectivo, sus ingresos y sus notas de la bitácora. Después purge_test_product puede borrar
-- los productos (y los ajustes de la anulación). Nunca toca un comprobante de verdad.
create or replace function purge_test_purchase_doc(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare d purchase_docs;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.supplier_name not like 'zz-prueba-%' then raise exception 'Solo se borran comprobantes de prueba (proveedor zz-prueba-)'; end if;
  if exists (select 1 from purchase_doc_lines l join products p on p.id = l.product_id
             where l.doc_id = p_id and (p.barcode not like 'zz-prueba-%' or p.name not like 'zz-prueba-%')) then
    raise exception 'El comprobante de prueba tiene productos de verdad: no se borra';
  end if;
  -- cash_moves.supplier_payment_id se revisa al terminar la transacción (deferrable): primero los pagos.
  create temp table if not exists pg_temp.purge_moves (id uuid) on commit drop;
  delete from pg_temp.purge_moves;
  insert into pg_temp.purge_moves select cash_move_id from supplier_payments where doc_id = p_id and cash_move_id is not null;
  delete from supplier_payments where doc_id = p_id;
  delete from cash_moves where id in (select id from pg_temp.purge_moves);
  delete from stock_movements where purchase_doc_id = p_id;
  delete from purchase_docs where id = p_id;
  delete from activity_log where kind = 'producto' and detail like '%' || d.supplier_name || '%';
end;
$$;

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke execute on function pos_import_log(text), apply_import(jsonb, jsonb, text), pos_grant_minutes(),
  pos_use_grant(text, text), quick_register_product(jsonb), check_my_pin(text), team_members(),
  save_team_invite(uuid, text, text, text, jsonb), cancel_team_invite(uuid), purge_test_purchase_doc(uuid) from public, anon;
-- pos_use_grant solo lo usan las funciones de la base (gasta permisos): nadie lo llama desde la app.
revoke execute on function pos_use_grant(text, text) from authenticated;
grant execute on function pos_import_log(text), apply_import(jsonb, jsonb, text), pos_grant_minutes(),
  quick_register_product(jsonb), check_my_pin(text), team_members(), save_team_invite(uuid, text, text, text, jsonb),
  cancel_team_invite(uuid), purge_test_purchase_doc(uuid) to authenticated;
