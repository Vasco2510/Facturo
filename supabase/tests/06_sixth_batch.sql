-- Pruebas de 0007 y 0008 (arqueo, ganancia, vencimientos y fiado). Corre después de 05.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación (admin): costo del agua, para la ganancia ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update products set cost_cents = 90 where barcode = '2000000000077';
reset role;

-- ── Fiado en la caja (cajero) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
do $$ begin
  if exists (select 1 from cash_shifts where closed_at is null) then perform close_shift(0, 'cierre antes de probar'); end if;
end $$;
select open_shift(1000);

create temp table agua as select id from products where barcode = '2000000000077';
create function pg_temp.lines(n integer) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('product_id', (select id from agua), 'quantity', n))
$$;
create function pg_temp.rosa(p_name text default 'Rosa Díaz') returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('doc_type', 'DNI', 'doc_number', '45678912', 'name', p_name))
$$;

select t.fails($$select register_sale(pg_temp.lines(1), '[{"method":"fiado","amount_cents":150}]')$$, 'ingresa el documento');
select t.fails($$select register_sale(pg_temp.lines(1), '[{"method":"fiado","amount_cents":150}]', pg_temp.rosa(null))$$, 'escribe el nombre');
select t.fails($$select register_sale(pg_temp.lines(2), '[{"method":"fiado","amount_cents":100},{"method":"fiado","amount_cents":200}]', pg_temp.rosa())$$, 'una sola línea de fiado');
select t.fails($$select register_sale(pg_temp.lines(1), '[{"method":"fiado","amount_cents":150,"received_cents":200,"change_cents":50}]', pg_temp.rosa())$$, 'Solo el efectivo da vuelto');

create temp table fa as select * from register_sale(pg_temp.lines(2), '[{"method":"fiado","amount_cents":300}]', pg_temp.rosa());
create temp table fb as select * from register_sale(pg_temp.lines(2), '[{"method":"efectivo","amount_cents":100},{"method":"fiado","amount_cents":200}]', pg_temp.rosa());
-- Ya conocida: puede fiar sin volver a escribir el nombre.
create temp table fc as select * from register_sale(pg_temp.lines(1), '[{"method":"fiado","amount_cents":150}]', pg_temp.rosa(null));
create temp table fy as select * from register_sale(pg_temp.lines(1), '[{"method":"yape","amount_cents":150}]', pg_temp.rosa());

select t.eq((select balance_cents from credit_accounts where doc_number = '45678912'), 650::bigint, 'saldo tras tres ventas fiadas');
select t.eq((select charged_cents from credit_accounts where doc_number = '45678912'), 650::bigint, 'fiado acumulado');
select t.eq((select bool_and(si.unit_cost_cents = 90) from sale_items si where si.sale_id in (select id from fa union select id from fb)), true, 'la línea guarda el costo de la venta');

-- Abonos.
select t.fails($$select register_credit_payment('DNI', '45678912', 700, 'efectivo')$$, 'pasa lo que debe (S/ 6.50)');
select t.fails($$select register_credit_payment('DNI', '45678912', 100, 'fiado')$$, 'no se paga con fiado');
select t.fails($$select register_credit_payment('DNI', '45678912', 0, 'efectivo')$$, 'Monto del abono inválido');
select t.fails($$select register_credit_payment('DNI', '11111111', 100, 'efectivo')$$, 'Cliente no encontrado');
select register_credit_payment('DNI', '45678912', 200, 'efectivo');
select register_credit_payment('DNI', '45678912', 100, 'yape', 'op 55', 'pagó su hija');
select t.eq((select balance_cents from credit_accounts where doc_number = '45678912'), 350::bigint, 'saldo tras dos abonos');
select t.eq((select count(*) from credit_statement where doc_number = '45678912'), 5::bigint, 'estado de cuenta: 3 ventas y 2 abonos');
select t.eq((select balance_cents from credit_statement where doc_number = '45678912' order by at desc limit 1), 350::bigint, 'saldo al final del estado de cuenta');
select t.eq((select detail from credit_statement where doc_number = '45678912' order by at desc limit 1), 'Abono (yape op 55) · pagó su hija', 'detalle del abono');

-- El cajero no cambia el tope ni escribe abonos a mano.
select t.fails($$select set_credit_limit('DNI', '45678912', 500)$$, 'Solo un administrador');
select t.fails($$update customers set credit_limit_cents = 0 where doc_number = '45678912'$$, 'permission denied');
select t.fails($$insert into credit_payments (customer_id, amount_cents, method, user_id, user_name) select id, 1, 'efectivo', auth.uid(), 'x' from customers limit 1$$, 'permission denied');

-- Arqueo: fondo 10.00 + efectivo de ventas 1.00 + abono en efectivo 2.00 = 13.00.
select t.fails($$select close_shift(1300, null, '{"1000": 1, "200": 1}')$$, 'no suma lo contado');
select t.fails($$select close_shift(1300, null, '{"300": 1}')$$, 'Denominación desconocida');
select t.fails($$select close_shift(1300, null, '{"1000": 1.5}')$$, 'Cantidad inválida');
create temp table sh as select * from close_shift(1300, null, '{"1000": 1, "200": 1, "100": 1, "50": 0}');
select t.eq((select expected_cents from sh), 1300, 'lo esperado suma el abono en efectivo');
select t.eq((select credit_cash_cents from sh), 200, 'abonos en efectivo del turno');
select t.eq((select count from sh), '{"1000": 1, "200": 1, "100": 1}'::jsonb, 'conteo guardado sin las denominaciones en cero');
select t.eq((select difference_cents from sh), 0, 'cuadra');
reset role;

-- ── Admin: tope, devoluciones y anulación ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select set_credit_limit('DNI', '45678912', -1)$$, 'Tope de fiado inválido');
select t.fails($$select set_credit_limit('DNI', '99999999', 100)$$, 'Cliente no encontrado');
select set_credit_limit('DNI', '45678912', 500);
create temp table fd as select * from register_sale(pg_temp.lines(1), '[{"method":"fiado","amount_cents":150}]', pg_temp.rosa());
select t.fails($$select register_sale(pg_temp.lines(1), '[{"method":"fiado","amount_cents":150}]', pg_temp.rosa())$$, 'Pasa el tope de fiado de S/ 5.00: ya debe S/ 5.00');
select t.eq((select limit_cents from credit_accounts where doc_number = '45678912'), 500, 'tope visible');
select t.eq((select count(*) from activity where kind = 'fiado' and detail = 'Tope de fiado de Rosa Díaz: sin tope → S/ 5.00'), 1::bigint, 'cambio de tope anotado');
select t.eq((select count(*) from activity where kind = 'fiado' and detail = 'Abono de S/ 2.00 (efectivo) de Rosa Díaz; debe S/ 4.50'), 1::bigint, 'abono anotado');

select t.fails($$select return_items((select id from fy), jsonb_build_array(jsonb_build_object('product_id', (select id from agua), 'quantity', 1)), 'botella rota', 'fiado')$$, 'no fue fiada');
select t.fails($$select return_items((select id from fb), jsonb_build_array(jsonb_build_object('product_id', (select id from agua), 'quantity', 2)), 'no la quiso', 'fiado')$$, 'Solo se fiaron S/ 2.00');
select return_items((select id from fa), jsonb_build_array(jsonb_build_object('product_id', (select id from agua), 'quantity', 1)), 'botella rota', 'fiado');
select void_sale((select id from fd), 'error de cobro');
-- 300 + 200 + 150 (la anulada no cuenta) − 150 devuelto − 300 abonado = 200.
select t.eq((select balance_cents from credit_accounts where doc_number = '45678912'), 200::bigint, 'saldo tras devolución y anulación');
select t.eq((select refunded_cents from credit_accounts where doc_number = '45678912'), 150::bigint, 'devuelto del fiado');
select t.eq((select fiado_cents from accounting_daily where day = (now() at time zone 'America/Lima')::date), 650::bigint, 'el contador ve lo fiado del día');

-- Ganancia: la línea usa el costo de la venta aunque luego cambie el costo del producto.
update products set cost_cents = 140 where barcode = '2000000000077';
select t.eq((select cost_cents from report_lines where sale_id = (select id from fa)), 90, 'costo de la venta (1 agua × 0.90 tras la devolución)');
select t.eq((select uses_current_cost from report_lines where sale_id = (select id from fa)), false, 'no usa el costo actual');
select t.eq((select margin_cents from report_profit_daily where day = (now() at time zone 'America/Lima')::date),
            (select net_with_cost_cents - cost_cents from report_profit_daily where day = (now() at time zone 'America/Lima')::date), 'ganancia = vendido con costo − costo');
select t.eq((select net_cents from report_profit_daily where day = (now() at time zone 'America/Lima')::date),
            (select net_with_cost_cents + net_without_cost_cents from report_profit_daily where day = (now() at time zone 'America/Lima')::date), 'lo sin costo va aparte');

-- Vencimientos.
insert into products (barcode, name, price_cents) values ('2000000000992', 'Yogur de prueba 1 L', 650);
create temp table yog as select id from products where barcode = '2000000000992';
select t.fails($$select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from yog), 'quantity', 1, 'expires_on', '2026-02-30')))$$, 'Fecha de vencimiento inválida');
select t.fails($$select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from yog), 'quantity', 1, 'expires_on', 'mañana')))$$, 'Fecha de vencimiento inválida');
select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from yog), 'quantity', 4, 'expires_on', ((now() at time zone 'America/Lima')::date - 2)::text)), 'Lácteos SAC');
select register_receipt(jsonb_build_array(jsonb_build_object('product_id', (select id from yog), 'quantity', 3, 'expires_on', ((now() at time zone 'America/Lima')::date + 10)::text)), 'Lácteos SAC');
select t.eq((select string_agg(status || ' ' || days_left || ' ' || trim_scale(remaining_qty), ', ' order by expires_on) from expiring_lots where product_id = (select id from yog)),
            'vencido -2 4, pronto 10 3', 'dos lotes con fecha');
select add_stock_movement((select id from yog), 'adjustment', -5, 'merma');
select t.eq((select string_agg(status || ' ' || days_left || ' ' || trim_scale(remaining_qty), ', ') from expiring_lots where product_id = (select id from yog)),
            'pronto 10 2', 'con 2 en stock, se supone que lo vencido ya salió');
reset role;

-- El cajero ve lo que debe un cliente y lo que vence, pero no la ganancia.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
select t.eq((select balance_cents from credit_accounts where doc_number = '45678912'), 200::bigint, 'el cajero ve el saldo');
select t.eq((select count(*) from expiring_lots where product_id = (select id from yog)), 1::bigint, 'el cajero ve vencimientos');
select t.eq((select count(*) from report_profit_daily), 0::bigint, 'el cajero no ve la ganancia');
reset role;

