-- 0030 (bloque 151: granel en la Caja). La venta a granel por monto («S/ 2.00 de queso») y por porción («atado chico»)
-- llega a register_sale con una clave `bulk` por línea y la base recalcula todo con el catálogo, como `sellFromRef` de
-- src/domain/bulk.ts (la caja no manda el total de confianza):
--   {"product_id": …, "quantity": kg, "bulk": {"form": "weight"}}                                   → por peso
--   {"product_id": …, "quantity": kg, "bulk": {"form": "amount", "amount_cents": 200}}              → por monto
--   {"product_id": …, "quantity": kg, "bulk": {"form": "portion", "portion_id": "p1", "count": 2}}   → porciones
-- Por monto: gramos = round(monto × 1000 / precio por kg) y se cobra el monto exacto. Por porción: precio × porciones y
-- gramos × porciones. Respeta las formas permitidas del producto (0029) y su monto mínimo. Sin promoción ni precio por
-- mayor en monto y porción. Si el producto se controla «sin control» (stock_control = none) la línea queda con
-- sale_items.no_stock: vender, anular y devolver no mueven el inventario (pos_move_stock lo respeta).
-- Lo que no manda `bulk` se calcula igual que en 0010.

alter table sale_items add column no_stock boolean not null default false;

-- Cantidad y total de una línea a granel, con las reglas de bulk.ts (formas permitidas, mínimo, redondeo al gramo).
-- Sin dato de granel en el producto = por peso con stock exacto (como la app).
create or replace function pos_bulk_line(p products, p_bulk jsonb, p_qty numeric)
returns table (qty numeric, total_cents integer, fixed boolean, no_stock boolean)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_cfg jsonb := coalesce(p.bulk, '{"by_weight": true, "by_amount": false, "stock_control": "exact", "portions": []}'::jsonb);
  v_form text := p_bulk->>'form';
  v_min integer := coalesce((v_cfg->>'min_amount_cents')::integer, 0);
  v_amount integer;
  v_grams integer;
  v_count integer;
  v_portion jsonb;
begin
  if p.unit is distinct from 'kg' then raise exception '"%" no se vende a granel', p.name; end if;
  fixed := v_form is distinct from 'weight';
  no_stock := coalesce(v_cfg->>'stock_control', 'exact') = 'none';
  if v_form = 'weight' then
    if not coalesce((v_cfg->>'by_weight')::boolean, false) then raise exception '"%" no se vende por peso', p.name; end if;
    qty := round(p_qty, 3);
    if not (qty > 0) then raise exception 'El peso debe ser mayor que cero'; end if;
    total_cents := round(p.price_cents * qty)::integer;
  elsif v_form = 'amount' then
    if not coalesce((v_cfg->>'by_amount')::boolean, false) then raise exception '"%" no se vende por monto', p.name; end if;
    if jsonb_typeof(p_bulk->'amount_cents') is distinct from 'number' or (p_bulk->>'amount_cents')::numeric <> trunc((p_bulk->>'amount_cents')::numeric)
       or (p_bulk->>'amount_cents')::numeric <= 0 then raise exception 'El monto debe ser mayor que cero'; end if;
    v_amount := (p_bulk->>'amount_cents')::integer;
    if not (p.price_cents > 0) then raise exception '"%" no tiene precio por kg', p.name; end if;
    v_grams := round(v_amount::numeric * 1000 / p.price_cents)::integer;
    if v_grams < 1 then raise exception 'No alcanza ni para un gramo de "%"', p.name; end if;
    qty := round(v_grams::numeric / 1000, 3);
    total_cents := v_amount;
  elsif v_form = 'portion' then
    select x into v_portion from jsonb_array_elements(coalesce(v_cfg->'portions', '[]'::jsonb)) x where x->>'id' = p_bulk->>'portion_id' limit 1;
    if v_portion is null then raise exception '"%" no tiene esa porción', p.name; end if;
    v_count := coalesce((p_bulk->>'count')::numeric, 1)::integer;
    if coalesce((p_bulk->>'count')::numeric, 1) <> v_count or v_count < 1 then raise exception 'La cantidad de porciones debe ser un entero desde 1'; end if;
    total_cents := (v_portion->>'price_cents')::integer * v_count;
    qty := round(((v_portion->>'grams')::numeric * v_count) / 1000, 3);
  else
    raise exception 'Forma de venta inválida';
  end if;
  if v_min > 0 and total_cents < v_min then
    raise exception 'El monto mínimo de venta es %', pos_pen(v_min);
  end if;
  return next;
end;
$$;
revoke execute on function pos_bulk_line(products, jsonb, numeric) from public, anon;
grant execute on function pos_bulk_line(products, jsonb, numeric) to authenticated;

-- pos_move_stock (como 0010): anular o devolver una línea sin control de stock no devuelve nada al inventario.
create or replace function pos_move_stock(p_product uuid, p_type movement_type, p_qty numeric, p_sale uuid, p_note text)
returns products
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  v_parts jsonb;
  x jsonb;
begin
  -- Granel sin control de stock (bloque 151): anular o devolver la línea no devuelve nada al inventario.
  if p_sale is not null and p_type in ('return', 'void')
     and exists (select 1 from sale_items where sale_id = p_sale and product_id = p_product and no_stock) then
    select * into p from products where id = p_product;
    return p;
  end if;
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
  v_b record;
  v_qty numeric;
  v_nostock boolean;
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
         false as wholesale,
         (array_agg(l->'bulk') filter (where jsonb_typeof(l->'bulk') = 'object'))[1] as bulk,
         count(*) filter (where jsonb_typeof(l->'bulk') = 'object') as n_bulk,
         false as fixed, false as no_stock
  from jsonb_array_elements(p_lines) with ordinality as t(l, o)
  group by 1;

  v_has_disc := exists (select 1 from pos_lines where discount is not null) or jsonb_typeof(p_sale_discount) = 'object';
  if v_has_disc then v_via_pin := pos_authorize(p_admin_pin, 'Un descuento'); end if;

  -- Bloquea los productos (en orden, para evitar bloqueos cruzados), valida y calcula con el catálogo.
  for r in select * from pos_lines order by product_id loop
    if r.bad_qty or r.qty <= 0 then raise exception 'Cantidad inválida'; end if;
    if r.n > 1 and r.n_disc > 0 then raise exception 'Producto repetido con descuento: júntalo en una sola línea'; end if;
    if r.n_bulk > 0 and r.n > 1 then raise exception 'Producto a granel repetido: júntalo en una sola línea'; end if;
    select * into p from products where id = r.product_id and active for update;
    if not found then raise exception 'Producto no disponible: %', r.product_id; end if;
    if p.unit = 'und' and r.qty <> trunc(r.qty) then raise exception '% se vende por unidades enteras', p.name; end if;
    v_qty := r.qty;
    v_nostock := false;
    update pos_lines set gross = round(p.price_cents * r.qty)::integer, name = p.name, unit_price = p.price_cents, unit = p.unit
    where product_id = r.product_id;
    -- Granel (bloque 151): cantidad y total salen del catálogo; por monto o porción el total es exacto.
    if r.n_bulk > 0 then
      select * into v_b from pos_bulk_line(p, r.bulk, r.qty);
      update pos_lines set qty = v_b.qty, gross = v_b.total_cents, fixed = v_b.fixed, no_stock = v_b.no_stock where product_id = r.product_id;
      v_qty := v_b.qty;
      v_nostock := v_b.no_stock;
    end if;
    -- Un combo (bloque 68) no tiene stock propio: alcanza lo que permiten sus partes. Sin control de stock no se mira.
    if not v_allow_negative and not v_nostock and pos_available(p.id) < v_qty then
      raise exception 'Stock insuficiente de "%" (hay %)', p.name, pos_available(p.id);
    end if;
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
    where pl.discount is null and not pl.fixed and t.min_qty <= pl.qty and t.price_cents < pl.unit_price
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
    if r.no_stock then
      select * into p from products where id = r.product_id;
    else
      p := pos_move_stock(r.product_id, 'sale', -r.qty, v_sale.id, 'Venta #' || v_sale.number);
    end if;
    insert into sale_items (sale_id, line_no, product_id, barcode, name, unit, unit_price_cents, quantity, line_total_cents,
                            discount_kind, discount_value, discount_reason, discount_cents, promotion_id, wholesale, no_stock)
    values (v_sale.id, r.ord, p.id, p.barcode, p.name, p.unit, p.price_cents, r.qty, r.gross,
            case when r.promo_id is not null or r.wholesale then 'amount' else r.discount->>'kind' end,
            case when r.promo_id is not null or r.wholesale then r.disc else (r.discount->>'value')::numeric end,
            coalesce(r.promo_reason, trim(r.discount->>'reason')), r.disc, r.promo_id, r.wholesale, r.no_stock);
  end loop;

  insert into payments (sale_id, method, amount_cents, received_cents, change_cents, reference)
  select v_sale.id, (x->>'method')::payment_method, (x->>'amount_cents')::integer,
         (x->>'received_cents')::integer, (x->>'change_cents')::integer, nullif(trim(coalesce(x->>'reference', '')), '')
  from jsonb_array_elements(p_payments) x;

  return v_sale;
end;
$$;

-- Mismas firmas que antes (los permisos siguen); se repite el cierre para anon por si acaso.
revoke execute on function pos_move_stock(uuid, movement_type, numeric, uuid, text) from public, anon;
revoke execute on function register_sale(jsonb, jsonb, jsonb, jsonb, text) from public, anon;
grant execute on function register_sale(jsonb, jsonb, jsonb, jsonb, text) to authenticated;
