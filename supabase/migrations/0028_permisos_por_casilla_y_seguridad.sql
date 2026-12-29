-- 0028: bloque 178 (revisión de la Etapa S).
--
-- 1. Las operaciones de inventario que seguían pidiendo «administrador» (is_admin(), de 0004 a 0011) pasan a pedir la
--    casilla de permiso, igual que la app (src/domain/access.ts) y que add_stock_movement desde 0018:
--      register_receipt, return_to_supplier          → «Registrar compras»   (registrar_compras)
--      register_waste, apply_category_count          → «Ajustar stock»       (ajustar_stock)
--      bulk_change_prices, schedule_price,
--      cancel_scheduled_price                        → «Cambiar precios»     (cambiar_precios)
--      set_combo                                     → «Ver y editar productos» (productos)
--    Un administrador al que el dueño le quitó una casilla ya no puede hacer eso; un vendedor al que se le dio la casilla sí.
--    No se copian los cuerpos: se toma la definición vigente (pg_get_functiondef), se cambia SOLO la línea del permiso y se
--    vuelve a crear la función (mismos privilegios: create or replace los conserva). Si la línea no está, falla en voz alta.
-- 2. Hallazgos de la revisión de seguridad de 0022–0027:
--    a. ai_release_query() la podía llamar cualquier persona activa (aunque no pudiera usar la IA) para bajar el contador y
--       saltarse el tope mensual: ahora pide el mismo permiso que ai_consume_query («Ver y editar productos»).
--    b. delete_test_product, purge_test_product y purge_test_purchase_doc (limpieza de las pruebas contra el proyecto real)
--       las podía llamar quien tuviera «Ver y editar productos» o «Registrar compras»: bastaba crear un producto llamado
--       «zz-prueba-…», venderlo y llamar a la limpieza para BORRAR ventas, pagos y movimientos reales de esa venta. Ahora
--       solo el dueño activo (pos_is_owner()).

create or replace function pos_is_owner() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select active and role::text = 'owner' from profiles where id = auth.uid()), false)
$$;
revoke execute on function pos_is_owner() from public, anon;
grant execute on function pos_is_owner() to authenticated;

-- ───────────────────────── 1. Casillas en vez de «administrador» ─────────────────────────

do $$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      ('register_receipt(jsonb, text, text)',                               'registrar_compras', 'No tienes permiso para registrar recepciones'),
      ('return_to_supplier(text, jsonb, text, text, text)',                 'registrar_compras', 'No tienes permiso para registrar devoluciones a proveedor'),
      ('register_waste(uuid, numeric, text, text)',                         'ajustar_stock',     'No tienes permiso para registrar mermas'),
      ('apply_category_count(text, jsonb, text)',                           'ajustar_stock',     'No tienes permiso para ajustar el stock por conteo'),
      ('bulk_change_prices(text, text, numeric, text, uuid, boolean)',      'cambiar_precios',   'No tienes permiso para cambiar precios en lote'),
      ('schedule_price(uuid, integer, date)',                               'cambiar_precios',   'No tienes permiso para programar precios'),
      ('cancel_scheduled_price(uuid)',                                      'cambiar_precios',   'No tienes permiso para cancelar precios programados'),
      ('set_combo(uuid, jsonb)',                                            'productos',         'No tienes permiso para armar combos')
    ) as x (fn, perm, msg)
  loop
    v_def := pg_get_functiondef(to_regprocedure('public.' || r.fn));
    v_new := regexp_replace(v_def, 'if not is_admin\(\) then raise exception ''[^'']*''; end if;',
                            format('if not has_permission(%L) then raise exception %L; end if;', r.perm, r.msg));
    if v_new = v_def or v_new like '%is_admin()%' then
      raise exception '0028: no pude cambiar el permiso de %', r.fn;
    end if;
    execute v_new;
  end loop;
end $$;

-- ───────────────────────── 2a. El contador de la IA ─────────────────────────

create or replace function ai_release_query() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_staff() then raise exception 'Usuario sin perfil activo en la tienda'; end if;
  if not has_permission('productos') then raise exception 'No tienes permiso para usar la IA al registrar productos'; end if;
  update ai_usage set queries = greatest(queries - 1, 0), updated_at = now() where month = pos_ai_month();
end;
$$;

-- ───────────────────────── 2b. Limpieza de pruebas: solo el dueño ─────────────────────────

do $$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      ('delete_test_product(uuid)',        'productos',        'No tienes permiso para borrar productos de prueba'),
      ('purge_test_product(uuid)',         'productos',        'No tienes permiso para borrar productos de prueba'),
      ('purge_test_purchase_doc(uuid)',    'registrar_compras', 'No tienes permiso para registrar compras')
    ) as x (fn, perm, msg)
  loop
    v_def := pg_get_functiondef(to_regprocedure('public.' || r.fn));
    v_new := replace(v_def, format('if not has_permission(%L) then raise exception %L; end if;', r.perm, r.msg),
                     'if not pos_is_owner() then raise exception ''No tienes permiso: solo el dueño borra datos de prueba''; end if;');
    if v_new = v_def then raise exception '0028: no pude cerrar %', r.fn; end if;
    execute v_new;
  end loop;
end $$;

-- ───────────────────────── 2c. anon no ejecuta nada de public ─────────────────────────
-- Postgres da EXECUTE a PUBLIC (y por eso a anon) en cada función nueva, y las migraciones de antes solo se lo quitaron a
-- las funciones que listaron: unas 20 (ayudas puras y triggers) seguían abiertas para anon. Ninguna hacía daño sin sesión,
-- pero la regla es «anon no toca nada»: se cierra de una vez. Lo que authenticated ya podía ejecutar se conserva tal cual
-- (se anota antes de quitar PUBLIC); lo que se le había quitado a propósito sigue cerrado. db-check.sql vigila que ninguna
-- migración futura vuelva a dejar una función abierta para anon.
do $$
declare
  r record;
  v_keep regprocedure[];
begin
  select coalesce(array_agg(p.oid::regprocedure), '{}') into v_keep from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  for r in select p.oid::regprocedure as fn from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke execute on function %s from public, anon', r.fn);
  end loop;
  for r in select unnest(v_keep) as fn loop
    execute format('grant execute on function %s to authenticated', r.fn);
  end loop;
end $$;
