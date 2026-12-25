-- Pruebas de 0018 (Etapa A: roles owner / admin / vendedor, permisos, equipo y PIN por usuario). Corre después de 15.
-- Usuarios de antes: 'a' (admin) y 'c' (cajero). Aquí se suman la dueña (d0), Ana (d1) y Beto (d3).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Catálogo y valores por defecto ──
select t.eq((select count(*) from permission_catalog()), 17::bigint, 'catálogo de 17 permisos');
select t.eq((select string_agg(id, ',' order by ord) from permission_catalog() where module = 'caja'),
            'vender,consultar_precios,ver_historial,anular_devolver,descuentos', 'permisos de la caja en orden');
select t.eq((select permissions from profiles where id = '00000000-0000-0000-0000-00000000000c'),
            '["vender", "consultar_precios", "ver_historial"]'::jsonb, 'el cajero de antes queda con lo del vendedor');
select t.eq((select jsonb_array_length(permissions) from profiles where id = '00000000-0000-0000-0000-00000000000a'), 17, 'el admin nace con todos');

-- ── Base de antes (sin dueño): un usuario nuevo sigue naciendo cajero y activo ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d3', 'beto@tienda.test');
select t.eq((select role::text || ':' || active from profiles where id = '00000000-0000-0000-0000-0000000000d3'), 'cajero:true', 'sin dueño nace cajero');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq(has_permission('vender'), true, 'el cajero vende');
select t.eq(has_permission('descuentos'), false, 'el cajero no da descuentos');
select t.fails($$select has_permission('volar')$$, 'Permiso desconocido');
select t.eq((select count(*) from profiles), 1::bigint, 'el cajero solo ve su perfil');
reset role;

-- ── Se nombra a la dueña (editor SQL, como en supabase/README.md) ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d0', 'duena@tienda.test');
update profiles set role = 'owner', display_name = 'Dueña' where id = '00000000-0000-0000-0000-0000000000d0';
select t.eq((select jsonb_array_length(permissions) from profiles where id = '00000000-0000-0000-0000-0000000000d0'), 17, 'la dueña tiene todos');
select t.fails($$update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000d0'$$, 'al menos un dueño activo');

-- Con dueña, un usuario nuevo nace vendedor y desactivado hasta que el equipo lo active.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'ana@tienda.test');
select t.eq((select role::text || ':' || active from profiles where id = '00000000-0000-0000-0000-0000000000d1'), 'vendedor:false', 'con dueña nace vendedor inactivo');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
set role authenticated;
select t.eq(is_staff(), false, 'inactivo no es personal');
select t.eq(has_permission('vender'), false, 'inactivo no vende');
reset role;

-- ── Admin con «gestionar el equipo»: solo vendedores ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select save_team_member('00000000-0000-0000-0000-0000000000d1', '  Ana ', 'vendedor', null, true);
select t.eq((select display_name || ':' || active || ':' || permissions::text from profiles where id = '00000000-0000-0000-0000-0000000000d1'),
            'Ana:true:["vender", "consultar_precios", "ver_historial"]', 'el admin activa a Ana con los permisos del rol');
select t.eq((select count(*) from activity_log where kind = 'equipo' and detail = 'Cambió el usuario Ana: nombre ana → Ana; lo reactivó'), 1::bigint,
            'queda en la bitácora');
-- Beto era cajero: se maneja como vendedor y se guarda como vendedor.
select save_team_member('00000000-0000-0000-0000-0000000000d3', 'Beto', 'cajero');
select t.eq((select role::text from profiles where id = '00000000-0000-0000-0000-0000000000d3'), 'vendedor', 'cajero pasa a vendedor');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d1', 'Ana', 'admin')$$, 'Solo el dueño puede crear o cambiar administradores');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d0', 'Dueña', 'owner', null, false)$$, 'Solo el dueño');
select t.fails($$select deactivate_team_member('00000000-0000-0000-0000-0000000000d0')$$, 'Solo el dueño');
select t.fails($$update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000d1'$$, 'Solo el dueño');
-- Nombre y permisos.
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d1', 'A', 'vendedor')$$, 'al menos 2 letras');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d1', repeat('a', 41), 'vendedor')$$, 'muy largo');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d1', 'DUEÑA', 'vendedor')$$, 'Ya hay un usuario llamado «DUEÑA»');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d1', 'Ana', 'vendedor', '["vender", "volar"]')$$, 'Permiso desconocido: volar');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d1', 'Ana', 'vendedor', '"vender"')$$, 'deben ser una lista');
reset role;

-- ── La dueña: da permisos (quedan en el orden del catálogo) y le quita «descuentos» al admin ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq(is_admin(), true, 'la dueña pasa los controles de admin de antes');
select save_team_member('00000000-0000-0000-0000-0000000000d1', 'Ana', 'vendedor',
  '["ajustar_stock", "vender", "cambiar_precios", "consultar_precios", "descuentos", "ver_historial", "vender"]');
select t.eq((select permissions from profiles where id = '00000000-0000-0000-0000-0000000000d1'),
            '["vender", "consultar_precios", "ver_historial", "descuentos", "cambiar_precios", "ajustar_stock"]'::jsonb, 'permisos limpios y en orden');
select save_team_member('00000000-0000-0000-0000-00000000000a', 'Admin', 'admin',
  (select jsonb_agg(x) from unnest(pos_permission_ids()) x where x <> 'descuentos'));
select t.eq((select permissions ? 'descuentos' from profiles where id = '00000000-0000-0000-0000-00000000000a'), false, 'el admin ya no da descuentos');
select t.eq((select count(*) from activity_log where kind = 'equipo' and detail = 'Cambió el usuario Admin: quitó descuentos'), 1::bigint, 'bitácora de lo quitado');
-- Siempre queda una dueña activa.
select t.fails($$select save_team_member(auth.uid(), 'Dueña', 'admin')$$, 'al menos un dueño activo');
select t.fails($$select deactivate_team_member(auth.uid())$$, 'al menos un dueño activo');
select t.fails($$update profiles set role = 'admin' where id = auth.uid()$$, 'al menos un dueño activo');
reset role;

-- ── Nadie da permisos que no tiene ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000d3', 'Beto', 'vendedor', '["vender", "descuentos"]')$$,
               'No puedes dar permisos que no tienes: Dar descuentos');
-- Ana ya lo tenía: se le puede dejar (y quitar otro).
select save_team_member('00000000-0000-0000-0000-0000000000d1', 'Ana', 'vendedor',
  '["vender", "consultar_precios", "ver_historial", "descuentos", "cambiar_precios"]');
select t.eq((select permissions ? 'descuentos' and not permissions ? 'ajustar_stock' from profiles where id = '00000000-0000-0000-0000-0000000000d1'),
            true, 'se queda con lo que tenía');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_team_member('00000000-0000-0000-0000-0000000000d1', 'Ana', 'vendedor',
  '["vender", "consultar_precios", "ver_historial", "descuentos", "cambiar_precios", "ajustar_stock"]');
reset role;

-- ── Permisos en RLS y en las operaciones ──
insert into products (barcode, name, price_cents, cost_cents, min_stock) values ('9700000000001', 'Dieciséis', 1000, 500, 0);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
set role authenticated;
create temp table pa as select id from products where barcode = '9700000000001';
update products set price_cents = 1200 where id = (select id from pa);
select t.eq((select price_cents from products where id = (select id from pa)), 1200, 'Ana cambia precios');
select t.fails($$update products set name = 'Otro nombre' where id = (select id from pa)$$, 'No tienes permiso para editar productos');
select t.fails($$insert into products (barcode, name, price_cents) values ('9700000000018', 'Nuevo', 100)$$, 'No tienes permiso para crear productos');
select add_stock_movement((select id from pa), 'adjustment', 3, 'conteo');
select t.eq((select stock from products where id = (select id from pa)), 3.000, 'Ana ajusta stock');
select t.fails($$select add_stock_movement((select id from pa), 'purchase', 1)$$, 'Solo un administrador');
select t.eq((select count(*) from price_changes where product_id = (select id from pa)), 1::bigint, 've el historial de precios');
select t.eq((select count(*) from activity_log), 0::bigint, 'sin «ver reportes» no ve la bitácora');
update settings set allow_negative_stock = not allow_negative_stock; -- RLS: 0 filas
select t.fails($$select * from user_pins$$, 'permission denied');
reset role;
select t.eq((select count(*) from price_changes where product_id = (select id from pa) and new_price_cents = 1200), 1::bigint, 'queda quién cambió el precio');
-- Descuento, devolución y anulación sin PIN con el permiso; sin él, el PIN de administrador de antes.
select t.eq(pos_authorize(null, 'Un descuento'), false, 'Ana da descuentos sin PIN');
select t.fails($$select pos_authorize(null, 'Una devolución')$$, 'requiere el PIN de administrador');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select t.fails($$select pos_authorize(null, 'Un descuento')$$, 'requiere el PIN de administrador');
select t.eq(pos_authorize(null, 'Anular una venta'), false, 'el admin anula sin PIN');

-- ── PIN de cada usuario y autorizar en la caja de otro ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
set role authenticated;
select t.fails($$select set_user_pin(auth.uid(), '12')$$, '6 dígitos (solo números)');
select t.fails($$select set_user_pin(auth.uid(), '1234567')$$, '6 dígitos (solo números)');
select t.fails($$select set_user_pin(auth.uid(), '1234')$$, '6 dígitos (solo números)');
select t.fails($$select set_user_pin(auth.uid(), '777777')$$, 'mismo número seis veces');
select t.fails($$select set_user_pin('00000000-0000-0000-0000-00000000000a', '135700')$$, 'No puedes cambiar el PIN');
select set_user_pin(auth.uid(), '123400');
select t.eq((select ok::text || ':' || authorized_by from authorize_action(auth.uid(), 'vender', null)), 'true:Ana', 'se autoriza a sí misma sin PIN');
select t.eq((select error from authorize_action(auth.uid(), 'ver_reportes', null)), 'Ana no tiene permiso para ver reportes', 'sin el permiso');
select t.eq((select error from authorize_action(null, 'descuentos', '1')), 'Elige quién autoriza', 'falta quién');
select t.eq((select error from authorize_action('00000000-0000-0000-0000-0000000000d0', 'respaldo', '1')),
            'Dueña aún no tiene PIN: debe entrar una vez para crearlo', 'la dueña aún sin PIN');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select set_user_pin(auth.uid(), '246800');
select set_user_pin('00000000-0000-0000-0000-0000000000d3', '111100');
reset role;
select t.eq((select count(*) from activity_log where kind = 'equipo' and detail in ('Dueña cambió su PIN', 'Cambió el PIN de Beto')), 2::bigint, 'bitácora de los PIN');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select ok::text || ':' || authorized_by from authorize_action('00000000-0000-0000-0000-0000000000d0', 'respaldo', '246800')),
            'true:Dueña (pidió Beto)', 'autoriza la dueña con su PIN');
select t.eq((select error from authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '999900')),
            'PIN de Ana incorrecto. Quedan 4 intentos.', 'PIN errado');
select authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '999900') from generate_series(1, 2);
select t.eq((select error from authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '999900')),
            'PIN de Ana incorrecto. Quedan 1 intento.', 'el último intento');
select t.eq((select error from authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '999900')),
            'Demasiados PIN errados. Espera 60 segundos para volver a intentar.', 'al quinto se bloquea');
select t.eq((select error like 'Demasiados PIN errados. Espera%' from authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '123400')),
            true, 'bloqueada aunque el PIN esté bien');
select t.eq((select error from authorize_action('00000000-0000-0000-0000-0000000000d1', 'ver_finanzas', '123400')),
            'Ana no tiene permiso para ver finanzas', 'Ana no autoriza lo que no tiene');
reset role;
update user_pins set locked_until = now() - interval '1 second' where user_id = '00000000-0000-0000-0000-0000000000d1';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select ok from authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '123400')), true, 'pasado el minuto vuelve a autorizar');
reset role;

-- ── Desactivar ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select deactivate_team_member('00000000-0000-0000-0000-0000000000d1');
select t.eq((select count(*) from activity_log where kind = 'equipo' and detail = 'Cambió el usuario Ana: lo desactivó'), 1::bigint, 'bitácora de la baja');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select error from authorize_action('00000000-0000-0000-0000-0000000000d1', 'descuentos', '123400')),
            'Ese usuario no existe o está desactivado', 'una desactivada no autoriza');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
set role authenticated;
select t.eq(has_permission('descuentos'), false, 'desactivada no puede nada');
select t.fails($$select register_sale('[]', '[]')$$, 'sin perfil');
reset role;
