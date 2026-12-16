-- Tercera tanda: promociones (bloque 39), clientes (38), inventario valorizado (41) y compras por proveedor (42).
-- Mismas reglas que la app: src/domain/promotions.ts, customers.ts, inventoryValue.ts y purchases.ts.

-- ───────────────────────── Promociones por cantidad ─────────────────────────

create table promotions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id),
  kind text not null check (kind in ('nxm', 'nforx')),
  n integer not null check (n between 2 and 100),
  m integer,
  price_cents integer,
  from_day date,
  to_day date,
  active boolean not null default true,
  created_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  check ((kind = 'nxm' and m >= 1 and m < n and price_cents is null) or (kind = 'nforx' and price_cents > 0 and m is null)),
  check (from_day is null or to_day is null or from_day <= to_day)
);
create index on promotions (product_id) where active;

-- Solo productos por unidad, y "N por S/ X" debe ser más barato que las unidades sueltas.
create or replace function promotions_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare p products;
begin
  select * into p from products where id = new.product_id;
  if not found then raise exception 'Elige un producto'; end if;
  if p.unit <> 'und' then raise exception 'Las promociones por cantidad son solo para productos por unidad'; end if;
  if new.kind = 'nforx' and new.price_cents >= p.price_cents * new.n then
    raise exception 'El precio del grupo debe ser menor que comprar las unidades sueltas';
  end if;
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_at := now();
  else new.created_by := old.created_by; new.created_at := old.created_at; end if;
  return new;
end;
$$;
create trigger promotions_guard before insert or update on promotions for each row execute function promotions_guard();

create or replace function pos_promotion_cents(p_kind text, p_n integer, p_m integer, p_price integer, p_qty numeric, p_unit_price integer)
returns integer language sql immutable as $$
  select case
    when p_qty <> trunc(p_qty) or p_qty < p_n then 0
    when p_kind = 'nxm' then greatest(0, floor(p_qty / p_n)::integer * (p_n - p_m) * p_unit_price)
    else greatest(0, floor(p_qty / p_n)::integer * (p_n * p_unit_price - p_price))
  end;
$$;

create or replace function pos_promotion_label(p_kind text, p_n integer, p_m integer, p_price integer)
returns text language sql immutable as $$
  select case when p_kind = 'nxm' then format('Lleva %s, paga %s', p_n, p_m)
              else format('%s por S/ %s', p_n, to_char(p_price / 100.0, 'FM999,999,990.00')) end;
$$;

alter table sale_items add column promotion_id uuid references promotions (id);

-- register_sale de 0002 más las promociones (cambios marcados con "Promociones" y "promoción").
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
         0::integer as unit_price, ''::text as unit, null::uuid as promo_id, null::text as promo_reason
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
                            discount_kind, discount_value, discount_reason, discount_cents, promotion_id)
    values (v_sale.id, r.ord, p.id, p.barcode, p.name, p.unit, p.price_cents, r.qty, r.gross,
            case when r.promo_id is not null then 'amount' else r.discount->>'kind' end,
            case when r.promo_id is not null then r.disc else (r.discount->>'value')::numeric end,
            coalesce(r.promo_reason, trim(r.discount->>'reason')), r.disc, r.promo_id);
  end loop;

  insert into payments (sale_id, method, amount_cents, received_cents, change_cents, reference)
  select v_sale.id, (x->>'method')::payment_method, (x->>'amount_cents')::integer,
         (x->>'received_cents')::integer, (x->>'change_cents')::integer, nullif(trim(coalesce(x->>'reference', '')), '')
  from jsonb_array_elements(p_payments) x;

  return v_sale;
end;
$$;

-- ───────────────────────── Clientes ─────────────────────────
-- Resumen por cliente: compras vigentes, anuladas, gastado (cobrado menos reembolsado) y última compra.

create view customer_summaries with (security_invoker = true) as
select c.id, c.doc_type, c.doc_number, c.name,
       count(s.id) filter (where s.status = 'completed') as sales_count,
       count(s.id) filter (where s.status = 'voided') as voided_count,
       coalesce(sum(s.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = s.id), 0))
                filter (where s.status = 'completed'), 0)::bigint as spent_cents,
       max(s.created_at) filter (where s.status = 'completed') as last_at
from customers c
left join sales s on s.customer_id = c.id
group by c.id;

-- Corregir el nombre: solo admin y solo esa columna (las ventas ya hechas no cambian).
create policy "admin corrige clientes" on customers for update to authenticated using (is_admin()) with check (is_admin());
grant update (name) on customers to authenticated;

-- ───────────────────────── Inventario valorizado ─────────────────────────
-- El stock negativo no suma valor. Solo admin ve filas.

create view inventory_valuation with (security_invoker = true) as
select p.id as product_id, p.barcode, p.name,
       coalesce(nullif(trim(p.category), ''), 'Sin categoría') as category,
       p.unit, p.stock, p.cost_cents, p.price_cents,
       case when p.cost_cents is null then null else round(greatest(p.stock, 0) * p.cost_cents)::bigint end as value_at_cost_cents,
       round(greatest(p.stock, 0) * p.price_cents)::bigint as value_at_price_cents,
       (select max(s.created_at) from sale_items i join sales s on s.id = i.sale_id
         where i.product_id = p.id and s.status = 'completed') as last_sold_at
from products p
where p.active and is_admin();

-- ───────────────────────── Compras por proveedor ─────────────────────────
-- Cada recepción guarda su id, proveedor y documento en los movimientos (como la app).

alter table stock_movements
  add column receipt_id uuid,
  add column supplier text check (char_length(supplier) <= 120),
  add column document text check (char_length(document) <= 60);
create index on stock_movements (receipt_id) where receipt_id is not null;

-- Recepción de mercadería completa: todas las líneas o ninguna. Solo admin.
-- p_lines: [{"product_id": uuid, "quantity": number}]
create or replace function register_receipt(p_lines jsonb, p_supplier text default null, p_document text default null)
returns setof stock_movements
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_receipt uuid := gen_random_uuid();
  v_supplier text := nullif(trim(coalesce(p_supplier, '')), '');
  v_document text := nullif(trim(coalesce(p_document, '')), '');
  v_note text;
  r record;
  p products;
begin
  if not is_admin() then raise exception 'Solo un administrador registra recepciones'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'La recepción está vacía'; end if;
  v_note := concat_ws(' · ', 'Recepción', v_supplier, 'doc. ' || v_document);
  for r in select (l->>'product_id')::uuid as product_id, (l->>'quantity')::numeric as qty
           from jsonb_array_elements(p_lines) l order by 1 loop
    if r.qty is null or r.qty <= 0 or r.qty <> round(r.qty, 3) then raise exception 'Cantidad inválida'; end if;
    select * into p from products where id = r.product_id for update;
    if not found then raise exception 'Producto no encontrado'; end if;
    if p.unit = 'und' and r.qty <> trunc(r.qty) then raise exception '% se cuenta en unidades enteras', p.name; end if;
    perform pos_move_stock(r.product_id, 'purchase', r.qty, null, v_note);
    update stock_movements set receipt_id = v_receipt, supplier = v_supplier, document = v_document
    where id = (select id from stock_movements where product_id = r.product_id and receipt_id is null
                order by created_at desc, id desc limit 1);
  end loop;
  return query select * from stock_movements where receipt_id = v_receipt order by product_id;
end;
$$;

-- Una fila por recepción (los ingresos sueltos, sin recepción, cuentan cada uno como "Sin proveedor").
-- El costo es el actual del producto. Solo admin ve filas.
create view purchases_by_receipt with (security_invoker = true) as
select coalesce(m.receipt_id, m.id) as receipt_key,
       min(m.created_at) as at,
       (min(m.created_at) at time zone 'America/Lima')::date as day,
       coalesce(max(m.supplier), 'Sin proveedor') as supplier,
       max(m.document) as document,
       count(*) as lines,
       coalesce(sum(round(p.cost_cents * m.quantity)), 0)::bigint as cost_cents,
       count(*) filter (where p.cost_cents is null) as lines_without_cost
from stock_movements m
join products p on p.id = m.product_id
where m.type = 'purchase' and is_admin()
group by coalesce(m.receipt_id, m.id);

-- ───────────────────────── RLS y permisos ─────────────────────────

alter table promotions enable row level security;
create policy "personal lee promociones" on promotions for select to authenticated using (is_staff());
create policy "admin crea promociones" on promotions for insert to authenticated with check (is_admin());
create policy "admin edita promociones" on promotions for update to authenticated using (is_admin()) with check (is_admin());

revoke all on promotions from anon, authenticated;
grant select, insert, update on promotions to authenticated; -- sin delete: se desactivan
revoke all on customer_summaries, inventory_valuation, purchases_by_receipt from anon;
grant select on customer_summaries, inventory_valuation, purchases_by_receipt to authenticated;

revoke execute on function promotions_guard(), pos_promotion_cents(text, integer, integer, integer, numeric, integer),
  pos_promotion_label(text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function register_receipt(jsonb, text, text) from public, anon;
grant execute on function register_receipt(jsonb, text, text) to authenticated;
