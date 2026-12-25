-- Pruebas de 0026 (bloque 176: inventario, compras y equipo en la nube). Corre después de 24.
-- Usuarios de antes: la dueña d0. Aquí se suman Vero (f1, vendedora) y una persona invitada (f2).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Quién puede llamar ──
select t.eq(has_function_privilege('anon', 'public.check_my_pin(text)', 'execute'), false, 'anon no revisa PIN');
select t.eq(has_function_privilege('anon', 'public.team_members()', 'execute'), false, 'anon no ve el equipo');
select t.eq(has_function_privilege('anon', 'public.apply_import(jsonb,jsonb,text)', 'execute'), false, 'anon no importa');
select t.eq(has_function_privilege('authenticated', 'public.pos_use_grant(text,text)', 'execute'), false, 'nadie gasta permisos a mano');
select t.eq(has_function_privilege('authenticated', 'public.quick_register_product(jsonb)', 'execute'), true, 'registrar en caja: con permiso');
select t.eq(has_table_privilege('authenticated', 'public.action_grants', 'select'), false, 'los permisos de un uso no se leen');
select t.eq(has_table_privilege('authenticated', 'public.team_invites', 'select'), false, 'las invitaciones no se leen directo');

-- ── Vero, vendedora activa con su PIN ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'vero@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_team_member('00000000-0000-0000-0000-0000000000f1', 'Vero', 'vendedor', null, true);
select set_user_pin('00000000-0000-0000-0000-0000000000d0', '246800');
select save_products('[{"barcode": "T25-A", "name": "Producto T25", "price_cents": 400, "unit": "und", "stock": 10}]');
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T25-A'), 'quantity', 1)),
                     '[{"method": "efectivo", "amount_cents": 400}]');
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T25-A'), 'quantity', 1)),
                     '[{"method": "efectivo", "amount_cents": 400}]');
reset role;
create temp table t25_sales as select id, number from sales order by number desc limit 2;
grant select on t25_sales to authenticated;

-- ── PIN del ingreso: se revisa en la base, con bloqueo ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
select t.eq((select result from check_my_pin('135700')), 'sin_pin', 'sin PIN todavía');
select set_user_pin('00000000-0000-0000-0000-0000000000f1', '135700');
select t.eq((select result || ':' || attempts_left from check_my_pin('111100')), 'errado:4', 'PIN errado: quedan 4');
select t.eq((select result || ':' || attempts_left from check_my_pin('12')), 'errado:3', 'formato malo también cuenta');
select t.eq((select result from check_my_pin('135700')), 'ok', 'PIN correcto');
select t.eq((select result || ':' || attempts_left from check_my_pin('0001')), 'errado:4', 'el correcto reinicia la cuenta');
select check_my_pin('0002'), check_my_pin('0003'), check_my_pin('0004');
select t.eq((select result || ':' || wait_seconds from check_my_pin('0005')), 'bloqueado:60', 'al quinto, 1 minuto');
select t.eq((select result from check_my_pin('135700')), 'bloqueado', 'bloqueado ni mira el correcto');
reset role;
update user_pins set locked_until = now() - interval '1 second' where user_id = '00000000-0000-0000-0000-0000000000f1';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
select t.eq((select result from check_my_pin('135700')), 'ok', 'pasado el bloqueo, entra');
select t.fails($$select * from user_pins$$, 'permission denied');

-- ── Autorizar con el PIN de otro: permiso de un solo uso ──
-- Sin autorización, Vero no anula (pide el PIN de administrador de antes).
select t.fails(format('select void_sale(%L, %L)', (select id from t25_sales order by number limit 1), 'prueba sin permiso'), 'requiere el PIN de administrador');
select t.eq((select ok::text || ':' || coalesce(error, '') from authorize_action('00000000-0000-0000-0000-0000000000d0', 'anular_devolver', '999900')),
            'false:PIN de Dueña incorrecto. Quedan 4 intentos.', 'PIN de la dueña errado');
select t.eq((select authorized_by from authorize_action('00000000-0000-0000-0000-0000000000d0', 'anular_devolver', '246800')),
            'Dueña (pidió Vero)', 'la dueña autoriza con su PIN');
reset role;
select t.eq((select count(*) from action_grants where requested_by = '00000000-0000-0000-0000-0000000000f1' and used_at is null), 1::bigint, 'queda un permiso de un uso');
select t.eq((select count(*) from activity_log where kind = 'seguridad' and detail = 'Dueña autorizó con su PIN «anular y devolver» para Vero'), 1::bigint, 'en la bitácora');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
-- Un permiso de anular no sirve para un descuento.
select t.fails($$select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T25-A'), 'quantity', 1,
  'discount', jsonb_build_object('kind', 'amount', 'value', 50, 'reason', 'cliente'))), '[{"method": "efectivo", "amount_cents": 350}]')$$, 'requiere el PIN de administrador');
select void_sale((select id from t25_sales order by number limit 1), 'autorizada por la dueña');
-- Se usó: la segunda anulación ya no pasa.
select t.fails(format('select void_sale(%L, %L)', (select id from t25_sales order by number desc limit 1), 'otra más'), 'requiere el PIN de administrador');
reset role;
select t.eq((select status::text || ':' || voided_via_pin from sales where id = (select id from t25_sales order by number limit 1)), 'voided:true', 'anulada con autorización');
select t.eq((select count(*) from action_grants where requested_by = '00000000-0000-0000-0000-0000000000f1' and used_at is not null and used_for = 'Anular una venta'), 1::bigint, 'permiso gastado');
-- Un permiso vencido no sirve.
insert into action_grants (requested_by, authorized_by, permission, created_at, expires_at)
values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000d0', 'anular_devolver', now() - interval '5 minutes', now() - interval '3 minutes');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
select t.fails(format('select void_sale(%L, %L)', (select id from t25_sales order by number desc limit 1), 'vencido'), 'requiere el PIN de administrador');

-- ── Registrar un código nuevo desde la caja ──
select t.fails($$select quick_register_product('{"barcode": "T25-Q", "name": "Rápido", "price_cents": 250, "stock": 3}')$$, 'pide la autorización');
select authorize_action('00000000-0000-0000-0000-0000000000d0', 'productos', '246800');
select t.fails($$select quick_register_product('{"barcode": "T25-A", "name": "Repetido", "price_cents": 250}')$$, 'ya es de "Producto T25"');
select t.fails($$select quick_register_product('{"barcode": "T25-Q", "name": "Rápido", "price_cents": 0}')$$, 'Precio inválido');
select quick_register_product('{"barcode": "T25-Q", "name": "Rápido T25", "price_cents": 250, "stock": 3, "category": "Snacks"}');
select t.fails($$select quick_register_product('{"barcode": "T25-Q2", "name": "Otro", "price_cents": 250}')$$, 'pide la autorización');
reset role;
select t.eq((select name || ':' || stock || ':' || category from products where barcode = 'T25-Q'), 'Rápido T25:3.000:Snacks', 'registrado con su stock');
select t.eq((select count(*) from stock_movements m join products p on p.id = m.product_id where p.barcode = 'T25-Q' and m.note = 'Stock inicial'), 1::bigint, 'stock inicial como ingreso');

-- ── El equipo para la app ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
select t.eq((select has_pin::text || ':' || coalesce(email, '-') from team_members() where id = '00000000-0000-0000-0000-0000000000f1'), 'true:vero@tienda.test', 'Vero se ve con su correo');
select t.eq((select coalesce(email, '-') from team_members() where id = '00000000-0000-0000-0000-0000000000d0'), '-', 'el correo de otros no');
select t.eq((select count(*) from team_members() where not active), 0::bigint, 'una vendedora no ve desactivados');
select t.fails($$select save_team_invite(null, 'x@tienda.test', 'Equis', 'vendedor')$$, 'No tienes permiso para gestionar el equipo');
reset role;

-- ── Invitaciones: el dueño crea, la persona se registra, el dueño activa ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_team_invite(null, '  Nueva@Tienda.test ', 'Nueva Persona', 'vendedor', '["vender", "consultar_precios", "descuentos"]');
select t.fails($$select save_team_invite(null, 'nueva@tienda.test', 'Otra Persona', 'vendedor')$$, 'ya tiene una invitación pendiente');
select t.fails($$select save_team_invite(null, 'vero@tienda.test', 'Otra Persona', 'vendedor')$$, 'ya tiene cuenta');
select t.fails($$select save_team_invite(null, 'otra@tienda.test', 'Vero', 'vendedor')$$, 'Ya hay un usuario llamado');
select t.fails($$select save_team_invite(null, 'otra@tienda.test', 'Nueva persona', 'vendedor')$$, 'Ya hay un usuario llamado');
select t.fails($$select save_team_invite(null, 'otra@tienda.test', 'Otra', 'owner')$$, 'se invita como administrador');
select t.fails($$select save_team_invite(null, 'no-es-correo', 'Otra', 'vendedor')$$, 'no parece válido');
select t.eq((select role || ':' || permissions::text || ':' || invited from team_members() where email = 'nueva@tienda.test'),
            'vendedor:["vender", "consultar_precios", "descuentos"]:true', 'la invitación aparece en el equipo');
select save_team_invite(null, 'borrar@tienda.test', 'Para Borrar', 'admin');
select cancel_team_invite((select substr(id, 12)::uuid from team_members() where email = 'borrar@tienda.test'));
select t.eq((select count(*) from team_members() where email = 'borrar@tienda.test'), 0::bigint, 'invitación quitada');
reset role;
-- La persona crea su cuenta con ese correo: nace desactivada y con los datos de la invitación.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f2', 'nueva@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f2', false);
set role authenticated;
select t.eq((select (claim_business_owner())->>'invited'), 'true', 'tomó la invitación');
select t.eq((select (claim_business_owner())->>'active'), 'false', 'pero sigue desactivada');
select t.fails($$select set_user_pin('00000000-0000-0000-0000-0000000000f2', '123400')$$, 'sin perfil');
reset role;
select t.eq((select display_name || ':' || role::text || ':' || active || ':' || (permissions ? 'descuentos')
             from profiles where id = '00000000-0000-0000-0000-0000000000f2'), 'Nueva Persona:vendedor:false:true', 'perfil con lo invitado');
select t.eq((select accepted_by from team_invites where email = 'nueva@tienda.test'), '00000000-0000-0000-0000-0000000000f2'::uuid, 'invitación aceptada');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select count(*) from team_members() where invited), 0::bigint, 'ya no está pendiente');
select t.eq((select active from team_members() where id = '00000000-0000-0000-0000-0000000000f2'), false, 'la dueña la ve desactivada');
select save_team_member('00000000-0000-0000-0000-0000000000f2', 'Nueva Persona', 'vendedor', null, true);
reset role;
select t.eq((select active from profiles where id = '00000000-0000-0000-0000-0000000000f2'), true, 'la dueña la activa');

-- ── Importar que crea y actualiza: todo o nada ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.fails(format('select apply_import(%L, %L, %L)',
  '[{"barcode": "T25-IMP", "name": "Importado T25", "price_cents": 300, "unit": "und", "stock": 4}]',
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T25-A'), 'type', 'adjustment', 'quantity', 0,
                                       'note', 'Importación: conteo', 'line', 3, 'barcode', 'T25-A')), 'Importó'), 'Fila 3 (T25-A): Cantidad inválida');
select t.eq((select count(*) from products where barcode = 'T25-IMP'), 0::bigint, 'nada quedó a medias');
select apply_import('[{"barcode": "T25-IMP", "name": "Importado T25", "price_cents": 300, "unit": "und", "stock": 4, "stock_note": "Stock inicial (importación)"}]',
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T25-A'), 'type', 'adjustment', 'quantity', -2,
                                       'note', 'Importación: conteo', 'line', 3, 'barcode', 'T25-A')),
  'Importó T25: 1 nuevo, 1 cambia');
reset role;
select t.eq((select stock from products where barcode = 'T25-IMP'), 4.000, 'creado con su stock');
select t.eq((select stock from products where barcode = 'T25-A'), 7.000, 'ajustado (10 − 1 vendido − 2)');
select t.eq((select count(*) from activity_log where detail = 'Importó T25: 1 nuevo, 1 cambia'), 1::bigint, 'resumen en la bitácora');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
select t.fails($$select apply_import('[]', '[]', 'nada')$$, 'No tienes permiso para importar');
select t.fails($$select pos_import_log('inventado')$$, 'No tienes permiso para importar');
reset role;

-- ── Limpieza de un comprobante de prueba ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products('[{"barcode": "zz-prueba-c1", "name": "zz-prueba-Compra", "price_cents": 200, "unit": "und"}]');
select save_purchase_draft(jsonb_build_object('type', 'nota_venta', 'supplier_name', 'zz-prueba-Proveedor', 'number', 'NV-25',
  'issued_on', pos_lima_today()::text, 'condition', 'contado', 'base_cents', 254, 'igv_cents', 46, 'total_cents', 300,
  'lines_include_igv', true, 'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'zz-prueba-c1'),
  'quantity', 2, 'unit_cost_cents', 150))));
select apply_purchase_doc((select id from purchase_docs where supplier_name = 'zz-prueba-Proveedor'));
select void_purchase_doc((select id from purchase_docs where supplier_name = 'zz-prueba-Proveedor'), 'prueba');
select save_purchase_draft(jsonb_build_object('type', 'nota_venta', 'supplier_name', 'Proveedor de verdad T25', 'number', 'NV-26'));
select t.fails($$select purge_test_purchase_doc((select id from purchase_docs where supplier_name = 'Proveedor de verdad T25'))$$, 'Solo se borran comprobantes de prueba');
select purge_test_purchase_doc((select id from purchase_docs where supplier_name = 'zz-prueba-Proveedor'));
select purge_test_product((select id from products where barcode = 'zz-prueba-c1'));
reset role;
select t.eq((select count(*) from purchase_docs where supplier_name = 'zz-prueba-Proveedor'), 0::bigint, 'comprobante de prueba borrado');
select t.eq((select count(*) from products where barcode = 'zz-prueba-c1'), 0::bigint, 'y su producto');
select t.eq((select count(*) from activity_log where detail like '%zz-prueba-Proveedor%'), 0::bigint, 'sin notas de la prueba');
select t.eq((select count(*) from purchase_docs where supplier_name = 'Proveedor de verdad T25'), 1::bigint, 'el de verdad sigue');
