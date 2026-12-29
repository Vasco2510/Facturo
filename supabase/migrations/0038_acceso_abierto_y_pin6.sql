-- 0038 (bloques 245–246, pedido de V45C0 el 2026-12-25).
--
-- 1. Acceso abierto (TEMPORAL): mientras `settings.open_access` esté prendido, quien cree una cuenta con la app entra
--    activo como vendedor con permiso de vender, consultar precios, ver el historial, registrar productos y cambiar
--    precios. Nada de anular, descuentos, stock, compras, finanzas, configuración ni equipo. Cada persona entra con su
--    cuenta, así la bitácora y la trazabilidad dicen quién hizo qué. El dueño lo apaga en Equipo › Configuración
--    (`set_open_access`). Solo se activa sola una cuenta NUEVA: los perfiles que ya existían al aplicar esta migración
--    (por ejemplo alguien desactivado a propósito) quedan anotados como revisados y nunca se activan solos; y quien
--    entró por acceso abierto y luego fue desactivado tampoco vuelve solo.
-- 2. PIN de 6 dígitos: `set_user_pin` solo acepta 6 números y no seis iguales. Los PIN de antes (4 o 5) siguen
--    sirviendo para entrar; la app pide cambiarlos al entrar (domain/pin.ts `needsPinUpgrade`).
-- Solo agrega (y redefine funciones).

-- ───────────────────────── 1. Acceso abierto ─────────────────────────

alter table settings add column if not exists open_access boolean not null default true;

create table if not exists open_access_reviewed (
  user_id uuid primary key references profiles(id) on delete cascade,
  at timestamptz not null default now(),
  auto_joined boolean not null default false
);
alter table open_access_reviewed enable row level security; -- sin políticas: solo las funciones de abajo la usan

-- Los perfiles de hoy ya están revisados por el dueño (activos o no): el acceso abierto no los toca.
insert into open_access_reviewed (user_id) select id from profiles on conflict (user_id) do nothing;

-- Permisos con que entra una cuenta por acceso abierto (los mismos ids que src/domain/permissions.ts).
create or replace function pos_open_access_permissions() returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select '["vender", "consultar_precios", "ver_historial", "productos", "cambiar_precios"]'::jsonb
$$;

create or replace function pos_open_access_on() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select open_access from settings where id), false)
$$;

-- El dueño prende o apaga el acceso abierto. Devuelve cómo quedó.
create or replace function set_open_access(p_on boolean) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not pos_is_owner() then raise exception 'Solo el dueño cambia el acceso abierto'; end if;
  if p_on is null then raise exception 'Falta decir si se prende o se apaga'; end if;
  insert into settings (id) values (true) on conflict (id) do nothing;
  update settings set open_access = p_on where id;
  perform pos_log('equipo', case when p_on then 'Prendió el acceso abierto: las cuentas nuevas entran como vendedor'
                                 else 'Apagó el acceso abierto: las cuentas nuevas esperan que el equipo las active' end);
  return p_on;
end;
$$;

-- Como en 0026 (perfil si falta, invitación, primer dueño) más el acceso abierto.
create or replace function claim_business_owner() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_others integer;
  v_became boolean := false;
  v_invited boolean := false;
  v_open boolean := false;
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
  -- Acceso abierto: solo una cuenta nueva, sin invitación, en un negocio con dueño, y una sola vez.
  if not r.active and not v_invited and pos_has_owner() and pos_open_access_on()
     and not exists (select 1 from open_access_reviewed where user_id = v_uid) then
    update profiles set active = true, role = 'vendedor', permissions = pos_open_access_permissions()
    where id = v_uid returning * into r;
    insert into open_access_reviewed (user_id, auto_joined) values (v_uid, true);
    v_open := true;
    perform pos_log('equipo', format('%s entró con el acceso abierto (%s): vendedor con venta, productos y precios',
                                     r.display_name, coalesce(v_email, 'sin correo')));
  end if;
  select count(*) into v_others from profiles where id <> v_uid;
  if pos_claim_owner_allowed(pos_has_owner(), v_others, r.role::text) then
    update profiles set role = 'owner', active = true where id = v_uid returning * into r;
    v_became := true;
    perform pos_log('equipo', format('%s quedó como dueño del negocio (primer usuario)', r.display_name));
  end if;
  -- Quien ya pasó por aquí queda revisado (así, si después lo desactivan, el acceso abierto no lo reactiva).
  insert into open_access_reviewed (user_id) values (v_uid) on conflict (user_id) do nothing;
  return jsonb_build_object('id', r.id, 'display_name', r.display_name, 'role', pos_role(r.role::text),
                            'active', r.active, 'became_owner', v_became, 'invited', v_invited, 'open_access', v_open);
end;
$$;

-- ───────────────────────── 2. PIN de 6 dígitos ─────────────────────────

create or replace function pos_pin_problem(p_pin text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case
    when coalesce(p_pin, '') !~ '^\d{6}$' then 'El PIN debe tener 6 dígitos (solo números)'
    when p_pin ~ '^(\d)\1{5}$' then 'Elige un PIN que no sea el mismo número seis veces'
  end
$$;

create or replace function set_user_pin(p_user_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_name text; v_problem text := pos_pin_problem(p_pin);
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  select display_name into v_name from profiles where id = p_user_id;
  if not found then raise exception 'No existe ese usuario'; end if;
  if p_user_id <> auth.uid() and not pos_can_manage(auth.uid(), p_user_id) then
    raise exception 'No puedes cambiar el PIN de ese usuario';
  end if;
  if v_problem is not null then raise exception '%', v_problem; end if;
  insert into user_pins (user_id, pin_hash) values (p_user_id, crypt(p_pin, gen_salt('bf')))
  on conflict (user_id) do update set pin_hash = excluded.pin_hash, failures = 0, locked_until = null, updated_at = now();
  perform pos_log('equipo', case when p_user_id = auth.uid() then format('%s cambió su PIN', v_name)
                                 else format('Cambió el PIN de %s', v_name) end);
end;
$$;

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke all on table open_access_reviewed from anon, authenticated;
revoke execute on function pos_open_access_permissions(), pos_open_access_on(), set_open_access(boolean),
  claim_business_owner(), pos_pin_problem(text), set_user_pin(uuid, text) from public, anon;
grant execute on function set_open_access(boolean), claim_business_owner(), set_user_pin(uuid, text) to authenticated;
