-- Quinta tanda (bloques 50 a 53): proveedores, precios por mayor y el resumen para el contador.
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.
-- El guardado por partes (bloque 53) es solo del navegador: en la nube cada venta ya es su propia fila.

-- ───────────────────────── Proveedores (bloque 51) ─────────────────────────

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60 and name = trim(name)),
  phone text check (char_length(phone) <= 40),
  note text check (char_length(note) <= 120),
  created_at timestamptz not null default now()
);
-- Dos proveedores no pueden llamarse igual (sin importar mayúsculas ni espacios de más).
create unique index suppliers_name_key on suppliers (lower(regexp_replace(name, '\s+', ' ', 'g')));

-- Proveedor habitual del producto. Al borrar el proveedor, el producto queda sin proveedor.
alter table products add column supplier_id uuid references suppliers (id) on delete set null;
create index on products (supplier_id) where supplier_id is not null;

create or replace function suppliers_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then perform pos_log('producto', format('Agregó el proveedor %s', new.name));
  elsif tg_op = 'DELETE' then perform pos_log('producto', format('Quitó el proveedor %s', old.name));
  elsif new.name <> old.name then perform pos_log('producto', format('Proveedor "%s" → "%s"', old.name, new.name));
  end if;
  return null;
end;
$$;
create trigger suppliers_activity after insert or update or delete on suppliers for each row execute function suppliers_activity();

-- La bitácora de productos (de 0005) ahora anota también el proveedor habitual.
create or replace function products_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare parts text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform pos_log('producto', format('Creó %s (código %s, %s)', new.name, new.barcode, pos_pen(new.price_cents)));
    return null;
  end if;
  if new.name is distinct from old.name then parts := parts || format('nombre "%s" → "%s"', old.name, new.name); end if;
  if new.barcode is distinct from old.barcode then parts := parts || format('código %s → %s', old.barcode, new.barcode); end if;
  if new.category is distinct from old.category then parts := parts || format('categoría: %s', coalesce(new.category, 'ninguna')); end if;
  if new.cost_cents is distinct from old.cost_cents then parts := parts || format('costo: %s', coalesce(pos_pen(new.cost_cents), 'sin costo')); end if;
  if new.unit is distinct from old.unit then parts := parts || format('unidad: %s', new.unit); end if;
  if new.plu is distinct from old.plu then parts := parts || format('PLU: %s', coalesce(new.plu, 'ninguno')); end if;
  if new.min_stock is distinct from old.min_stock then parts := parts || format('stock mínimo: %s', new.min_stock::text); end if;
  if new.supplier_id is distinct from old.supplier_id then
    parts := parts || format('proveedor habitual: %s', coalesce((select name from suppliers where id = new.supplier_id), 'ninguno'));
  end if;
  if new.active is distinct from old.active then parts := parts || case when new.active then 'reactivado' else 'desactivado' end; end if;
  if cardinality(parts) > 0 then perform pos_log('producto', new.name || ': ' || array_to_string(parts, ' · ')); end if;
  return null;
end;
$$;

-- ───────────────────────── Precios por mayor (bloque 52) ─────────────────────────
-- Hasta 3 escalones por producto: desde cierta cantidad cada unidad (o kg) cuesta menos. IGV incluido.
-- Mismas reglas que cleanTiers en src/domain/wholesale.ts.

create table wholesale_tiers (
  product_id uuid not null references products (id) on delete cascade,
  min_qty numeric(12, 3) not null check (min_qty > 0),
  price_cents integer not null check (price_cents > 0),
  primary key (product_id, min_qty)
);

create or replace function wholesale_tiers_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare p products;
begin
  select * into p from products where id = new.product_id for update;
  if p.unit = 'und' and (new.min_qty <> trunc(new.min_qty) or new.min_qty < 2) then
    raise exception 'La cantidad del precio por mayor debe ser un entero desde 2';
  end if;
  if new.price_cents >= p.price_cents then
    raise exception 'El precio por mayor desde % debe ser menor que el precio normal', trim_scale(new.min_qty);
  end if;
  return new;
end;
$$;
create trigger wholesale_tiers_guard before insert or update on wholesale_tiers for each row execute function wholesale_tiers_guard();

-- Después de cada cambio: como máximo 3 y cada escalón más barato que el anterior.
-- (Para reemplazarlos: borrar y volver a insertar de menor a mayor cantidad.)
create or replace function wholesale_tiers_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from wholesale_tiers where product_id = new.product_id) > 3 then
    raise exception 'Como máximo 3 precios por mayor';
  end if;
  if exists (
    select 1 from (
      select price_cents, lag(price_cents) over (order by min_qty) as prev from wholesale_tiers where product_id = new.product_id
    ) x where x.prev is not null and x.price_cents >= x.prev
  ) then
    raise exception 'Cada precio por mayor debe ser menor que el anterior';
  end if;
  return null;
end;
$$;
create trigger wholesale_tiers_check after insert or update on wholesale_tiers for each row execute function wholesale_tiers_check();

-- Si baja el precio normal o cambia la unidad, los precios por mayor tienen que seguir valiendo.
create or replace function products_wholesale_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from wholesale_tiers where product_id = new.id and price_cents >= new.price_cents) then
    raise exception 'Hay precios por mayor de "%" que no serían menores que el nuevo precio: cámbialos primero', new.name;
  end if;
  if new.unit = 'und' and exists (select 1 from wholesale_tiers where product_id = new.id and (min_qty <> trunc(min_qty) or min_qty < 2)) then
    raise exception 'Los precios por mayor de "%" están en kg: cámbialos primero', new.name;
  end if;
  return new;
end;
$$;
create trigger products_wholesale_guard before update of price_cents, unit on products for each row execute function products_wholesale_guard();

create or replace function wholesale_tiers_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text; v_unit text;
begin
  select name, unit into v_name, v_unit from products where id = coalesce(new.product_id, old.product_id);
  if tg_op = 'DELETE' then
    perform pos_log('producto', format('%s: quitó el precio por mayor desde %s', v_name, trim_scale(old.min_qty)));
  else
    perform pos_log('producto', format('%s: por mayor desde %s%s a %s', v_name, trim_scale(new.min_qty),
                                        case when v_unit = 'kg' then ' kg' else '' end, pos_pen(new.price_cents)));
  end if;
  return null;
end;
$$;
create trigger wholesale_tiers_activity after insert or update or delete on wholesale_tiers for each row execute function wholesale_tiers_activity();

-- Las líneas vendidas con precio por mayor quedan marcadas (no son descuentos manuales ni promociones).
alter table sale_items add column wholesale boolean not null default false;

-- register_sale de 0004 más el precio por mayor (cambios marcados con "Precio por mayor" y "wholesale").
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
    if not v_allow_negative and p.stock < r.qty then raise exception 'Stock insuficiente de "%" (hay %)', p.name, p.stock; end if;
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

-- La bitácora (de 0005) ya no cuenta el precio por mayor como descuento manual.
create or replace view activity with (security_invoker = true) as
with entries as (
  select c.created_at as at, c.user_id, 'precio'::text as kind,
         format('%s: %s → %s', p.name, pos_pen(c.old_price_cents), pos_pen(c.new_price_cents)) as detail
  from price_changes c join products p on p.id = c.product_id
  union all
  select m.created_at, m.user_id, 'stock',
         format('%s %s%s de %s (queda %s)%s', case m.type when 'purchase' then 'Ingreso' else 'Ajuste' end,
                case when m.quantity > 0 then '+' else '' end, trim_scale(m.quantity), p.name, trim_scale(m.stock_after),
                coalesce(' · ' || m.note, ''))
  from stock_movements m join products p on p.id = m.product_id
  where m.type in ('purchase', 'adjustment')
  union all
  select s.voided_at, s.voided_by, 'anulacion', format('Venta #%s por %s · %s', s.number, pos_pen(s.total_cents), s.void_reason)
  from sales s where s.status = 'voided'
  union all
  select r.created_at, r.user_id, 'devolucion',
         format('Venta #%s: %s · reembolso %s (%s) · %s', s.number,
                (select string_agg(format('%s × %s', trim_scale(i.quantity), i.name), ', ') from sale_return_items i where i.return_id = r.id),
                pos_pen(r.refund_cents), r.refund_method, r.reason)
  from sale_returns r join sales s on s.id = r.sale_id
  union all
  select s.created_at, coalesce(s.discount_by, s.cashier_id), 'descuento',
         format('Venta #%s, %s: −%s · %s', s.number, i.name, pos_pen(i.discount_cents), i.discount_reason)
  from sale_items i join sales s on s.id = i.sale_id
  where i.discount_cents > 0 and i.promotion_id is null and not i.wholesale
  union all
  select s.created_at, coalesce(s.discount_by, s.cashier_id), 'descuento',
         format('Venta #%s, a toda la venta: −%s · %s', s.number, pos_pen(s.discount_cents), s.discount_reason)
  from sales s where s.discount_cents > 0
  union all
  select pr.created_at, pr.created_by, 'promocion', format('Creó "%s" para %s', pos_promo_label(pr), p.name)
  from promotions pr join products p on p.id = pr.product_id
  union all
  select sh.opened_at, sh.opened_by, 'turno', format('Abrió turno con fondo %s', pos_pen(sh.opening_float_cents))
  from cash_shifts sh
  union all
  select sh.closed_at, sh.closed_by, 'turno',
         format('Cerró turno: contó %s, esperado %s (%s)%s', pos_pen(sh.counted_cents), pos_pen(sh.expected_cents),
                case when sh.difference_cents = 0 then 'cuadra'
                     when sh.difference_cents > 0 then 'sobra ' || pos_pen(sh.difference_cents)
                     else 'falta ' || pos_pen(-sh.difference_cents) end,
                coalesce(' · ' || sh.note, ''))
  from cash_shifts sh where sh.closed_at is not null
  union all
  select a.at, a.user_id, a.kind, a.detail from activity_log a
)
select e.at, e.user_id, coalesce(pf.display_name, 'Sistema') as user_name, e.kind, e.detail
from entries e left join profiles pf on pf.id = e.user_id
where is_admin();

-- ───────────────────────── Resumen para el contador (bloque 50) ─────────────────────────
-- Una fila por día de Lima, como src/domain/accounting.ts: las ventas cuentan el día en que se hicieron
-- (las anuladas aparte), las devoluciones el día en que se hicieron (solo de ventas vigentes) y su IGV
-- sale del monto devuelto. Los cobros por medio de pago no incluyen el vuelto. Solo admin ve filas.
-- No reemplaza la boleta electrónica ni el registro de ventas de SUNAT.

create view accounting_daily with (security_invoker = true) as
with s as (
  select id, (created_at at time zone 'America/Lima')::date as day, status, subtotal_cents, tax_cents, total_cents from sales
), sold as (
  select day,
         count(*) filter (where status = 'completed') as sales_count,
         coalesce(sum(subtotal_cents) filter (where status = 'completed'), 0) as base_cents,
         coalesce(sum(tax_cents) filter (where status = 'completed'), 0) as igv_cents,
         coalesce(sum(total_cents) filter (where status = 'completed'), 0) as total_cents,
         count(*) filter (where status = 'voided') as voided_count,
         coalesce(sum(total_cents) filter (where status = 'voided'), 0) as voided_cents
  from s group by day
), paid as (
  select s.day,
         coalesce(sum(p.amount_cents) filter (where p.method = 'efectivo'), 0) as efectivo_cents,
         coalesce(sum(p.amount_cents) filter (where p.method = 'tarjeta'), 0) as tarjeta_cents,
         coalesce(sum(p.amount_cents) filter (where p.method = 'yape'), 0) as yape_cents,
         coalesce(sum(p.amount_cents) filter (where p.method = 'plin'), 0) as plin_cents,
         coalesce(sum(p.amount_cents) filter (where p.method = 'transferencia'), 0) as transferencia_cents
  from s join payments p on p.sale_id = s.id
  where s.status = 'completed'
  group by s.day
), ret as (
  select (r.created_at at time zone 'America/Lima')::date as day,
         count(*) as refunds_count,
         sum(r.refund_cents) as refunds_cents,
         sum(round(r.refund_cents / 1.18)) as refund_base_cents
  from sale_returns r join sales x on x.id = r.sale_id
  where x.status = 'completed'
  group by 1
), days as (
  select day from sold union select day from ret
)
select d.day,
       coalesce(sold.sales_count, 0)::bigint as sales_count,
       coalesce(sold.base_cents, 0)::bigint as base_cents,
       coalesce(sold.igv_cents, 0)::bigint as igv_cents,
       coalesce(sold.total_cents, 0)::bigint as total_cents,
       coalesce(sold.voided_count, 0)::bigint as voided_count,
       coalesce(sold.voided_cents, 0)::bigint as voided_cents,
       coalesce(ret.refunds_count, 0)::bigint as refunds_count,
       coalesce(ret.refunds_cents, 0)::bigint as refunds_cents,
       coalesce(ret.refund_base_cents, 0)::bigint as refund_base_cents,
       (coalesce(ret.refunds_cents, 0) - coalesce(ret.refund_base_cents, 0))::bigint as refund_igv_cents,
       (coalesce(sold.total_cents, 0) - coalesce(ret.refunds_cents, 0))::bigint as net_cents,
       coalesce(paid.efectivo_cents, 0)::bigint as efectivo_cents,
       coalesce(paid.tarjeta_cents, 0)::bigint as tarjeta_cents,
       coalesce(paid.yape_cents, 0)::bigint as yape_cents,
       coalesce(paid.plin_cents, 0)::bigint as plin_cents,
       coalesce(paid.transferencia_cents, 0)::bigint as transferencia_cents
from days d
left join sold on sold.day = d.day
left join paid on paid.day = d.day
left join ret on ret.day = d.day
where is_admin();

-- ───────────────────────── Permisos ─────────────────────────

alter table suppliers enable row level security;
create policy "personal lee proveedores" on suppliers for select to authenticated using (is_staff());
create policy "admin agrega proveedores" on suppliers for insert to authenticated with check (is_admin());
create policy "admin cambia proveedores" on suppliers for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin quita proveedores" on suppliers for delete to authenticated using (is_admin());
grant select, insert, update, delete on suppliers to authenticated;

alter table wholesale_tiers enable row level security;
create policy "personal lee precios por mayor" on wholesale_tiers for select to authenticated using (is_staff());
create policy "admin agrega precios por mayor" on wholesale_tiers for insert to authenticated with check (is_admin());
create policy "admin cambia precios por mayor" on wholesale_tiers for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin quita precios por mayor" on wholesale_tiers for delete to authenticated using (is_admin());
grant select, insert, update, delete on wholesale_tiers to authenticated;

grant select on accounting_daily to authenticated;
