-- 0010: octava tanda. Entradas y salidas de efectivo del turno (bloque 65), devolución a proveedor (66),
-- productos más importantes ABC (67) y combos (68). Mismas reglas que la app (src/domain/cashMoves.ts,
-- supplierReturns.ts, abc.ts, combos.ts).

-- ───────────────────────── Entradas y salidas de efectivo del turno ─────────────────────────

create table cash_moves (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references cash_shifts (id),
  direction text not null check (direction in ('in', 'out')),
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 1000000),
  reason text not null check (char_length(reason) between 3 and 120),
  user_id uuid not null references profiles (id),
  user_name text,
  created_at timestamptz not null default now()
);
create index on cash_moves (shift_id, created_at);
alter table cash_moves enable row level security;
create policy "personal lee entradas y salidas" on cash_moves for select to authenticated using (is_staff());
grant select on cash_moves to authenticated;

alter table cash_shifts add column moves_in_cents integer, add column moves_out_cents integer;

-- Lo que debería haber en la caja de un turno hasta p_to: fondo + ventas en efectivo + abonos de fiado en efectivo
-- − devoluciones en efectivo + entradas − salidas.
create or replace function pos_shift_expected(p_shift cash_shifts, p_to timestamptz)
returns table (expected_cents integer, sales_count integer, credit_cents integer, moves_in_cents integer, moves_out_cents integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c record;
begin
  c := pos_shift_cash(p_shift.opened_at, p_to);
  credit_cents := coalesce((select sum(amount_cents) from credit_payments
                            where method = 'efectivo' and created_at between p_shift.opened_at and p_to), 0);
  select coalesce(sum(amount_cents) filter (where direction = 'in'), 0),
         coalesce(sum(amount_cents) filter (where direction = 'out'), 0)
    into moves_in_cents, moves_out_cents
  from cash_moves where shift_id = p_shift.id and created_at <= p_to;
  expected_cents := p_shift.opening_float_cents + c.cash_in_cents + credit_cents - c.cash_refund_cents
                    + moves_in_cents - moves_out_cents;
  sales_count := c.sales_count;
  return next;
end;
$$;

create or replace function register_cash_move(p_direction text, p_amount_cents integer, p_reason text)
returns cash_moves language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v cash_shifts;
  e record;
  m cash_moves;
  v_reason text := trim(coalesce(p_reason, ''));
  v_at timestamptz := clock_timestamp();
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if p_direction is null or p_direction not in ('in', 'out') then raise exception 'Elige si entra o sale dinero'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 1000000 then raise exception 'Monto inválido'; end if;
  if char_length(v_reason) < 3 then raise exception 'Escribe el motivo'; end if;
  if char_length(v_reason) > 120 then raise exception 'El motivo es muy largo (máx. 120 caracteres)'; end if;
  select * into v from cash_shifts where closed_at is null for update;
  if not found then raise exception 'Abre un turno para registrar efectivo'; end if;
  if p_direction = 'out' then
    e := pos_shift_expected(v, v_at);
    if p_amount_cents > e.expected_cents then
      raise exception 'En la caja debería haber %: no puede salir más', pos_pen(e.expected_cents);
    end if;
  end if;
  insert into cash_moves (shift_id, direction, amount_cents, reason, user_id, user_name, created_at)
  values (v.id, p_direction, p_amount_cents, v_reason, auth.uid(), (select display_name from profiles where id = auth.uid()), v_at)
  returning * into m;
  return m;
end;
$$;

-- Mismo cierre que 0008, ahora con las entradas y salidas del turno.
create or replace function close_shift(p_counted_cents integer, p_note text default null, p_count jsonb default null)
returns cash_shifts language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v cash_shifts;
  e record;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_at timestamptz := clock_timestamp();
  v_count jsonb;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if p_counted_cents is null or p_counted_cents < 0 then raise exception 'Monto contado inválido'; end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  if p_count is not null then
    if jsonb_typeof(p_count) <> 'object' then raise exception 'Conteo inválido'; end if;
    if pos_count_total(p_count) <> p_counted_cents then raise exception 'El conteo por billetes y monedas no suma lo contado'; end if;
    select jsonb_object_agg(key, value) into v_count from jsonb_each(p_count) where (value::text)::integer > 0;
  end if;
  select * into v from cash_shifts where closed_at is null for update;
  if not found then raise exception 'No hay un turno abierto'; end if;
  e := pos_shift_expected(v, v_at);
  if p_counted_cents <> e.expected_cents and char_length(coalesce(v_note, '')) < 3 then
    raise exception 'Hay diferencia: escribe una nota (por ejemplo, qué pasó)';
  end if;
  update cash_shifts set closed_at = v_at, closed_by = auth.uid(),
         closed_by_name = (select display_name from profiles where id = auth.uid()),
         counted_cents = p_counted_cents, expected_cents = e.expected_cents,
         difference_cents = p_counted_cents - e.expected_cents, sales_count = e.sales_count, note = v_note,
         count = v_count, credit_cash_cents = e.credit_cents,
         moves_in_cents = e.moves_in_cents, moves_out_cents = e.moves_out_cents
  where id = v.id returning * into v;
  return v;
end;
$$;

-- ───────────────────────── Combos (bloque 68) ─────────────────────────
-- Un combo es un producto por unidad sin stock propio; al venderse descuenta sus partes.

create table combo_items (
  combo_id uuid not null references products (id) on delete cascade,
  part_id uuid not null references products (id),
  quantity numeric(12, 3) not null check (quantity > 0),
  primary key (combo_id, part_id),
  check (combo_id <> part_id)
);
create index on combo_items (part_id);
alter table combo_items enable row level security;
create policy "personal lee combos" on combo_items for select to authenticated using (is_staff());
grant select on combo_items to authenticated;

alter table sale_items add column combo jsonb;

create or replace function pos_is_combo(p_product uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from combo_items where combo_id = p_product)
$$;

-- Lo que hay para vender: el stock, o para un combo cuántos alcanzan con sus partes.
create or replace function pos_available(p_product uuid) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select case when pos_is_combo(p_product)
    then (select greatest(0, min(floor(round(p.stock / ci.quantity, 3)))) from combo_items ci join products p on p.id = ci.part_id
          where ci.combo_id = p_product)
    else (select stock from products where id = p_product) end
$$;

create view combo_stock with (security_invoker = true) as
select c.id as combo_id, c.name, pos_available(c.id) as available,
       jsonb_agg(jsonb_build_object('product_id', ci.part_id, 'name', p.name, 'quantity', ci.quantity) order by p.name) as items
from products c join combo_items ci on ci.combo_id = c.id join products p on p.id = ci.part_id
group by c.id, c.name;

-- Arma o cambia un combo. p_items: [{product_id, quantity}], vacío para que deje de ser combo. Solo admin.
create or replace function set_combo(p_combo uuid, p_items jsonb)
returns setof combo_items language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c products;
  r record;
  v_n integer;
  v_parent text;
begin
  if not is_admin() then raise exception 'Solo un administrador arma combos'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Lista de partes inválida'; end if;
  select * into c from products where id = p_combo for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if jsonb_array_length(p_items) = 0 then
    delete from combo_items where combo_id = p_combo;
    perform pos_log('producto', format('"%s" dejó de ser combo', c.name));
    return;
  end if;
  if c.unit <> 'und' then raise exception 'Un combo se vende por unidad'; end if;

  drop table if exists pg_temp.combo_plan;
  create temp table combo_plan on commit drop as
  select (x->>'product_id')::uuid as part_id, (x->>'quantity')::numeric as quantity
  from jsonb_array_elements(p_items) x;
  for r in select cp.part_id, cp.quantity, p.id, p.name, p.unit, pos_is_combo(p.id) as is_combo
           from combo_plan cp left join products p on p.id = cp.part_id loop
    if r.id is null then raise exception 'Una parte del combo no existe'; end if;
    if r.part_id = p_combo then raise exception 'Un combo no puede contenerse a sí mismo'; end if;
    if r.is_combo then raise exception '"%" ya es un combo: arma el combo con productos simples', r.name; end if;
    if r.quantity is null or r.quantity <= 0 or r.quantity <> round(r.quantity, 3) then raise exception 'Cantidad inválida de "%"', r.name; end if;
    if r.unit = 'und' and r.quantity <> trunc(r.quantity) then raise exception '"%" se cuenta en unidades enteras', r.name; end if;
  end loop;
  select count(distinct part_id) into v_n from combo_plan;
  if v_n > 6 then raise exception 'Como máximo 6 productos en un combo'; end if;
  select p.name into v_parent from combo_items ci join products p on p.id = ci.combo_id where ci.part_id = p_combo limit 1;
  if found then raise exception 'Este producto es parte del combo "%": no puede ser combo', v_parent; end if;
  if exists (select 1 from wholesale_tiers where product_id = p_combo) then raise exception 'Un combo no lleva precio por mayor'; end if;
  if not pos_is_combo(p_combo) and c.stock <> 0 then
    raise exception '"%" tiene stock propio (%): déjalo en 0 con un ajuste antes de volverlo combo', c.name, trim_scale(c.stock);
  end if;

  delete from combo_items where combo_id = p_combo;
  insert into combo_items (combo_id, part_id, quantity)
  select p_combo, part_id, round(sum(quantity), 3) from combo_plan group by part_id;
  perform pos_log('producto', format('Combo "%s": %s', c.name,
    (select string_agg(format('%s × %s', trim_scale(ci.quantity), p.name), ' + ' order by p.name)
     from combo_items ci join products p on p.id = ci.part_id where ci.combo_id = p_combo)));
  return query select * from combo_items where combo_id = p_combo order by part_id;
end;
$$;

-- Un combo no lleva precio por mayor.
create or replace function wholesale_tiers_no_combo() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if pos_is_combo(new.product_id) then raise exception 'Un combo no lleva precio por mayor'; end if;
  return new;
end;
$$;
create trigger wholesale_tiers_no_combo before insert or update on wholesale_tiers for each row execute function wholesale_tiers_no_combo();

-- Movimientos: un combo solo se vende, se devuelve o se anula, y eso mueve sus partes. Al devolver o anular se usan
-- las partes guardadas en la línea de la venta (por si el combo cambió después).
create or replace function pos_move_stock(p_product uuid, p_type movement_type, p_qty numeric, p_sale uuid, p_note text)
returns products
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  v_parts jsonb;
  x jsonb;
begin
  if pos_is_combo(p_product) then
    if p_type not in ('sale', 'return', 'void') then
      raise exception 'Es un combo: su stock es el de sus partes';
    end if;
    select * into p from products where id = p_product;
    if p_sale is not null and p_type <> 'sale' then
      select combo into v_parts from sale_items where sale_id = p_sale and product_id = p_product and combo is not null limit 1;
    end if;
    if v_parts is null then
      select jsonb_agg(jsonb_build_object('product_id', part_id, 'quantity', quantity) order by part_id) into v_parts
      from combo_items where combo_id = p_product;
    end if;
    for x in select * from jsonb_array_elements(v_parts) loop
      perform pos_move_stock((x->>'product_id')::uuid, p_type, p_qty * (x->>'quantity')::numeric, p_sale,
                             coalesce(p_note, '') || ' · combo ' || p.name);
    end loop;
    return p;
  end if;
  perform set_config('pos.via_movement', 'on', true);
  update products set stock = round(stock + p_qty, 3) where id = p_product returning * into p;
  if not found then raise exception 'Producto no encontrado'; end if;
  insert into stock_movements (product_id, type, quantity, stock_after, sale_id, note, user_id)
  values (p_product, p_type, round(p_qty, 3), p.stock, p_sale, p_note, auth.uid());
  perform set_config('pos.via_movement', 'off', true);
  return p;
end;
$$;

-- La línea guarda el costo del momento; para un combo, sus partes y la suma de sus costos (si todas tienen costo).
create or replace function sale_items_cost() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if pos_is_combo(new.product_id) then
    if new.combo is null then
      select jsonb_agg(jsonb_build_object('product_id', part_id, 'quantity', quantity) order by part_id) into new.combo
      from combo_items where combo_id = new.product_id;
    end if;
    if new.unit_cost_cents is null then
      select case when bool_and(p.cost_cents is not null) then round(sum(p.cost_cents * ci.quantity))::integer end
        into new.unit_cost_cents
      from combo_items ci join products p on p.id = ci.part_id where ci.combo_id = new.product_id;
    end if;
  elsif new.unit_cost_cents is null then
    select cost_cents into new.unit_cost_cents from products where id = new.product_id;
  end if;
  return new;
end;
$$;

-- Venta (como 0006), con el stock de un combo contado por sus partes.
create or replace function register_sale(
  p_lines jsonb,
  p_payments jsonb,
  p_customer jsonb default null,
  p_sale_discount jsonb default null,
  p_admin_pin text default null
) returns sales
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale sales;
  v_customer_id uuid;
  v_gross integer := 0;
  v_line_disc integer := 0;
  v_sale_disc integer := 0;
  v_total integer;
  v_paid integer;
  v_sub integer;
  v_via_pin boolean := false;
  v_has_disc boolean;
  v_allow_negative boolean;
  v_doc text;
  v_num text;
  v_name text;
  r record;
  p products;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'El carrito está vacío'; end if;
  if jsonb_typeof(p_payments) is distinct from 'array' or jsonb_array_length(p_payments) = 0 then raise exception 'Falta el medio de pago'; end if;
  select allow_negative_stock into v_allow_negative from settings;

  -- Junta líneas repetidas, en el orden en que aparecieron por primera vez.
  drop table if exists pg_temp.pos_lines;
  create temp table pos_lines on commit drop as
  select (l->>'product_id')::uuid as product_id,
         round(sum((l->>'quantity')::numeric), 3) as qty,
         min(o) as ord,
         count(*) as n,
         -- Un descuento que dice venir de una promoción no se acepta de la caja: se recalcula abajo.
         (array_agg(l->'discount') filter (where jsonb_typeof(l->'discount') = 'object' and not (l->'discount' ? 'promotionId' or l->'discount' ? 'promotion_id')))[1] as discount,
         count(*) filter (where jsonb_typeof(l->'discount') = 'object' and not (l->'discount' ? 'promotionId' or l->'discount' ? 'promotion_id')) as n_disc,
         bool_or((l->>'quantity')::numeric <= 0) as bad_qty,
         0::integer as gross, 0::integer as disc, ''::text as name,
         0::integer as unit_price, ''::text as unit, null::uuid as promo_id, null::text as promo_reason,
         false as wholesale
  from jsonb_array_elements(p_lines) with ordinality as t(l, o)
  group by 1;

  v_has_disc := exists (select 1 from pos_lines where discount is not null) or jsonb_typeof(p_sale_discount) = 'object';
  if v_has_disc then v_via_pin := pos_authorize(p_admin_pin, 'Un descuento'); end if;

  -- Bloquea los productos (en orden, para evitar bloqueos cruzados), valida y calcula con el catálogo.
  for r in select * from pos_lines order by product_id loop
    if r.bad_qty or r.qty <= 0 then raise exception 'Cantidad inválida'; end if;
    if r.n > 1 and r.n_disc > 0 then raise exception 'Producto repetido con descuento: júntalo en una sola línea'; end if;
    select * into p from products where id = r.product_id and active for update;
    if not found then raise exception 'Producto no disponible: %', r.product_id; end if;
    if p.unit = 'und' and r.qty <> trunc(r.qty) then raise exception '% se vende por unidades enteras', p.name; end if;
    -- Un combo (bloque 68) no tiene stock propio: alcanza lo que permiten sus partes.
    if not v_allow_negative and pos_available(p.id) < r.qty then
      raise exception 'Stock insuficiente de "%" (hay %)', p.name, pos_available(p.id);
    end if;
    update pos_lines set gross = round(p.price_cents * r.qty)::integer, name = p.name, unit_price = p.price_cents, unit = p.unit
    where product_id = r.product_id;
  end loop;
  for r in select * from pos_lines where discount is not null loop
    begin
      update pos_lines set disc = pos_discount_cents(r.discount, r.gross) where product_id = r.product_id;
    exception when raise_exception then
      raise exception '%: %', r.name, sqlerrm;
    end;
  end loop;

  -- Promociones vigentes hoy (Lima) donde no hay descuento manual; no piden PIN y no se suman.
  update pos_lines l set disc = b.cents, promo_id = b.id, promo_reason = 'Promo: ' || pos_promotion_label(b.kind, b.n, b.m, b.price_cents)
  from (
    select distinct on (pl.product_id) pl.product_id, pr.id, pr.kind, pr.n, pr.m, pr.price_cents,
           pos_promotion_cents(pr.kind, pr.n, pr.m, pr.price_cents, pl.qty, pl.unit_price) as cents
    from pos_lines pl join promotions pr on pr.product_id = pl.product_id
    where pl.discount is null and pl.unit = 'und' and pr.active
      and (pr.from_day is null or pr.from_day <= (now() at time zone 'America/Lima')::date)
      and (pr.to_day is null or (now() at time zone 'America/Lima')::date <= pr.to_day)
    order by pl.product_id, pos_promotion_cents(pr.kind, pr.n, pr.m, pr.price_cents, pl.qty, pl.unit_price) desc, pr.created_at, pr.id
  ) b
  where l.product_id = b.product_id and b.cents > 0;

  -- Precio por mayor (bloque 54): el escalón más alto alcanzado. Gana solo si ahorra más que la promoción
  -- (nunca se suman) y no se aplica donde hay descuento manual. Como la app (src/domain/wholesale.ts).
  update pos_lines l set disc = w.cents, promo_id = null, wholesale = true,
         promo_reason = 'Por mayor: ' || case when l.unit = 'kg'
                          then format('desde %s kg a %s el kg', trim_scale(w.min_qty), pos_pen(w.price_cents))
                          else format('desde %s a %s c/u', trim_scale(w.min_qty), pos_pen(w.price_cents)) end
  from (
    select distinct on (pl.product_id) pl.product_id, t.min_qty, t.price_cents,
           round((pl.unit_price - t.price_cents) * pl.qty)::integer as cents
    from pos_lines pl join wholesale_tiers t on t.product_id = pl.product_id
    where pl.discount is null and t.min_qty <= pl.qty and t.price_cents < pl.unit_price
    order by pl.product_id, t.min_qty desc
  ) w
  where l.product_id = w.product_id and w.cents > l.disc;

  select coalesce(sum(gross), 0), coalesce(sum(disc), 0) into v_gross, v_line_disc from pos_lines;
  if jsonb_typeof(p_sale_discount) = 'object' then
    begin
      v_sale_disc := pos_discount_cents(p_sale_discount, v_gross - v_line_disc);
    exception when raise_exception then
      raise exception 'Descuento a la venta: %', sqlerrm;
    end;
  end if;
  v_total := v_gross - v_line_disc - v_sale_disc;

  -- Cliente: mismas reglas que src/domain/customer.ts.
  if jsonb_typeof(p_customer) = 'object' then
    v_doc := p_customer->>'doc_type';
    v_num := trim(coalesce(p_customer->>'doc_number', ''));
    v_name := nullif(trim(coalesce(p_customer->>'name', '')), '');
    if v_doc = 'DNI' and v_num !~ '^\d{8}$' then raise exception 'El DNI debe tener 8 dígitos';
    elsif v_doc = 'CE' and v_num !~ '^[A-Za-z0-9]{6,12}$' then raise exception 'El carné de extranjería debe tener de 6 a 12 caracteres';
    elsif v_doc = 'RUC' and not pos_valid_ruc(v_num) then raise exception 'RUC inválido (11 dígitos, empieza en 10, 15, 17 o 20)';
    elsif v_doc not in ('DNI', 'CE', 'RUC') or v_doc is null then raise exception 'Tipo de documento inválido';
    end if;
    if v_total > 70000 and v_name is null then raise exception 'Ventas mayores a S/ 700.00 requieren el nombre del cliente'; end if;
    insert into customers (doc_type, doc_number, name) values (v_doc::doc_type, v_num, v_name)
    on conflict (doc_type, doc_number) do update set name = coalesce(excluded.name, customers.name)
    returning id into v_customer_id;
  elsif v_total > 70000 then
    raise exception 'Ventas mayores a S/ 700.00 requieren documento y nombre del cliente';
  end if;

  -- Pagos: montos positivos, a lo más una línea de efectivo, vuelto solo en efectivo, suma exacta.
  if exists (select 1 from jsonb_array_elements(p_payments) x where coalesce((x->>'amount_cents')::integer, 0) <= 0) then raise exception 'Monto de pago inválido'; end if;
  if (select count(*) from jsonb_array_elements(p_payments) x where x->>'method' = 'efectivo') > 1 then raise exception 'Usa una sola línea de efectivo'; end if;
  if exists (select 1 from jsonb_array_elements(p_payments) x where x->>'method' <> 'efectivo' and (x ? 'received_cents' or x ? 'change_cents') and coalesce((x->>'change_cents')::integer, 0) <> 0) then raise exception 'Solo el efectivo da vuelto'; end if;
  if exists (select 1 from jsonb_array_elements(p_payments) x where x->>'method' = 'efectivo' and x ? 'received_cents' and (x->>'received_cents')::integer - (x->>'amount_cents')::integer <> coalesce((x->>'change_cents')::integer, 0)) then raise exception 'El vuelto no cuadra con lo recibido'; end if;
  select sum((x->>'amount_cents')::integer) into v_paid from jsonb_array_elements(p_payments) x;
  if v_paid <> v_total then raise exception 'Los pagos no cubren el total exacto'; end if;

  v_sub := round(v_total / 1.18)::integer;
  insert into sales (cashier_id, cashier_name, customer_id, gross_cents, subtotal_cents, tax_cents, total_cents,
                     discount_kind, discount_value, discount_reason, discount_cents, discount_by, discount_via_pin)
  select auth.uid(), (select display_name from profiles where id = auth.uid()), v_customer_id, v_gross, v_sub, v_total - v_sub, v_total,
         p_sale_discount->>'kind', (p_sale_discount->>'value')::numeric, trim(p_sale_discount->>'reason'), v_sale_disc,
         case when v_has_disc then auth.uid() end, v_via_pin
  returning * into v_sale;

  for r in select * from pos_lines order by ord loop
    p := pos_move_stock(r.product_id, 'sale', -r.qty, v_sale.id, 'Venta #' || v_sale.number);
    insert into sale_items (sale_id, line_no, product_id, barcode, name, unit, unit_price_cents, quantity, line_total_cents,
                            discount_kind, discount_value, discount_reason, discount_cents, promotion_id, wholesale)
    values (v_sale.id, r.ord, p.id, p.barcode, p.name, p.unit, p.price_cents, r.qty, r.gross,
            case when r.promo_id is not null or r.wholesale then 'amount' else r.discount->>'kind' end,
            case when r.promo_id is not null or r.wholesale then r.disc else (r.discount->>'value')::numeric end,
            coalesce(r.promo_reason, trim(r.discount->>'reason')), r.disc, r.promo_id, r.wholesale);
  end loop;

  insert into payments (sale_id, method, amount_cents, received_cents, change_cents, reference)
  select v_sale.id, (x->>'method')::payment_method, (x->>'amount_cents')::integer,
         (x->>'received_cents')::integer, (x->>'change_cents')::integer, nullif(trim(coalesce(x->>'reference', '')), '')
  from jsonb_array_elements(p_payments) x;

  return v_sale;
end;
$$;
-- ───────────────────────── Devolución a proveedor (bloque 66) ─────────────────────────
-- Sale stock como ajuste negativo con los datos de la devolución. Una devolución agrupa sus líneas por supplier_return_id.

alter table stock_movements
  add column supplier_return_id uuid,
  add column return_supplier text,
  add column return_document text,
  add column return_reason text check (return_reason in ('vencido', 'fallado', 'otro')),
  add constraint stock_movements_supplier_return_check check (
    supplier_return_id is null
    or (type = 'adjustment' and quantity < 0 and return_reason is not null and char_length(return_supplier) between 2 and 80));
create index on stock_movements (supplier_return_id) where supplier_return_id is not null;

create or replace function pos_return_label(p_reason text) returns text language sql immutable as $$
  select case p_reason when 'vencido' then 'Vencido' when 'fallado' then 'Fallado o dañado' when 'otro' then 'Otro' end
$$;

-- p_lines: [{product_id, quantity}]. Solo admin. Nunca deja el stock en negativo, aunque la tienda lo permita al vender.
create or replace function return_to_supplier(p_supplier text, p_lines jsonb, p_reason text, p_document text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid := gen_random_uuid();
  v_supplier text := trim(coalesce(p_supplier, ''));
  v_doc text := nullif(trim(coalesce(p_document, '')), '');
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_text text;
  r record;
  p products;
begin
  if not is_admin() then raise exception 'Solo un administrador registra devoluciones a proveedor'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Escanea lo que se devuelve'; end if;
  if char_length(v_supplier) < 2 then raise exception 'Escribe a qué proveedor se devuelve'; end if;
  if char_length(v_supplier) > 80 then raise exception 'El nombre del proveedor es muy largo'; end if;
  if char_length(coalesce(v_doc, '')) > 40 then raise exception 'El documento es muy largo (máx. 40 caracteres)'; end if;
  if p_reason is null or p_reason not in ('vencido', 'fallado', 'otro') then raise exception 'Elige el motivo de la devolución'; end if;
  if p_reason = 'otro' and char_length(coalesce(v_note, '')) < 3 then raise exception 'Con "Otro", escribe qué pasó'; end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  v_text := concat_ws(' · ', 'Devolución a proveedor', v_supplier, 'doc. ' || v_doc, lower(pos_return_label(p_reason)), v_note);

  for r in select (x->>'product_id')::uuid as product_id, sum((x->>'quantity')::numeric) as qty,
                  bool_or((x->>'quantity')::numeric is null or (x->>'quantity')::numeric <= 0
                          or (x->>'quantity')::numeric <> round((x->>'quantity')::numeric, 3)) as bad
           from jsonb_array_elements(p_lines) x group by 1 order by 1 loop
    select * into p from products where id = r.product_id for update;
    if not found then raise exception 'Producto no encontrado'; end if;
    if pos_is_combo(p.id) then raise exception 'Es un combo: su stock es el de sus partes'; end if;
    if r.bad then raise exception 'Cantidad inválida de %', p.name; end if;
    if p.unit = 'und' and r.qty <> trunc(r.qty) then raise exception '% se cuenta en unidades enteras', p.name; end if;
    if r.qty > p.stock then raise exception 'Solo hay % de % en el sistema', trim_scale(p.stock), p.name; end if;
    perform set_config('pos.via_movement', 'on', true);
    update products set stock = round(stock - r.qty, 3) where id = p.id returning * into p;
    insert into stock_movements (product_id, type, quantity, stock_after, note, user_id, unit_cost_cents,
                                 supplier_return_id, return_supplier, return_document, return_reason)
    values (p.id, 'adjustment', -round(r.qty, 3), p.stock, v_text, auth.uid(), p.cost_cents, v_id, v_supplier, v_doc, p_reason);
    perform set_config('pos.via_movement', 'off', true);
  end loop;
  perform pos_log('producto', v_text);
  return v_id;
end;
$$;

-- Una fila por devolución. Solo admin (lleva costos).
create view supplier_returns with (security_invoker = true) as
select m.supplier_return_id as id,
       min(m.created_at) as created_at,
       (min(m.created_at) at time zone 'America/Lima')::date as day,
       min(m.return_supplier) as supplier, min(m.return_document) as document,
       min(m.return_reason) as reason, pos_return_label(min(m.return_reason)) as reason_label,
       count(*) as lines,
       coalesce(sum(round(-m.quantity * m.unit_cost_cents)), 0)::bigint as cost_cents,
       count(*) filter (where m.unit_cost_cents is null) as without_cost
from stock_movements m
where m.supplier_return_id is not null and is_admin()
group by m.supplier_return_id;

-- ───────────────────────── Productos más importantes, ABC (bloque 67) ─────────────────────────
-- Por venta neta del período (Lima). A: lo acumulado ANTES del producto es < 80 %; B: < 95 %; C: el resto.
-- El primero siempre es A; neto en cero o negativo es C. Solo admin (usa report_lines).

create or replace function report_abc(p_from date, p_to date)
returns table (product_id uuid, name text, category text, net_cents bigint, margin_cents bigint,
               share_pct numeric, cumulative_pct numeric, cls text)
language sql stable security invoker set search_path = public, pg_temp as $$
  with by_product as (
    select l.product_id, min(l.name) as name, min(l.category) as category,
           sum(l.net_cents)::bigint as net_cents,
           case when bool_and(l.cost_cents is not null) then (sum(l.net_cents) - sum(l.cost_cents))::bigint end as margin_cents
    from report_lines l where l.day between p_from and p_to
    group by l.product_id
  ), ordered as (
    select b.*, greatest(b.net_cents, 0) as pos_net,
           sum(greatest(b.net_cents, 0)) over () as total,
           coalesce(sum(greatest(b.net_cents, 0)) over (order by b.net_cents desc, b.name rows between unbounded preceding and 1 preceding), 0) as before_cents,
           row_number() over (order by b.net_cents desc, b.name) as rn
    from by_product b
  )
  select o.product_id, o.name, o.category, o.net_cents, o.margin_cents,
         case when o.total > 0 then round(o.pos_net * 100.0 / o.total, 1) else 0 end,
         case when o.total > 0 then round((o.before_cents + o.pos_net) * 100.0 / o.total, 1) else 0 end,
         case when o.pos_net <= 0 then 'C'
              when o.before_cents * 100.0 / o.total < 80 then 'A'
              when o.before_cents * 100.0 / o.total < 95 then 'B'
              else 'C' end
  from ordered o order by o.rn
$$;

-- ───────────────────────── Permisos ─────────────────────────

revoke execute on function pos_shift_expected(cash_shifts, timestamptz) from public, anon, authenticated;
revoke execute on function pos_is_combo(uuid), pos_available(uuid) from public, anon;
grant execute on function pos_is_combo(uuid), pos_available(uuid) to authenticated;
revoke execute on function register_cash_move(text, integer, text), set_combo(uuid, jsonb),
  return_to_supplier(text, jsonb, text, text, text), report_abc(date, date) from public, anon;
grant execute on function register_cash_move(text, integer, text), set_combo(uuid, jsonb),
  return_to_supplier(text, jsonb, text, text, text), report_abc(date, date) to authenticated;
grant select on combo_stock, supplier_returns to authenticated;
