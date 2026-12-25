-- Pruebas de 0028 (bloque 178: revisión de la Etapa S). Corre después de 26.
-- 1. Recorrido del negocio de punta a punta con una dueña y gente del equipo simulada (lo que hace la app en la nube):
--    entrar → producto → ingreso → venta → cierre → comprobante de compra → pago.
-- 2. RLS y permisos por casilla: quién lee y quién escribe qué, con los roles de la app (vendedor, administrador,
--    vendedor con casillas extra), y que anon no pueda nada.
-- Usuarios de antes: la dueña d0 (PIN 2468). Aquí: Vanesa (b1, vendedora), Ana (b2, administradora sin «Ajustar stock» ni
-- «Cambiar precios») y Carlos (b3, vendedor con casillas de compras, stock, precios y productos).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Una escritura directa «no pasa» si da error de permisos o si RLS la deja en 0 filas.
create function t.blocked(p_sql text, p_what text) returns void language plpgsql as $$
declare n bigint;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
  exception when others then
    return;
  end;
  if n > 0 then raise exception '%: tocó % filas con: %', p_what, n, p_sql; end if;
end $$;

-- ── anon no puede ejecutar ninguna función de public (0028 cerró las que quedaban abiertas por PUBLIC) ──
select t.eq((select string_agg(p.oid::regprocedure::text, ', ' order by p.proname) from pg_proc p
              where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
                and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
            null::text, 'anon sin funciones de public');
select t.eq(has_function_privilege('authenticated', 'public.pos_pen(integer)', 'execute'), true, 'authenticated conserva las ayudas');
select t.eq(has_function_privilege('authenticated', 'public.pos_use_grant(text,text)', 'execute'), false, 'lo cerrado a propósito sigue cerrado');
select t.eq(has_function_privilege('authenticated', 'public.pos_is_owner()', 'execute'), true, 'pos_is_owner: authenticated sí');
select t.eq(has_function_privilege('anon', 'public.pos_is_owner()', 'execute'), false, 'pos_is_owner: anon no');

-- ── El equipo: Vanesa (vendedora), Ana (admin sin stock ni precios) y Carlos (vendedor con casillas extra) ──
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b1', 'vanesa@tienda.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'ana@tienda.test'), ('00000000-0000-0000-0000-0000000000b3', 'carlos@tienda.test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_team_member('00000000-0000-0000-0000-0000000000b1', 'Vanesa Caja', 'vendedor', null, true);
select save_team_member('00000000-0000-0000-0000-0000000000b2', 'Ana Revisora', 'admin',
  (select jsonb_agg(x) from unnest(pos_permission_ids()) x where x not in ('ajustar_stock', 'cambiar_precios')), true);
select save_team_member('00000000-0000-0000-0000-0000000000b3', 'Carlos Compras', 'vendedor',
  '["vender", "consultar_precios", "ver_historial", "productos", "registrar_compras", "ajustar_stock", "cambiar_precios"]', true);
-- Un turno que haya quedado abierto de otras pruebas se cierra: el recorrido abre el suyo.
do $$ begin
  if exists (select 1 from cash_shifts where closed_at is null) then perform close_shift(0, 'limpieza de la prueba 27'); end if;
end $$;
reset role;

-- ════════════════════════ 1. Recorrido completo ════════════════════════
-- Entrar: la dueña ya lo es; Vanesa entra con su PIN (revisado en la base).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'active') || ':' || (r->>'became_owner') from claim_business_owner() r),
            'vendedor:true:false', 'entrar: Vanesa es vendedora activa y no reclama el negocio');
select set_user_pin('00000000-0000-0000-0000-0000000000b1', '135700');
select t.eq((select result from check_my_pin('135700')), 'ok', 'entrar: su PIN');
reset role;

-- Producto e ingreso (la dueña).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select r->>'role' || ':' || (r->>'became_owner') from claim_business_owner() r), 'owner:false', 'entrar: la dueña');
select save_products('[{"barcode": "T27-A", "name": "Arroz T27", "price_cents": 500, "cost_cents": 300, "unit": "und", "category": "Abarrotes"},
                       {"barcode": "T27-B", "name": "Aceite T27", "price_cents": 1200, "cost_cents": 900, "unit": "und", "category": "Abarrotes"}]');
select t.eq((select stock from products where barcode = 'T27-A'), 0.000, 'producto creado sin stock');
select register_receipt(jsonb_build_array(
  jsonb_build_object('product_id', (select id from products where barcode = 'T27-A'), 'quantity', 20),
  jsonb_build_object('product_id', (select id from products where barcode = 'T27-B'), 'quantity', 6)), 'Proveedor T27', 'F001-27');
select t.eq((select stock from products where barcode = 'T27-A'), 20.000, 'ingreso: el stock sube');
select t.eq((select count(*) from stock_movements where product_id = (select id from products where barcode = 'T27-A') and type = 'purchase'), 1::bigint,
            'ingreso: queda en el kardex');
reset role;

-- Venta y cierre (Vanesa).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.eq((select count(*) from products where barcode like 'T27-%'), 2::bigint, 'la vendedora ve el catálogo');
select open_shift(10000);
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-A'), 'quantity', 2)),
                     '[{"method": "efectivo", "amount_cents": 1000}]');
select t.eq((select stock from products where barcode = 'T27-A'), 18.000, 'venta: baja el stock');
select t.eq((select count(*) from sales where cashier_id = '00000000-0000-0000-0000-0000000000b1'), 1::bigint, 'venta: queda a nombre de Vanesa');
select t.eq((select (close_shift(11000)).difference_cents), 0, 'cierre: el efectivo cuadra');
select t.eq((select count(*) from cash_shifts where closed_at is null), 0::bigint, 'cierre: ya no hay turno abierto');
reset role;

-- Comprobante de compra a crédito, aplicado y pagado en parte (la dueña).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_purchase_draft(jsonb_build_object('type', 'nota_venta', 'supplier_name', 'Proveedor T27', 'number', 'NV-27',
  'issued_on', pos_lima_today()::text, 'condition', 'credito', 'due_on', (pos_lima_today() + 10)::text,
  'base_cents', 1271, 'igv_cents', 229, 'total_cents', 1500, 'lines_include_igv', true,
  'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-A'), 'quantity', 10, 'unit_cost_cents', 150))));
select apply_purchase_doc((select id from purchase_docs where supplier_name = 'Proveedor T27' and number = 'NV-27'));
select t.eq((select stock from products where barcode = 'T27-A'), 28.000, 'comprobante: aplicar suma el stock');
select t.eq((select balance_cents from payables where doc_id = (select id from purchase_docs where number = 'NV-27')), 1500, 'comprobante: queda por pagar');
select register_supplier_payment((select id from purchase_docs where number = 'NV-27'), 500, 'yape');
select t.eq((select balance_cents from payables where doc_id = (select id from purchase_docs where number = 'NV-27')), 1000, 'pago: baja el saldo');
reset role;

-- ════════════════════════ 2. Permisos y RLS por rol ════════════════════════
-- ── Vanesa, vendedora: lee y vende; no escribe nada que su rol no permita ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.eq((select count(*) from sales) >= 1, true, 'vendedora: ve ventas');
select t.eq((select count(*) from price_changes), 0::bigint, 'vendedora: no ve el historial de precios');
select t.eq((select count(*) from ai_usage), 0::bigint, 'vendedora: no ve el uso de la IA');
select t.eq((select count(*) from profiles), 1::bigint, 'vendedora: solo ve su propio perfil');
select t.eq((select count(*) from team_members() where email is not null), 1::bigint, 'vendedora: del equipo solo ve su propio correo');
select t.eq((select count(*) from team_members() where invited), 0::bigint, 'vendedora: no ve invitaciones');
select t.fails($$select * from user_pins$$, 'permission denied');
select t.fails($$select * from action_grants$$, 'permission denied');
select t.fails($$select * from team_invites$$, 'permission denied');
select t.blocked($$insert into products (barcode, name, price_cents) values ('T27-X', 'Directo', 100)$$, 'escritura directa');
select t.blocked($$update products set price_cents = 1 where barcode = 'T27-A'$$, 'escritura directa');
select t.blocked($$delete from sales$$, 'escritura directa');
select t.blocked($$update profiles set role = 'owner' where id = '00000000-0000-0000-0000-0000000000b1'$$, 'escritura directa');
select t.blocked($$update stock_movements set quantity = 999$$, 'escritura directa');
select t.blocked($$update cash_shifts set counted_cents = 1$$, 'escritura directa');
select t.fails($$select save_products('[{"barcode": "T27-V", "name": "Del vendedor", "price_cents": 100, "unit": "und"}]')$$, 'permiso');
select t.fails($$select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-A'), 'quantity', 1)))$$,
                'No tienes permiso para registrar recepciones');
select t.fails($$select add_stock_movement((select id from products where barcode = 'T27-A'), 'adjustment', -1, 'robo')$$, 'permiso');
select t.fails($$select register_waste((select id from products where barcode = 'T27-A'), 1, 'roto')$$, 'No tienes permiso para registrar mermas');
select t.fails($$select apply_category_count('Abarrotes', '[]', 'Conteo')$$, 'No tienes permiso para ajustar el stock por conteo');
select t.fails($$select return_to_supplier('Proveedor T27', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-A'), 'quantity', 1)), 'vencido')$$,
                'No tienes permiso para registrar devoluciones a proveedor');
select t.fails($$select bulk_change_prices('all', 'percent', 5)$$, 'No tienes permiso para cambiar precios en lote');
select t.fails($$select schedule_price((select id from products where barcode = 'T27-A'), 600, pos_lima_today() + 2)$$, 'No tienes permiso para programar precios');
select t.fails($$select set_combo((select id from products where barcode = 'T27-A'), '[]')$$, 'No tienes permiso para armar combos');
select t.fails($$select save_settings('{"business": {"business_name": "Mío"}}')$$, 'No tienes permiso');
select t.fails($$select apply_import('[]', '[]', 'nada')$$, 'No tienes permiso para importar');
select t.fails($$select import_history('products', '[]')$$, 'Solo el dueño');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000b1', 'Vanesa Caja', 'owner', null, true)$$, 'No tienes permiso para gestionar el equipo');
select t.fails($$select save_team_invite(null, 'otro@tienda.test', 'Otro', 'vendedor')$$, 'No tienes permiso para gestionar el equipo');
select t.fails($$select set_user_pin('00000000-0000-0000-0000-0000000000d0', '0000')$$, 'No puedes cambiar el PIN');
select t.fails($$select save_purchase_draft('{"type": "factura"}')$$, 'permiso');
select t.fails($$select apply_purchase_doc((select id from purchase_docs where number = 'NV-27'))$$, 'permiso');
select t.fails($$select register_supplier_payment((select id from purchase_docs where number = 'NV-27'), 100, 'yape')$$, 'permiso');
select t.fails($$select * from report_by_cashier(pos_lima_today(), pos_lima_today())$$, 'Solo un administrador');
select t.fails($$select ai_consume_query(300)$$, 'No tienes permiso para usar la IA');
select t.fails($$select ai_release_query()$$, 'No tienes permiso para usar la IA');
select t.fails($$select delete_test_product((select id from products where barcode = 'T27-A'))$$, 'solo el dueño');
select t.fails($$select purge_test_product((select id from products where barcode = 'T27-A'))$$, 'solo el dueño');
select t.fails($$select purge_test_purchase_doc((select id from purchase_docs where number = 'NV-27'))$$, 'solo el dueño');
select t.fails($$select * from void_sale((select id from sales order by number desc limit 1), 'sin permiso')$$, 'requiere el PIN de administrador');
select t.eq((select r->>'role' || ':' || (r->>'became_owner') from claim_business_owner() r), 'vendedor:false', 'vendedora: no reclama el negocio');
-- Lo que sí puede: vender y abrir turno.
select open_shift(5000);
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-B'), 'quantity', 1)),
                     '[{"method": "yape", "amount_cents": 1200}]');
select t.eq((select stock from products where barcode = 'T27-B'), 5.000, 'vendedora: vende y baja el stock');
select close_shift(5000);
reset role;

-- ── Ana, administradora sin «Ajustar stock» ni «Cambiar precios»: compras sí, stock y precios no ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
set role authenticated;
select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-B'), 'quantity', 4)), 'Proveedor T27');
select t.eq((select stock from products where barcode = 'T27-B'), 9.000, 'admin con «Registrar compras»: recibe mercadería');
select t.fails($$select register_waste((select id from products where barcode = 'T27-B'), 1, 'roto')$$, 'No tienes permiso para registrar mermas');
select t.fails($$select apply_category_count('Abarrotes', '[]', 'Conteo')$$, 'No tienes permiso para ajustar el stock por conteo');
select t.fails($$select bulk_change_prices('all', 'percent', 5)$$, 'No tienes permiso para cambiar precios en lote');
select t.fails($$select schedule_price((select id from products where barcode = 'T27-B'), 1300, pos_lima_today() + 2)$$, 'No tienes permiso para programar precios');
select t.fails($$select import_history('products', '[]')$$, 'Solo el dueño');
select t.fails($$select purge_test_product((select id from products where barcode = 'T27-B'))$$, 'solo el dueño');
reset role;

-- ── Carlos, vendedor con casillas de productos, compras, stock y precios: puede lo que sus casillas dicen ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b3', false);
set role authenticated;
select save_products('[{"barcode": "T27-C", "name": "Azúcar T27", "price_cents": 450, "cost_cents": 300, "unit": "und", "stock": 3}]');
select t.eq((select stock from products where barcode = 'T27-C'), 3.000, 'con «Ver y editar productos»: crea con stock inicial');
select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-C'), 'quantity', 5)), 'Proveedor T27');
select t.eq((select stock from products where barcode = 'T27-C'), 8.000, 'con «Registrar compras»: recibe');
select register_waste((select id from products where barcode = 'T27-C'), 1, 'roto');
select t.eq((select stock from products where barcode = 'T27-C'), 7.000, 'con «Ajustar stock»: registra merma');
select t.eq((select count(*) from apply_category_count('Sin categoría', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-C'), 'counted', 6)), 'Conteo de prueba')), 1::bigint, 'con «Ajustar stock»: conteo por categoría');
select return_to_supplier('Proveedor T27', jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T27-C'), 'quantity', 2)), 'vencido');
select t.eq((select stock from products where barcode = 'T27-C'), 4.000, 'con «Registrar compras»: devuelve al proveedor');
select t.eq((select count(*) from bulk_change_prices('all', 'percent', 10, null, null, true) where problem is null) >= 1, true, 'con «Cambiar precios»: precios en lote');
select schedule_price((select id from products where barcode = 'T27-C'), 900, pos_lima_today() + 3);
select cancel_scheduled_price((select id from scheduled_prices where product_id = (select id from products where barcode = 'T27-C') and status = 'pendiente'));
-- Lo que sus casillas NO dicen.
select t.fails($$select save_settings('{"business": {"business_name": "Mío"}}')$$, 'No tienes permiso');
select t.fails($$select apply_import('[]', '[]', 'nada')$$, 'No tienes permiso para importar');
select t.fails($$select import_history('products', '[]')$$, 'Solo el dueño');
select t.fails($$select save_team_member('00000000-0000-0000-0000-0000000000b3', 'Carlos Compras', 'admin', null, true)$$, 'No tienes permiso para gestionar el equipo');
select t.fails($$select purge_test_product((select id from products where barcode = 'T27-C'))$$, 'solo el dueño');
-- La trampa de la limpieza: un producto «zz-prueba-» propio, vendido, no se puede purgar para borrar ventas.
select save_products('[{"barcode": "zz-prueba-t27", "name": "zz-prueba-trampa", "price_cents": 100, "unit": "und", "stock": 5}]');
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'zz-prueba-t27'), 'quantity', 1)), '[{"method": "yape", "amount_cents": 100}]');
select t.fails($$select purge_test_product((select id from products where barcode = 'zz-prueba-t27'))$$, 'solo el dueño');
select t.fails($$select delete_test_product((select id from products where barcode = 'zz-prueba-t27'))$$, 'solo el dueño');
reset role;
select t.eq((select count(*) from sales where id in (select sale_id from sale_items where product_id = (select id from products where barcode = 'zz-prueba-t27'))),
            1::bigint, 'la venta de la trampa sigue ahí');

-- ── La dueña sí puede limpiar su propia prueba, y la IA cuenta bien ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select purge_test_product((select id from products where barcode = 'zz-prueba-t27'));
select t.eq((select count(*) from products where barcode = 'zz-prueba-t27'), 0::bigint, 'la dueña purga su producto de prueba');
select t.eq((select (ai_consume_query(10))->>'used'), '1', 'IA: una consulta contada');
select ai_release_query();
select t.eq((select queries from ai_usage where month = pos_ai_month()), 0, 'IA: la devolución baja el contador');
select t.eq((select count(*) from profiles) >= 5, true, 'la dueña ve a todo el equipo');
reset role;
