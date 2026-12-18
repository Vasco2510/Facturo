-- Etapa S, bloque 177: «Subir mis datos a la nube». Función de importación de historia, solo para el dueño.
--
-- Por qué hace falta: las funciones de la caja (register_sale, void_sale, return_items…) RECALCULAN todo: precios con la
-- lista de hoy, descuentos, promociones, stock y número de ticket. Para traer la historia del equipo (ventas de hace
-- meses, con sus precios de entonces y su fecha) eso la falsearía y movería el stock otra vez. import_history copia las
-- filas tal como vienen, con sus ids y sus fechas, sin mover stock (cada producto trae el stock que tenía y el kardex se
-- sube como historia) y sin pasar por los topes de fiado (los de antes ya ocurrieron).
--
-- Cómo se usa (src/data/cloudUpload.ts): una llamada por tanda y por tipo, en el orden de las dependencias:
--   suppliers → customers → products → combos → price_changes → promotions → shifts → cash_moves → sales →
--   purchase_docs → movements → supplier_payments → credit_payments → purchase_doc_photos
-- Cada fila lleva su id (uuid del equipo): si ya existe en la nube se SALTA, así repetir la carga no duplica.
-- Los que tienen una clave natural (proveedor por nombre, producto por código, cliente por documento) y ya existen con
-- OTRO id también se saltan y devuelven en `mapped` el id de la nube, para que la app reapunte lo que dependa de ellos.
-- Un error en una fila no frena a las demás: vuelve en `errors` con su id y el mensaje.
--
-- Devuelve {uploaded, skipped, mapped: {idLocal: idNube}, errors: [{id, message}]}. Solo el dueño (rol owner, activo).

-- ───────────────────────── Los topes de fiado no aplican a la historia ─────────────────────────
-- Mismo cuerpo que 0008, más una salida cuando import_history enciende pos.importing dentro de su transacción.

create or replace function payments_credit_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale sales;
  c customers;
  v_balance integer;
begin
  if new.method <> 'fiado' then return new; end if;
  if coalesce(current_setting('pos.importing', true), '') = 'on' then return new; end if;
  select * into v_sale from sales where id = new.sale_id;
  if v_sale.customer_id is null then raise exception 'Para fiar, ingresa el documento del cliente'; end if;
  select * into c from customers where id = v_sale.customer_id for update; -- dos cajas no pasan el tope a la vez
  if nullif(trim(coalesce(c.name, '')), '') is null then raise exception 'Para fiar, escribe el nombre del cliente'; end if;
  if exists (select 1 from payments where sale_id = new.sale_id and method = 'fiado') then raise exception 'Usa una sola línea de fiado'; end if;
  v_balance := pos_credit_balance(c.id);
  if c.credit_limit_cents is not null and v_balance + new.amount_cents > c.credit_limit_cents then
    raise exception 'Pasa el tope de fiado de %: ya debe %', pos_pen(c.credit_limit_cents), pos_pen(greatest(v_balance, 0));
  end if;
  return new;
end;
$$;

create or replace function sale_returns_credit_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_left integer;
begin
  if new.refund_method <> 'fiado' then return new; end if;
  if coalesce(current_setting('pos.importing', true), '') = 'on' then return new; end if;
  v_left := coalesce((select sum(amount_cents) from payments where sale_id = new.sale_id and method = 'fiado'), 0)
          - coalesce((select sum(refund_cents) from sale_returns where sale_id = new.sale_id and refund_method = 'fiado' and id <> new.id), 0);
  if v_left <= 0 then raise exception 'Esta venta no fue fiada: devuelve con otro medio'; end if;
  if new.refund_cents > v_left then raise exception 'Solo se fiaron % en esta venta: devuelve el resto con otro medio', pos_pen(v_left); end if;
  return new;
end;
$$;

-- ───────────────────────── Ayudas internas ─────────────────────────

-- El perfil que se llama así (la historia guarda nombres, no ids), o null.
create or replace function pos_import_user(p_name text) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select id from profiles
  where lower(display_name) = lower(btrim(coalesce(p_name, '')))
  order by (role::text = 'owner') desc, created_at, id
  limit 1
$$;

create or replace function pos_import_ts(p text) returns timestamptz
language sql stable set search_path = public, pg_temp as $$
  select coalesce(nullif(p, '')::timestamptz, now())
$$;

-- Una fila de un tipo. Devuelve {status: 'uploaded' | 'skipped', mapped_to?: uuid}; si algo falla, lanza el error.
create or replace function pos_import_one(p_kind text, x jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_other uuid;
  v_sale uuid;
  v_ret uuid;
  v_customer uuid;
  v_n bigint;
  v_num bigint;
  v_me uuid := auth.uid();
  v_name text;
  l jsonb;
  c jsonb;
  i integer;
  v_type doc_type;
begin
  -- ── Proveedores (clave natural: el nombre) ──
  if p_kind = 'suppliers' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from suppliers where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    v_name := btrim(regexp_replace(coalesce(x->>'name', ''), '\s+', ' ', 'g'));
    select id into v_other from suppliers where lower(regexp_replace(name, '\s+', ' ', 'g')) = lower(v_name);
    if found then return jsonb_build_object('status', 'skipped', 'mapped_to', v_other); end if;
    insert into suppliers (id, name, phone, note, created_at)
    values (v_id, v_name, nullif(btrim(coalesce(x->>'phone', '')), ''), nullif(btrim(coalesce(x->>'note', '')), ''), pos_import_ts(x->>'created_at'));
    return jsonb_build_object('status', 'uploaded');

  -- ── Clientes (clave natural: documento) ──
  elsif p_kind = 'customers' then
    v_type := (x->>'doc_type')::doc_type;
    select id into v_other from customers where doc_type = v_type and doc_number = btrim(x->>'doc_number');
    if found then
      -- Solo se completa lo que falta; lo que ya está en la nube no se pisa.
      update customers set name = coalesce(nullif(btrim(name), ''), nullif(btrim(coalesce(x->>'name', '')), '')),
                           credit_limit_cents = coalesce(credit_limit_cents, (x->>'credit_limit_cents')::integer)
      where id = v_other;
      return jsonb_build_object('status', 'skipped');
    end if;
    insert into customers (doc_type, doc_number, name, credit_limit_cents, created_at)
    values (v_type, btrim(x->>'doc_number'), nullif(btrim(coalesce(x->>'name', '')), ''), (x->>'credit_limit_cents')::integer, pos_import_ts(x->>'created_at'));
    return jsonb_build_object('status', 'uploaded');

  -- ── Productos (clave natural: el código). El stock viaja como el que tenía; el kardex llega aparte. ──
  elsif p_kind = 'products' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from products where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    select id into v_other from (
      select p.id from products p where p.barcode = btrim(x->>'barcode')
      union all
      select c2.product_id from product_codes c2 where c2.code = btrim(x->>'barcode')
    ) q limit 1;
    if found then return jsonb_build_object('status', 'skipped', 'mapped_to', v_other); end if;
    perform set_config('pos.via_movement', 'on', true);
    insert into products (id, barcode, name, price_cents, cost_cents, stock, unit, active, category, plu, min_stock, supplier_id, created_at)
    values (v_id, btrim(x->>'barcode'), btrim(x->>'name'), (x->>'price_cents')::integer, (x->>'cost_cents')::integer,
            round(coalesce((x->>'stock')::numeric, 0), 3), coalesce(x->>'unit', 'und'), coalesce((x->>'active')::boolean, true),
            nullif(btrim(coalesce(x->>'category', '')), ''), nullif(btrim(coalesce(x->>'plu', '')), ''),
            coalesce((x->>'min_stock')::numeric, 0),
            (select s.id from suppliers s where s.id = nullif(x->>'supplier_id', '')::uuid), pos_import_ts(x->>'created_at'));
    perform set_config('pos.via_movement', 'off', true);
    -- Códigos extra: solo los que nadie más usa (máximo 5).
    insert into product_codes (code, product_id)
    select u.c, v_id from (
      select distinct c3 as c from jsonb_array_elements_text(coalesce(x->'alt_barcodes', '[]'::jsonb)) c3
    ) u
    where not exists (select 1 from products p where p.barcode = u.c) and not exists (select 1 from product_codes pc where pc.code = u.c)
    order by u.c limit 5;
    insert into wholesale_tiers (product_id, min_qty, price_cents)
    select v_id, (t->>'min_qty')::numeric, (t->>'price_cents')::integer
    from jsonb_array_elements(coalesce(x->'wholesale', '[]'::jsonb)) t
    order by (t->>'min_qty')::numeric;
    return jsonb_build_object('status', 'uploaded');

  -- ── Combos: van después de todos los productos (sus partes tienen que existir) ──
  elsif p_kind = 'combos' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from combo_items where combo_id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    perform set_combo(v_id, x->'combo');
    return jsonb_build_object('status', 'uploaded');

  -- ── Historial de precios ──
  elsif p_kind = 'price_changes' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from price_changes where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    insert into price_changes (id, product_id, old_price_cents, new_price_cents, user_id, created_at)
    values (v_id, (x->>'product_id')::uuid, (x->>'old_price_cents')::integer, (x->>'new_price_cents')::integer,
            pos_import_user(x->>'user_name'), pos_import_ts(x->>'created_at'));
    return jsonb_build_object('status', 'uploaded');

  -- ── Promociones ──
  elsif p_kind = 'promotions' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from promotions where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    insert into promotions (id, product_id, kind, n, m, price_cents, from_day, to_day, active)
    values (v_id, (x->>'product_id')::uuid, x->>'kind', (x->>'n')::integer, (x->>'m')::integer, (x->>'price_cents')::integer,
            nullif(x->>'from_day', '')::date, nullif(x->>'to_day', '')::date, coalesce((x->>'active')::boolean, true));
    return jsonb_build_object('status', 'uploaded');

  -- ── Turnos de caja ──
  elsif p_kind = 'shifts' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from cash_shifts where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    if nullif(x->>'closed_at', '') is null then
      insert into cash_shifts (id, opened_at, opened_by, opened_by_name, opening_float_cents)
      values (v_id, pos_import_ts(x->>'opened_at'), coalesce(pos_import_user(x->>'opened_by_name'), v_me), coalesce(nullif(x->>'opened_by_name', ''), 'Sin nombre'),
              (x->>'opening_float_cents')::integer);
    else
      insert into cash_shifts (id, opened_at, opened_by, opened_by_name, opening_float_cents, closed_at, closed_by, closed_by_name,
                               counted_cents, expected_cents, difference_cents, sales_count, note, count)
      values (v_id, pos_import_ts(x->>'opened_at'), coalesce(pos_import_user(x->>'opened_by_name'), v_me), coalesce(nullif(x->>'opened_by_name', ''), 'Sin nombre'),
              (x->>'opening_float_cents')::integer, pos_import_ts(x->>'closed_at'), coalesce(pos_import_user(x->>'closed_by_name'), v_me),
              coalesce(nullif(x->>'closed_by_name', ''), 'Sin nombre'), (x->>'counted_cents')::integer, (x->>'expected_cents')::integer,
              (x->>'counted_cents')::integer - (x->>'expected_cents')::integer, coalesce((x->>'sales_count')::integer, 0),
              left(nullif(btrim(coalesce(x->>'note', '')), ''), 200),
              case when jsonb_typeof(x->'count') = 'object' then x->'count' else null end);
    end if;
    return jsonb_build_object('status', 'uploaded');

  -- ── Entradas y salidas de efectivo (el vínculo con un pago a proveedor se pone al subir el pago) ──
  elsif p_kind = 'cash_moves' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from cash_moves where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    v_name := btrim(coalesce(x->>'reason', ''));
    if char_length(v_name) < 3 then v_name := 'Sin motivo'; end if;
    insert into cash_moves (id, shift_id, direction, amount_cents, reason, user_id, user_name, created_at)
    values (v_id, (x->>'shift_id')::uuid, x->>'direction', (x->>'amount_cents')::integer, left(v_name, 120),
            coalesce(pos_import_user(x->>'user_name'), v_me), nullif(x->>'user_name', ''), pos_import_ts(x->>'created_at'));
    return jsonb_build_object('status', 'uploaded');

  -- ── Ventas con sus líneas, pagos y devoluciones: tal como se hicieron ──
  elsif p_kind = 'sales' then
    v_sale := (x->>'id')::uuid;
    if exists (select 1 from sales where id = v_sale) then return jsonb_build_object('status', 'skipped'); end if;
    if jsonb_typeof(x->'customer') = 'object' and nullif(x#>>'{customer,doc_number}', '') is not null then
      v_type := (x#>>'{customer,doc_type}')::doc_type;
      select id into v_customer from customers where doc_type = v_type and doc_number = btrim(x#>>'{customer,doc_number}');
      if not found then
        insert into customers (doc_type, doc_number, name)
        values (v_type, btrim(x#>>'{customer,doc_number}'), nullif(btrim(coalesce(x#>>'{customer,name}', '')), ''))
        returning id into v_customer;
      end if;
    end if;
    v_num := (x->>'number')::bigint;
    -- Con el mismo número ya tomado, la venta recibe uno nuevo y guarda el original (como al unir respaldos).
    if exists (select 1 from sales where number = v_num) then
      v_n := nextval('sale_number_seq');
    else
      v_n := v_num;
    end if;
    insert into sales (id, number, created_at, cashier_id, cashier_name, customer_id, subtotal_cents, tax_cents, total_cents, gross_cents,
                       status, voided_at, voided_by, void_reason, discount_kind, discount_value, discount_reason, discount_cents, discount_by,
                       merged_from_number)
    values (v_sale, v_n, pos_import_ts(x->>'created_at'), coalesce(pos_import_user(x->>'cashier_name'), v_me), coalesce(x->>'cashier_name', ''),
            v_customer, (x->>'subtotal_cents')::integer, (x->>'tax_cents')::integer, (x->>'total_cents')::integer,
            coalesce((x->>'gross_cents')::integer, (x->>'total_cents')::integer),
            coalesce(x->>'status', 'completed')::sale_status,
            case when x->>'status' = 'voided' then pos_import_ts(x->>'voided_at') end,
            case when x->>'status' = 'voided' then coalesce(pos_import_user(x->>'voided_by_name'), v_me) end,
            case when x->>'status' = 'voided' then coalesce(nullif(x->>'void_reason', ''), 'Sin motivo') end,
            x->>'discount_kind', (x->>'discount_value')::numeric, x->>'discount_reason', coalesce((x->>'discount_cents')::integer, 0),
            case when coalesce((x->>'discount_cents')::integer, 0) > 0 then coalesce(pos_import_user(x->>'discount_by_name'), v_me) end,
            case when v_n <> v_num then v_num end);
    i := 0;
    for l in select value from jsonb_array_elements(coalesce(x->'lines', '[]'::jsonb)) loop
      i := i + 1;
      insert into sale_items (sale_id, product_id, barcode, name, unit_price_cents, quantity, line_total_cents, line_no, unit,
                              discount_kind, discount_value, discount_reason, discount_cents, promotion_id, wholesale, unit_cost_cents, combo)
      values (v_sale, (l->>'product_id')::uuid, coalesce(l->>'barcode', ''), coalesce(l->>'name', ''), (l->>'unit_price_cents')::integer,
              (l->>'quantity')::numeric, (l->>'line_total_cents')::integer, i, coalesce(nullif(l->>'unit', ''), 'und'),
              l->>'discount_kind', (l->>'discount_value')::numeric, l->>'discount_reason', coalesce((l->>'discount_cents')::integer, 0),
              (select pr.id from promotions pr where pr.id = nullif(l->>'promotion_id', '')::uuid),
              coalesce((l->>'wholesale')::boolean, false), (l->>'unit_cost_cents')::integer,
              case when jsonb_typeof(l->'combo') = 'array' and jsonb_array_length(l->'combo') > 0 then l->'combo' end);
    end loop;
    insert into payments (sale_id, method, amount_cents, received_cents, change_cents, reference)
    select v_sale, (p->>'method')::payment_method, (p->>'amount_cents')::integer, (p->>'received_cents')::integer,
           (p->>'change_cents')::integer, nullif(btrim(coalesce(p->>'reference', '')), '')
    from jsonb_array_elements(coalesce(x->'payments', '[]'::jsonb)) p
    where (p->>'amount_cents')::integer > 0;
    for l in select value from jsonb_array_elements(coalesce(x->'returns', '[]'::jsonb)) loop
      v_ret := (l->>'id')::uuid;
      insert into sale_returns (id, sale_id, created_at, reason, refund_method, refund_cents, user_id)
      values (v_ret, v_sale, pos_import_ts(l->>'created_at'), coalesce(nullif(l->>'reason', ''), 'Sin motivo'),
              (l->>'refund_method')::payment_method, (l->>'refund_cents')::integer, coalesce(pos_import_user(l->>'user_name'), v_me));
      for c in select value from jsonb_array_elements(coalesce(l->'lines', '[]'::jsonb)) loop
        insert into sale_return_items (return_id, product_id, name, quantity, amount_cents)
        values (v_ret, (c->>'product_id')::uuid, coalesce(c->>'name', ''), (c->>'quantity')::numeric, (c->>'amount_cents')::integer);
      end loop;
    end loop;
    return jsonb_build_object('status', 'uploaded');

  -- ── Comprobantes de compra con sus líneas (la foto sube aparte) ──
  elsif p_kind = 'purchase_docs' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from purchase_docs where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    insert into purchase_docs (id, type, supplier_ruc, supplier_name, supplier_id, number, issued_on, condition, due_on, base_cents, igv_cents,
                               total_cents, lines_include_igv, note, status, created_at, created_by, created_by_name, updated_at,
                               applied_at, applied_by, applied_by_name, receipt_id, voided_at, voided_by, voided_by_name, void_reason)
    values (v_id, x->>'type', coalesce(x->>'supplier_ruc', ''), btrim(regexp_replace(coalesce(x->>'supplier_name', ''), '\s+', ' ', 'g')),
            (select s.id from suppliers s where s.id = nullif(x->>'supplier_id', '')::uuid), coalesce(x->>'number', ''),
            nullif(x->>'issued_on', '')::date, coalesce(x->>'condition', 'contado'), nullif(x->>'due_on', '')::date,
            coalesce((x->>'base_cents')::integer, 0), coalesce((x->>'igv_cents')::integer, 0), coalesce((x->>'total_cents')::integer, 0),
            coalesce((x->>'lines_include_igv')::boolean, false), nullif(btrim(coalesce(x->>'note', '')), ''), coalesce(x->>'status', 'borrador'),
            pos_import_ts(x->>'created_at'), coalesce(pos_import_user(x->>'created_by_name'), v_me), nullif(x->>'created_by_name', ''),
            pos_import_ts(coalesce(x->>'updated_at', x->>'created_at')),
            nullif(x->>'applied_at', '')::timestamptz, case when nullif(x->>'applied_at', '') is not null then coalesce(pos_import_user(x->>'applied_by_name'), v_me) end,
            nullif(x->>'applied_by_name', ''), nullif(x->>'receipt_id', '')::uuid,
            nullif(x->>'voided_at', '')::timestamptz, case when nullif(x->>'voided_at', '') is not null then coalesce(pos_import_user(x->>'voided_by_name'), v_me) end,
            nullif(x->>'voided_by_name', ''), left(nullif(btrim(coalesce(x->>'void_reason', '')), ''), 200));
    i := 0;
    for l in select value from jsonb_array_elements(coalesce(x->'lines', '[]'::jsonb)) loop
      i := i + 1;
      insert into purchase_doc_lines (doc_id, position, product_id, quantity, unit_cost_cents, amount_cents)
      values (v_id, i, (l->>'product_id')::uuid, (l->>'quantity')::numeric, (l->>'unit_cost_cents')::integer, (l->>'amount_cents')::integer);
    end loop;
    return jsonb_build_object('status', 'uploaded');

  -- ── Kardex: historia, sin mover el stock de los productos ──
  elsif p_kind = 'movements' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from stock_movements where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    insert into stock_movements (id, product_id, type, quantity, stock_after, sale_id, note, user_id, created_at, receipt_id, supplier, document,
                                 expires_on, waste_reason, unit_cost_cents, supplier_return_id, return_supplier, return_document, return_reason,
                                 purchase_doc_id)
    values (v_id, (x->>'product_id')::uuid, (x->>'type')::movement_type, round((x->>'quantity')::numeric, 3), round((x->>'stock_after')::numeric, 3),
            nullif(x->>'sale_id', '')::uuid, nullif(btrim(coalesce(x->>'note', '')), ''), pos_import_user(x->>'user_name'), pos_import_ts(x->>'created_at'),
            nullif(x->>'receipt_id', '')::uuid, left(nullif(x->>'supplier', ''), 120), left(nullif(x->>'document', ''), 60),
            nullif(x->>'expires_on', '')::date, nullif(x->>'waste_reason', ''), (x->>'unit_cost_cents')::integer,
            nullif(x->>'supplier_return_id', '')::uuid, nullif(x->>'return_supplier', ''), nullif(x->>'return_document', ''),
            nullif(x->>'return_reason', ''), nullif(x->>'purchase_doc_id', '')::uuid);
    return jsonb_build_object('status', 'uploaded');

  -- ── Pagos a proveedores (y el vínculo con su salida de caja) ──
  elsif p_kind = 'supplier_payments' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from supplier_payments where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    insert into supplier_payments (id, doc_id, created_at, amount_cents, method, reference, note, user_id, user_name, cash_move_id)
    values (v_id, (x->>'doc_id')::uuid, pos_import_ts(x->>'created_at'), (x->>'amount_cents')::integer, (x->>'method')::payment_method,
            left(nullif(btrim(coalesce(x->>'reference', '')), ''), 60), left(nullif(btrim(coalesce(x->>'note', '')), ''), 200),
            coalesce(pos_import_user(x->>'user_name'), v_me), nullif(x->>'user_name', ''),
            (select m.id from cash_moves m where m.id = nullif(x->>'cash_move_id', '')::uuid));
    update cash_moves set supplier_payment_id = v_id where id = nullif(x->>'cash_move_id', '')::uuid and supplier_payment_id is null;
    return jsonb_build_object('status', 'uploaded');

  -- ── Abonos de fiado ──
  elsif p_kind = 'credit_payments' then
    v_id := (x->>'id')::uuid;
    if exists (select 1 from credit_payments where id = v_id) then return jsonb_build_object('status', 'skipped'); end if;
    select id into v_customer from customers where doc_type = (x->>'doc_type')::doc_type and doc_number = btrim(x->>'doc_number');
    if not found then raise exception 'El cliente % % no está en la nube', x->>'doc_type', x->>'doc_number'; end if;
    insert into credit_payments (id, customer_id, created_at, amount_cents, method, reference, note, user_id, user_name)
    values (v_id, v_customer, pos_import_ts(x->>'created_at'), (x->>'amount_cents')::integer, (x->>'method')::payment_method,
            left(nullif(btrim(coalesce(x->>'reference', '')), ''), 60), left(nullif(btrim(coalesce(x->>'note', '')), ''), 200),
            coalesce(pos_import_user(x->>'user_name'), v_me), coalesce(nullif(x->>'user_name', ''), 'Sin nombre'));
    return jsonb_build_object('status', 'uploaded');

  -- ── Foto de un comprobante (el archivo ya está en el bucket purchase-docs) ──
  elsif p_kind = 'purchase_doc_photos' then
    v_id := (x->>'id')::uuid;
    update purchase_docs set photo_path = x->>'photo_path' where id = v_id and photo_path is null;
    if not found then
      if not exists (select 1 from purchase_docs where id = v_id) then raise exception 'El comprobante no está en la nube'; end if;
      return jsonb_build_object('status', 'skipped');
    end if;
    return jsonb_build_object('status', 'uploaded');
  end if;
  raise exception 'Tipo de carga desconocido: %', p_kind;
end;
$$;

-- ───────────────────────── La función que llama la app ─────────────────────────

create or replace function import_history(p_kind text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  x jsonb;
  r jsonb;
  v_up integer := 0;
  v_skip integer := 0;
  v_map jsonb := '{}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_max bigint;
  v_last bigint;
begin
  if not coalesce((select active and role::text = 'owner' from profiles where id = auth.uid()), false) then
    raise exception 'Solo el dueño sube datos a la nube';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'La lista de filas es inválida'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'Como máximo 500 filas por vez'; end if;
  if p_kind not in ('suppliers', 'customers', 'products', 'combos', 'price_changes', 'promotions', 'shifts', 'cash_moves', 'sales',
                    'purchase_docs', 'movements', 'supplier_payments', 'credit_payments', 'purchase_doc_photos') then
    raise exception 'Tipo de carga desconocido: %', p_kind;
  end if;
  perform set_config('pos.importing', 'on', true);
  for x in select value from jsonb_array_elements(p_rows) loop
    begin
      r := pos_import_one(p_kind, x);
      if r->>'status' = 'uploaded' then v_up := v_up + 1; else v_skip := v_skip + 1; end if;
      if r ? 'mapped_to' then v_map := v_map || jsonb_build_object(x->>'id', r->>'mapped_to'); end if;
    exception when others then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('id', coalesce(x->>'id', x->>'doc_number', '?'), 'message', sqlerrm));
    end;
  end loop;
  perform set_config('pos.importing', 'off', true);
  -- Con la historia de ventas, el próximo ticket nuevo sigue después del más alto.
  if p_kind = 'sales' then
    select max(number) into v_max from sales;
    select last_value into v_last from sale_number_seq;
    if v_max is not null and v_max >= v_last then perform setval('sale_number_seq', v_max); end if;
  end if;
  return jsonb_build_object('uploaded', v_up, 'skipped', v_skip, 'mapped', v_map, 'errors', v_errors);
end;
$$;

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke execute on function import_history(text, jsonb), pos_import_one(text, jsonb), pos_import_user(text), pos_import_ts(text) from public, anon;
-- Solo import_history se llama desde la app (y revisa que sea el dueño); las demás son internas.
revoke execute on function pos_import_one(text, jsonb), pos_import_user(text), pos_import_ts(text) from authenticated;
grant execute on function import_history(text, jsonb) to authenticated;
