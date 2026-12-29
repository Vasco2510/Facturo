-- Bloque 173 (Etapa S): el primer usuario que entra a un negocio vacío queda como dueño.
--
-- La app, al entrar con correo y contraseña (Supabase Auth), llama a claim_business_owner():
-- - Si quien llama todavía no tiene perfil (por ejemplo, su usuario de Auth se creó en el panel antes de aplicar las
--   migraciones y el trigger handle_new_user no corrió), se le crea como lo haría ese trigger.
-- - Si el negocio no tiene ningún dueño y quien llama es el único perfil (negocio vacío), queda como owner activo
--   (con todos los permisos, por profiles_defaults) y se anota en la bitácora «equipo».
-- - En cualquier otro caso no cambia nada: devuelve el perfil tal cual (un vendedor nuevo sigue desactivado hasta que
--   el equipo lo active). Una base de antes con admins y sin dueño no se toca: el dueño se nombra a mano.
-- Devuelve jsonb {id, display_name, role, active, became_owner}.

-- ¿Puede quedar como dueño? Sin dueño, nadie más en el negocio y sin ser el último admin de una base de antes.
create or replace function pos_claim_owner_allowed(p_has_owner boolean, p_others integer, p_role text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select not coalesce(p_has_owner, true) and coalesce(p_others, 1) = 0 and coalesce(p_role, '') not in ('owner', 'admin')
$$;

create or replace function claim_business_owner() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_others integer;
  v_became boolean := false;
  r profiles;
begin
  if v_uid is null then raise exception 'Sin sesión: entra con tu correo y contraseña'; end if;
  -- Dos personas que entran a la vez a un negocio vacío: una sola queda como dueño.
  lock table profiles in share row exclusive mode;
  select * into r from profiles where id = v_uid;
  if not found then
    select email into v_email from auth.users where id = v_uid;
    if not found then raise exception 'Usuario de la nube no encontrado'; end if;
    insert into profiles (id, display_name, role, active)
    values (v_uid, coalesce(nullif(split_part(coalesce(v_email, ''), '@', 1), ''), 'Vendedor'),
            (case when pos_has_owner() then 'vendedor' else 'cajero' end)::user_role, not pos_has_owner())
    returning * into r;
  end if;
  select count(*) into v_others from profiles where id <> v_uid;
  if pos_claim_owner_allowed(pos_has_owner(), v_others, r.role::text) then
    update profiles set role = 'owner', active = true where id = v_uid returning * into r;
    v_became := true;
    perform pos_log('equipo', format('%s quedó como dueño del negocio (primer usuario)', r.display_name));
  end if;
  return jsonb_build_object('id', r.id, 'display_name', r.display_name, 'role', pos_role(r.role::text),
                            'active', r.active, 'became_owner', v_became);
end;
$$;

revoke execute on function pos_claim_owner_allowed(boolean, integer, text), claim_business_owner() from public, anon;
grant execute on function pos_claim_owner_allowed(boolean, integer, text), claim_business_owner() to authenticated;
