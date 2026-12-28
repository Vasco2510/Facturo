-- Revisa que la base tenga lo que crean supabase/migrations (0001 a 0044): tablas con RLS, vistas, funciones,
-- políticas, triggers y buckets, y que anon no tenga permisos sobre nada de public. Solo lee (usa una tabla temporal).
-- Proyecto real:   bash scripts/db-apply.sh --revisar
-- Base de prueba:  la corre supabase/tests/run_local.sh con -v estricto=1 (así, además, lo que exista en la base y
--                  no esté en estas listas es un error: al agregar una migración, suma aquí lo que crea).
-- Termina con «SIN FALTANTES» o con un error que dice cuántos faltan (y la lista arriba).
\set ON_ERROR_STOP 1
set client_encoding = 'UTF8';
set client_min_messages = warning;
set search_path = public, extensions, pg_temp;
\if :{?estricto}
\else
\set estricto 0
\endif

create temp table chk_esperado (tipo text, nombre text, extra text);

insert into chk_esperado (tipo, nombre)
select 'tabla', n from (values
  ('action_grants'),
  ('activity_log'),
  ('ai_usage'),
  ('admin_secrets'),
  ('appearance_versions'),
  ('cash_moves'),
  ('cash_shifts'),
  ('catalog_base'),
  ('market_prices'),
  ('market_drinks'),
  ('open_access_reviewed'),
  ('combo_items'),
  ('credit_payments'),
  ('customers'),
  ('payments'),
  ('price_changes'),
  ('product_codes'),
  ('products'),
  ('profiles'),
  ('promotions'),
  ('purchase_doc_lines'),
  ('purchase_docs'),
  ('quick_keys'),
  ('sale_items'),
  ('sale_return_items'),
  ('sale_returns'),
  ('sales'),
  ('scheduled_prices'),
  ('settings'),
  ('stock_movements'),
  ('supplier_payments'),
  ('suppliers'),
  ('team_invites'),
  ('user_pins'),
  ('wholesale_tiers')
) v(n);

insert into chk_esperado (tipo, nombre)
select 'vista', n from (values
  ('accounting_daily'),
  ('activity'),
  ('catalog_export'),
  ('catalog_products'),
  ('catalog_review'),
  ('combo_stock'),
  ('credit_accounts'),
  ('credit_statement'),
  ('customer_summaries'),
  ('daily_goal_progress'),
  ('daily_payments'),
  ('daily_sales'),
  ('expiring_lots'),
  ('lot_expiry'),
  ('overstock'),
  ('sales_projection'),
  ('stock_lots'),
  ('inventory_valuation'),
  ('market_prices_latest'),
  ('market_drinks_latest'),
  ('low_margin_products'),
  ('negative_stock'),
  ('payables'),
  ('payables_by_supplier'),
  ('purchase_docs_export'),
  ('purchases_by_receipt'),
  ('quick_key_buttons'),
  ('report_daily_products'),
  ('report_hourly'),
  ('report_lines'),
  ('report_profit_daily'),
  ('supplier_returns'),
  ('waste_by_reason'),
  ('waste_report')
) v(n);

insert into chk_esperado (tipo, nombre)
select 'función', n from (values
  ('add_stock_movement(uuid,movement_type,numeric,text)'),
  ('pos_import_log(text)'),
  ('apply_import(jsonb,jsonb,text)'),
  ('pos_grant_minutes()'),
  ('pos_use_grant(text,text)'),
  ('quick_register_product(jsonb)'),
  ('quick_register_product_via(jsonb)'),
  ('check_my_pin(text)'),
  ('team_members()'),
  ('save_team_invite(uuid,text,text,text,jsonb)'),
  ('cancel_team_invite(uuid)'),
  ('purge_test_purchase_doc(uuid)'),
  ('import_history(text,jsonb)'),
  ('pos_import_one(text,jsonb)'),
  ('pos_import_user(text)'),
  ('pos_import_ts(text)'),
  ('pos_is_owner()'),
  ('ai_consume_query(integer)'),
  ('ai_release_query()'),
  ('admin_secrets_activity()'),
  ('app_role()'),
  ('apply_category_count(text,jsonb,text)'),
  ('apply_due_prices()'),
  ('apply_purchase_doc(uuid,uuid[])'),
  ('apply_suggested_prices(jsonb,text)'),
  ('authorize_action(uuid,text,text)'),
  ('bulk_change_prices(text,text,numeric,text,uuid,boolean)'),
  ('cancel_scheduled_price(uuid)'),
  ('claim_business_owner()'),
  ('close_shift(integer,text,jsonb)'),
  ('customer_visit(doc_type,text)'),
  ('deactivate_team_member(uuid)'),
  ('delete_purchase_draft(uuid)'),
  ('delete_test_product(uuid)'),
  ('find_product_by_code(text)'),
  ('handle_new_user()'),
  ('has_permission(text)'),
  ('import_products(jsonb,text,boolean)'),
  ('is_admin()'),
  ('is_staff()'),
  ('log_activity(text)'),
  ('open_shift(integer)'),
  ('payments_credit_guard()'),
  ('permission_catalog()'),
  ('pos_ai_month()'),
  ('pos_app_icon_name_ok(text)'),
  ('pos_appearance_of(settings)'),
  ('pos_appearance_problem(jsonb)'),
  ('pos_authorize(text,text)'),
  ('pos_available(uuid)'),
  ('pos_branding_in_use(text)'),
  ('pos_can_manage(uuid,uuid)'),
  ('pos_can_see_purchases()'),
  ('pos_can(text,jsonb,boolean,text)'),
  ('pos_category(text)'),
  ('pos_claim_owner_allowed(boolean,integer,text)'),
  ('pos_clean_permissions(jsonb)'),
  ('pos_cost_change_text(text,integer,integer)'),
  ('pos_count_total(jsonb)'),
  ('pos_credit_balance(uuid)'),
  ('pos_day_label(date)'),
  ('pos_default_permissions(text)'),
  ('pos_display_name(uuid)'),
  ('pos_discount_cents(jsonb,integer)'),
  ('pos_gs1_valid(text)'),
  ('pos_has_owner()'),
  ('pos_import_num(jsonb)'),
  ('pos_import_text(jsonb)'),
  ('pos_is_combo(uuid)'),
  ('pos_is_payable(purchase_docs)'),
  ('pos_json_cents(jsonb)'),
  ('pos_json_day(text,text)'),
  ('pos_lima_today()'),
  ('pos_line_amount(purchase_doc_lines)'),
  ('pos_log(text,text)'),
  ('pos_logo_path_ok(text)'),
  ('pos_max_appearance_versions()'),
  ('pos_bulk_line(products,jsonb,numeric)'),
  ('pos_move_stock(uuid,movement_type,numeric,uuid,text)'),
  ('pos_my_name()'),
  ('pos_normalize_doc_number(text)'),
  ('pos_options_problem(jsonb,text,jsonb)'),
  ('pos_pay_method_label(text)'),
  ('pos_pen(integer)'),
  ('pos_permission_ids()'),
  ('pos_product_audit()'),
  ('pos_product_photo_name_ok(text)'),
  ('pos_product_supplier(uuid)'),
  ('pos_promo_label(promotions)'),
  ('pos_promotion_cents(text,integer,integer,integer,numeric,integer)'),
  ('pos_promotion_label(text,integer,integer,integer)'),
  ('pos_purchase_doc_reference(text,text)'),
  ('pos_purchase_doc_text(text,text,text,integer)'),
  ('pos_purchase_paid(uuid)'),
  ('pos_purchase_photo_locked(text)'),
  ('pos_purchase_photo_name_ok(text)'),
  ('pos_purchase_type_label(text)'),
  ('pos_qty_text(numeric)'),
  ('pos_reason_key(text)'),
  ('pos_return_label(text)'),
  ('pos_role_word(text)'),
  ('pos_role(text)'),
  ('pos_shift_cash(timestamp with time zone,timestamp with time zone)'),
  ('pos_shift_expected(cash_shifts,timestamp with time zone)'),
  ('pos_sold_lines(date,date)'),
  ('pos_style_problem(jsonb)'),
  ('pos_supplier_key(text,text)'),
  ('pos_team_change_problem(uuid,text,text,jsonb,boolean)'),
  ('pos_texts_problem(jsonb)'),
  ('set_purchase_intake(uuid,jsonb)'),
  ('pos_theme_problem(jsonb,text)'),
  ('pos_typography_problem(jsonb)'),
  ('pos_unit_cost(uuid)'),
  ('pos_catalog_item_problem(jsonb)'),
  ('import_catalog_base(jsonb)'),
  ('import_market_prices(jsonb)'),
  ('import_market_drinks(jsonb)'),
  ('pos_open_access_permissions()'),
  ('pos_open_access_on()'),
  ('set_open_access(boolean)'),
  ('pos_pin_problem(text)'),
  ('pos_market_price_problem(jsonb)'),
  ('pos_market_drink_problem(jsonb)'),
  ('save_catalog_base_item(jsonb)'),
  ('pos_lookup_problem(jsonb)'),
  ('pos_yape_problem(jsonb)'),
  ('pos_with_almacen_permissions(jsonb)'),
  ('pos_can_see_lots()'),
  ('pos_lot_rank(jsonb,boolean)'),
  ('pos_lot_draw(jsonb,numeric,boolean)'),
  ('pos_product_lots(uuid)'),
  ('almacen_lots()'),
  ('pos_expiry_bucket(integer)'),
  ('almacen_projection(integer)'),
  ('almacen_overstock(integer)'),
  ('pos_pricing_problem(jsonb)'),
  ('pos_profile_problem(text,text,text,integer,text,boolean,integer,text,numeric,numeric,text[],text,text)'),
  ('pos_valid_bulk(jsonb,text)'),
  ('pos_valid_ruc(text)'),
  ('pos_waste_label(text)'),
  ('pos_when_text(integer)'),
  ('pos_wholesale_conflict(uuid,integer)'),
  ('product_codes_activity()'),
  ('product_codes_guard()'),
  ('products_activity()'),
  ('products_bulk_guard()'),
  ('products_profile_guard()'),
  ('products_guard()'),
  ('products_permission_guard()'),
  ('products_photo_activity()'),
  ('products_wholesale_guard()'),
  ('profiles_defaults()'),
  ('profiles_guard()'),
  ('promotions_activity()'),
  ('promotions_guard()'),
  ('purge_test_product(uuid)'),
  ('purchase_cost_offers(uuid)'),
  ('purchase_doc_checks(uuid)'),
  ('purchase_list_totals(text,date,date,text,text)'),
  ('register_cash_move(text,integer,text)'),
  ('register_credit_payment(doc_type,text,integer,payment_method,text,text)'),
  ('register_receipt(jsonb,text,text)'),
  ('pos_fold(text)'),
  ('product_label(products)'),
  ('register_sale(jsonb,jsonb,jsonb,jsonb,text)'),
  ('register_supplier_payment(uuid,integer,text,text,text)'),
  ('register_waste(uuid,numeric,text,text)'),
  ('report_abc(date,date)'),
  ('report_by_cashier(date,date)'),
  ('report_by_weekday(date,date)'),
  ('report_goal_history(date,date)'),
  ('report_heatmap(date,date)'),
  ('report_idle_products(integer)'),
  ('report_inventory_days(integer)'),
  ('report_lapsed_customers(integer)'),
  ('report_price_changes(date,date,uuid)'),
  ('report_product_pairs(date,date,integer,integer)'),
  ('report_reasons(date,date)'),
  ('report_returned_products(date,date)'),
  ('report_sales_by_date(date,date)'),
  ('report_sales_by_supplier(date,date)'),
  ('report_shifts(date,date)'),
  ('report_suggested_order(integer,integer)'),
  ('restore_appearance_version(uuid)'),
  ('return_items(uuid,jsonb,text,payment_method,text)'),
  ('return_to_supplier(text,jsonb,text,text,text)'),
  ('sale_item_paid(uuid)'),
  ('sale_items_cost()'),
  ('sale_returnable(uuid)'),
  ('sale_returns_credit_guard()'),
  ('save_appearance(jsonb,text,timestamp with time zone)'),
  ('save_products(jsonb)'),
  ('save_products_via(jsonb,text)'),
  ('save_purchase_draft(jsonb)'),
  ('save_settings(jsonb,text,timestamp with time zone)'),
  ('save_team_member(uuid,text,user_role,jsonb,boolean)'),
  ('schedule_price(uuid,integer,date)'),
  ('search_purchase_docs(text,date,date,text,text)'),
  ('search_sales(text,integer)'),
  ('set_admin_pin(text)'),
  ('set_combo(uuid,jsonb)'),
  ('set_credit_limit(doc_type,text,integer)'),
  ('set_purchase_doc_photo(uuid,text)'),
  ('set_quick_keys(jsonb)'),
  ('set_user_pin(uuid,text)'),
  ('settings_activity()'),
  ('settings_appearance_version()'),
  ('suppliers_activity()'),
  ('team_names()'),
  ('void_purchase_doc(uuid,text)'),
  ('void_sale(uuid,text,text)'),
  ('wholesale_tiers_activity()'),
  ('wholesale_tiers_check()'),
  ('wholesale_tiers_guard()'),
  ('wholesale_tiers_no_combo()')
) v(n);

insert into chk_esperado (tipo, extra, nombre)
select 'política', s || '.' || t, p from (values
  ('public', 'activity_log', 'lee anotaciones'),
  ('public', 'ai_usage', 'configuración ve el uso de la IA'),
  ('public', 'appearance_versions', 'configuración ve versiones de la apariencia'),
  ('public', 'cash_moves', 'personal lee entradas y salidas'),
  ('public', 'cash_shifts', 'personal lee turnos'),
  ('public', 'catalog_base', 'personal lee el catálogo base'),
  ('public', 'market_prices', 'personal lee los precios del mercado'),
  ('public', 'market_drinks', 'personal lee las bebidas del mercado'),
  ('public', 'combo_items', 'personal lee combos'),
  ('public', 'credit_payments', 'personal lee abonos'),
  ('public', 'customers', 'corrige clientes'),
  ('public', 'customers', 'personal lee clientes'),
  ('public', 'payments', 'personal lee pagos'),
  ('public', 'price_changes', 'lee cambios de precio'),
  ('public', 'product_codes', 'agrega códigos'),
  ('public', 'product_codes', 'personal lee códigos'),
  ('public', 'product_codes', 'quita códigos'),
  ('public', 'products', 'crea productos'),
  ('public', 'products', 'edita productos o precios'),
  ('public', 'products', 'personal lee productos'),
  ('public', 'profiles', 'equipo edita perfiles'),
  ('public', 'profiles', 'perfil propio o equipo'),
  ('public', 'promotions', 'crea promociones'),
  ('public', 'promotions', 'edita promociones'),
  ('public', 'promotions', 'personal lee promociones'),
  ('public', 'purchase_doc_lines', 'compras lee líneas'),
  ('public', 'purchase_docs', 'compras lee comprobantes'),
  ('public', 'quick_keys', 'personal lee teclas rápidas'),
  ('public', 'sale_items', 'personal lee líneas'),
  ('public', 'sale_return_items', 'personal lee líneas devueltas'),
  ('public', 'sale_returns', 'personal lee devoluciones'),
  ('public', 'sales', 'personal lee ventas'),
  ('public', 'scheduled_prices', 'personal lee precios programados'),
  ('public', 'settings', 'edita configuración'),
  ('public', 'settings', 'personal lee configuración'),
  ('public', 'stock_movements', 'personal lee movimientos'),
  ('public', 'supplier_payments', 'compras lee pagos a proveedores'),
  ('public', 'suppliers', 'agrega proveedores'),
  ('public', 'suppliers', 'cambia proveedores'),
  ('public', 'suppliers', 'personal lee proveedores'),
  ('public', 'suppliers', 'quita proveedores'),
  ('public', 'wholesale_tiers', 'agrega precios por mayor'),
  ('public', 'wholesale_tiers', 'cambia precios por mayor'),
  ('public', 'wholesale_tiers', 'personal lee precios por mayor'),
  ('public', 'wholesale_tiers', 'quita precios por mayor'),
  ('storage', 'objects', 'compras borra fotos de comprobantes'),
  ('storage', 'objects', 'compras cambia fotos de comprobantes'),
  ('storage', 'objects', 'compras sube fotos de comprobantes'),
  ('storage', 'objects', 'compras ve fotos de comprobantes'),
  ('storage', 'objects', 'configuración borra logo'),
  ('storage', 'objects', 'configuración borra íconos'),
  ('storage', 'objects', 'configuración cambia logo'),
  ('storage', 'objects', 'configuración cambia íconos'),
  ('storage', 'objects', 'configuración sube logo'),
  ('storage', 'objects', 'configuración sube íconos'),
  ('storage', 'objects', 'personal ve el logo'),
  ('storage', 'objects', 'personal ve fotos de productos'),
  ('storage', 'objects', 'personal ve íconos de la app'),
  ('storage', 'objects', 'productos borra fotos'),
  ('storage', 'objects', 'productos cambia fotos'),
  ('storage', 'objects', 'productos sube fotos')
) v(s, t, p);

insert into chk_esperado (tipo, extra, nombre)
select 'trigger', t, g from (values
  ('auth.users', 'on_auth_user_created'),
  ('public.admin_secrets', 'admin_secrets_activity'),
  ('public.payments', 'payments_credit_guard'),
  ('public.product_codes', 'product_codes_activity'),
  ('public.product_codes', 'product_codes_guard'),
  ('public.products', 'products_activity'),
  ('public.products', 'products_bulk_guard'),
  ('public.products', 'products_profile_guard'),
  ('public.products', 'products_code_guard'),
  ('public.products', 'products_guard'),
  ('public.products', 'products_permission_guard'),
  ('public.products', 'products_photo_activity'),
  ('public.products', 'products_wholesale_guard'),
  ('public.products', 'products_zz_audit'),
  ('public.profiles', 'profiles_defaults'),
  ('public.profiles', 'profiles_guard'),
  ('public.promotions', 'promotions_activity'),
  ('public.promotions', 'promotions_guard'),
  ('public.sale_items', 'sale_items_cost'),
  ('public.sale_returns', 'sale_returns_credit_guard'),
  ('public.settings', 'settings_activity'),
  ('public.settings', 'settings_appearance_version'),
  ('public.suppliers', 'suppliers_activity'),
  ('public.wholesale_tiers', 'wholesale_tiers_activity'),
  ('public.wholesale_tiers', 'wholesale_tiers_check'),
  ('public.wholesale_tiers', 'wholesale_tiers_guard'),
  ('public.wholesale_tiers', 'wholesale_tiers_no_combo')
) v(t, g);

insert into chk_esperado (tipo, nombre)
select 'bucket', n from (values ('app-icons'), ('branding'), ('products'), ('purchase-docs')) v(n);

-- Lo que hay de verdad en la base.
create temp table chk_real as
select 'tabla' as tipo, c.relname::text as nombre, null::text as extra
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'schema_migrations'
union all
select 'vista', c.relname, null from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
union all
select 'función', p.oid::regprocedure::text, null from pg_proc p where p.pronamespace = 'public'::regnamespace
union all
select 'política', pol.policyname, pol.schemaname || '.' || pol.tablename from pg_policies pol
  where pol.schemaname = 'public'
     or (pol.schemaname = 'storage' and exists (select 1 from chk_esperado e where e.tipo = 'política' and e.nombre = pol.policyname))
union all
select 'trigger', t.tgname, c.relnamespace::regnamespace::text || '.' || c.relname
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace)
    and (c.relnamespace = 'public'::regnamespace or t.tgname in (select nombre from chk_esperado where tipo = 'trigger'))
union all
select 'bucket', b.id, null from storage.buckets b where b.id in ('app-icons', 'branding', 'products', 'purchase-docs');

create temp table chk_problema (problema text, tipo text, nombre text);
insert into chk_problema
select 'falta', e.tipo, coalesce(e.extra || ' · ', '') || e.nombre from chk_esperado e
 where not exists (select 1 from chk_real r where r.tipo = e.tipo and r.nombre = e.nombre and r.extra is not distinct from e.extra);
insert into chk_problema
select 'sin RLS', 'tabla', c.relname from pg_class c
 where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity;
-- anon no toca nada de public; authenticated nunca puede vaciar tablas (TRUNCATE no pasa por RLS) ni ponerles triggers.
insert into chk_problema
select a.grantee::regrole::text || ' tiene ' || lower(a.privilege_type), 'tabla, vista o secuencia', c.relname
  from pg_class c, aclexplode(c.relacl) a
 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'S')
   and (a.grantee = 'anon'::regrole
        or (a.grantee = 'authenticated'::regrole and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')));
-- Los privilegios por defecto de Supabase para public deben estar quitados (0001) para anon y authenticated.
insert into chk_problema
select 'privilegio por defecto para ' || a.grantee::regrole::text,
       case d.defaclobjtype when 'r' then 'tablas' when 'S' then 'secuencias' when 'f' then 'funciones' else d.defaclobjtype::text end,
       pg_get_userbyid(d.defaclrole) || ' · ' || lower(a.privilege_type)
  from pg_default_acl d, aclexplode(d.defaclacl) a
 where d.defaclnamespace = 'public'::regnamespace and d.defaclrole = current_user::regrole
   and a.grantee in ('anon'::regrole, 'authenticated'::regrole);
-- anon no ejecuta ninguna función de public (Postgres da EXECUTE a PUBLIC por defecto: cada migración debe quitarlo; 0028 cerró las de antes).
insert into chk_problema
select 'anon ejecuta', 'función', p.oid::regprocedure::text
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
\if :estricto
insert into chk_problema
select 'no está en db-check.sql', r.tipo, coalesce(r.extra || ' · ', '') || r.nombre from chk_real r
 where not exists (select 1 from chk_esperado e where e.tipo = r.tipo and e.nombre = r.nombre and e.extra is not distinct from r.extra);
\endif

\pset footer off
\echo 'Resumen (esperado / encontrado):'
select e.tipo, count(*) as esperados, count(*) filter (where not exists (
         select 1 from chk_problema p where p.problema = 'falta' and p.tipo = e.tipo
           and p.nombre = coalesce(e.extra || ' · ', '') || e.nombre)) as encontrados
  from chk_esperado e group by e.tipo order by e.tipo;

select to_regclass('public.schema_migrations') is not null as hay_registro \gset
\if :hay_registro
select count(*) as migraciones_anotadas, max(version) as ultima from public.schema_migrations;
\endif

select problema, tipo, nombre from chk_problema order by 1, 2, 3;

do $$
declare n integer := (select count(*) from chk_problema);
begin
  if n > 0 then raise exception 'db-check: % problema(s), ver la lista de arriba', n; end if;
end $$;
\echo 'SIN FALTANTES'
