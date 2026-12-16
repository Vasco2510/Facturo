-- Sexta tanda (bloque 59), parte 2. Mismas reglas que la app:
--   arqueo por billetes y monedas (src/domain/cashCount.ts, bloque 55),
--   costo en la línea de venta y ganancia (src/domain/reports.ts, bloque 56),
--   vencimientos de recepción (src/domain/expiry.ts, bloque 57),
--   fiado: saldos, abonos y tope (src/domain/credit.ts, bloque 58).

-- ───────────────────────── Bitácora: tipo "fiado" ─────────────────────────

alter table activity_log drop constraint activity_log_kind_check;
alter table activity_log add constraint activity_log_kind_check
  check (kind in ('producto', 'promocion', 'configuracion', 'seguridad', 'respaldo', 'fiado'));

-- ───────────────────────── Fiado: tablas ─────────────────────────

alter table customers add column credit_limit_cents integer check (credit_limit_cents >= 0);

-- Abonos: el cliente paga parte o todo lo que debe. El efectivo entra al turno abierto.
create table credit_payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers (id) on delete restrict,
  created_at timestamptz not null default now(),
  amount_cents integer not null check (amount_cents > 0),
  method payment_method not null check (method <> 'fiado'),
  reference text check (char_length(reference) <= 60),
  note text check (char_length(note) <= 200),
  user_id uuid not null references profiles (id),
  user_name text not null
);
create index on credit_payments (customer_id, created_at);
create index on credit_payments (created_at);

-- Lo que debe un cliente: fiado de ventas vigentes − devoluciones descontadas del fiado − abonos.
create or replace function pos_credit_balance(p_customer uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select (
    coalesce((select sum(p.amount_cents) from payments p join sales s on s.id = p.sale_id
              where s.customer_id = p_customer and s.status = 'completed' and p.method = 'fiado'), 0)
    - coalesce((select sum(r.refund_cents) from sale_returns r join sales s on s.id = r.sale_id
                where s.customer_id = p_customer and s.status = 'completed' and r.refund_method = 'fiado'), 0)
    - coalesce((select sum(c.amount_cents) from credit_payments c where c.customer_id = p_customer), 0)
  )::integer
$$;

-- Al cobrar con fiado (register_sale inserta los pagos): cliente con documento y nombre,
-- una sola línea de fiado y, si tiene tope, que lo que ya debe más este fiado no lo pase.
create or replace function payments_credit_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale sales;
  c customers;
  v_balance integer;
begin
  if new.method <> 'fiado' then return new; end if;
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
create trigger payments_credit_guard before insert on payments for each row execute function payments_credit_guard();

-- Devolver "a fiado" solo en una venta fiada y hasta lo que se fió en ella.
-- return_items inserta la devolución con 0 y luego pone el total: se revisa en ambos pasos.
create or replace function sale_returns_credit_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_left integer;
begin
  if new.refund_method <> 'fiado' then return new; end if;
  v_left := coalesce((select sum(amount_cents) from payments where sale_id = new.sale_id and method = 'fiado'), 0)
          - coalesce((select sum(refund_cents) from sale_returns where sale_id = new.sale_id and refund_method = 'fiado' and id <> new.id), 0);
  if v_left <= 0 then raise exception 'Esta venta no fue fiada: devuelve con otro medio'; end if;
  if new.refund_cents > v_left then raise exception 'Solo se fiaron % en esta venta: devuelve el resto con otro medio', pos_pen(v_left); end if;
  return new;
end;
$$;
create trigger sale_returns_credit_guard before insert or update of refund_cents, refund_method on sale_returns
  for each row execute function sale_returns_credit_guard();

-- Abono: lo registra cualquiera del personal (como en la caja). No pasa lo que debe.
create or replace function register_credit_payment(p_doc_type doc_type, p_doc_number text, p_amount_cents integer,
  p_method payment_method, p_reference text default null, p_note text default null)
returns credit_payments language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c customers;
  v credit_payments;
  v_balance integer;
  v_ref text := nullif(trim(coalesce(p_reference, '')), '');
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  select * into c from customers where doc_type = p_doc_type and doc_number = trim(coalesce(p_doc_number, '')) for update;
  if not found then raise exception 'Cliente no encontrado'; end if;
  if p_method = 'fiado' then raise exception 'Un abono no se paga con fiado'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'Monto del abono inválido'; end if;
  v_balance := pos_credit_balance(c.id);
  if v_balance <= 0 then raise exception 'Este cliente no debe nada'; end if;
  if p_amount_cents > v_balance then raise exception 'El abono pasa lo que debe (%)', pos_pen(v_balance); end if;
  if char_length(coalesce(v_ref, '')) > 60 then raise exception 'La referencia es muy larga (máx. 60 caracteres)'; end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  insert into credit_payments (customer_id, amount_cents, method, reference, note, user_id, user_name)
  values (c.id, p_amount_cents, p_method, v_ref, v_note, auth.uid(), (select display_name from profiles where id = auth.uid()))
  returning * into v;
  perform pos_log('fiado', format('Abono de %s (%s) de %s; debe %s', pos_pen(p_amount_cents), p_method,
                                  coalesce(c.name, c.doc_type || ' ' || c.doc_number), pos_pen(v_balance - p_amount_cents)));
  return v;
end;
$$;

-- Tope de fiado por cliente (null = sin tope). Solo admin.
create or replace function set_credit_limit(p_doc_type doc_type, p_doc_number text, p_limit_cents integer)
returns customers language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c customers;
  v_before integer;
begin
  if not is_admin() then raise exception 'Solo un administrador cambia el tope de fiado'; end if;
  if p_limit_cents is not null and p_limit_cents < 0 then raise exception 'Tope de fiado inválido'; end if;
  select * into c from customers where doc_type = p_doc_type and doc_number = trim(coalesce(p_doc_number, '')) for update;
  if not found then raise exception 'Cliente no encontrado'; end if;
  v_before := c.credit_limit_cents;
  update customers set credit_limit_cents = p_limit_cents where id = c.id returning * into c;
  if v_before is distinct from p_limit_cents then
    perform pos_log('fiado', format('Tope de fiado de %s: %s → %s', coalesce(c.name, c.doc_type || ' ' || c.doc_number),
                                    coalesce(pos_pen(v_before), 'sin tope'), coalesce(pos_pen(p_limit_cents), 'sin tope')));
  end if;
  return c;
end;
$$;

-- Quién debe y cuánto: clientes con fiado, abonos o tope. El personal lo ve (la caja muestra lo que debe).
create view credit_accounts with (security_invoker = true) as
with charged as (
  select s.customer_id, sum(p.amount_cents) as cents, max(s.created_at) as last_at
  from payments p join sales s on s.id = p.sale_id
  where p.method = 'fiado' and s.status = 'completed' group by 1
), refunded as (
  select s.customer_id, sum(r.refund_cents) as cents, max(r.created_at) as last_at
  from sale_returns r join sales s on s.id = r.sale_id
  where r.refund_method = 'fiado' and s.status = 'completed' group by 1
), paid as (
  select customer_id, sum(amount_cents) as cents, max(created_at) as last_at from credit_payments group by 1
)
select c.id as customer_id, c.doc_type, c.doc_number, c.name,
       coalesce(ch.cents, 0)::bigint as charged_cents,
       coalesce(rf.cents, 0)::bigint as refunded_cents,
       coalesce(pd.cents, 0)::bigint as paid_cents,
       (coalesce(ch.cents, 0) - coalesce(rf.cents, 0) - coalesce(pd.cents, 0))::bigint as balance_cents,
       c.credit_limit_cents as limit_cents,
       greatest(ch.last_at, rf.last_at, pd.last_at) as last_at
from customers c
left join charged ch on ch.customer_id = c.id
left join refunded rf on rf.customer_id = c.id
left join paid pd on pd.customer_id = c.id
where (ch.customer_id is not null or rf.customer_id is not null or pd.customer_id is not null or c.credit_limit_cents is not null)
  and is_staff();

-- Estado de cuenta: cada movimiento con el saldo después de él.
create view credit_statement with (security_invoker = true) as
with e as (
  select s.customer_id, s.created_at as at, 'venta'::text as kind, 'Venta #' || s.number as detail,
         sum(p.amount_cents)::integer as charge_cents, 0 as credit_cents
  from sales s join payments p on p.sale_id = s.id
  where p.method = 'fiado' and s.status = 'completed' group by s.id
  union all
  select s.customer_id, r.created_at, 'devolucion', 'Devolución de la venta #' || s.number, 0, r.refund_cents
  from sale_returns r join sales s on s.id = r.sale_id
  where r.refund_method = 'fiado' and s.status = 'completed'
  union all
  select customer_id, created_at, 'abono',
         format('Abono (%s%s)%s', method, coalesce(' ' || reference, ''), coalesce(' · ' || note, '')), 0, amount_cents
  from credit_payments
)
select e.customer_id, c.doc_type, c.doc_number, e.at, e.kind, e.detail, e.charge_cents, e.credit_cents,
       sum(e.charge_cents - e.credit_cents) over (partition by e.customer_id order by e.at, e.kind desc rows unbounded preceding)::bigint as balance_cents
from e join customers c on c.id = e.customer_id
where is_staff();

-- ───────────────────────── Turno: arqueo y abonos en efectivo ─────────────────────────

alter table cash_shifts
  add column count jsonb check (count is null or jsonb_typeof(count) = 'object'),
  add column credit_cash_cents integer check (credit_cash_cents >= 0);

-- Total de un conteo {"20000": 2, "50": 3, …}: solo denominaciones de soles y cantidades enteras de 0 a 99999.
create or replace function pos_count_total(p_count jsonb) returns integer
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  k text;
  n jsonb;
  v_total integer := 0;
begin
  for k, n in select * from jsonb_each(p_count) loop
    if k not in ('20000', '10000', '5000', '2000', '1000', '500', '200', '100', '50', '20', '10') then
      raise exception 'Denominación desconocida: %', k;
    end if;
    if jsonb_typeof(n) <> 'number' or (n::text)::numeric <> trunc((n::text)::numeric) or (n::text)::numeric < 0 or (n::text)::numeric > 99999 then
      raise exception 'Cantidad inválida de %', pos_pen(k::integer);
    end if;
    v_total := v_total + k::integer * (n::text)::integer;
  end loop;
  return v_total;
end;
$$;

-- close_shift con conteo opcional; lo esperado ahora suma los abonos de fiado en efectivo del turno.
drop function close_shift(integer, text);
create function close_shift(p_counted_cents integer, p_note text default null, p_count jsonb default null)
returns cash_shifts language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v cash_shifts;
  c record;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_at timestamptz := clock_timestamp();
  v_credit integer;
  v_expected integer;
  v_count jsonb;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if p_counted_cents is null or p_counted_cents < 0 then raise exception 'Monto contado inválido'; end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  if p_count is not null then
    if jsonb_typeof(p_count) <> 'object' then raise exception 'Conteo inválido'; end if;
    if pos_count_total(p_count) <> p_counted_cents then raise exception 'El conteo por billetes y monedas no suma lo contado'; end if;
    -- Se guardan solo las denominaciones con piezas.
    select jsonb_object_agg(key, value) into v_count from jsonb_each(p_count) where (value::text)::integer > 0;
  end if;
  select * into v from cash_shifts where closed_at is null for update;
  if not found then raise exception 'No hay un turno abierto'; end if;
  c := pos_shift_cash(v.opened_at, v_at);
  v_credit := coalesce((select sum(amount_cents) from credit_payments where method = 'efectivo' and created_at between v.opened_at and v_at), 0);
  v_expected := v.opening_float_cents + c.cash_in_cents + v_credit - c.cash_refund_cents;
  if p_counted_cents <> v_expected and char_length(coalesce(v_note, '')) < 3 then
    raise exception 'Hay diferencia: escribe una nota (por ejemplo, qué pasó)';
  end if;
  update cash_shifts set closed_at = v_at, closed_by = auth.uid(),
         closed_by_name = (select display_name from profiles where id = auth.uid()),
         counted_cents = p_counted_cents, expected_cents = v_expected,
         difference_cents = p_counted_cents - v_expected, sales_count = c.sales_count, note = v_note,
         count = v_count, credit_cash_cents = v_credit
  where id = v.id returning * into v;
  return v;
end;
$$;

-- ───────────────────────── Costo en la línea de venta y ganancia ─────────────────────────

alter table sale_items add column unit_cost_cents integer check (unit_cost_cents >= 0);

-- El costo del producto al momento de vender queda en la línea (register_sale no lo pasa).
create or replace function sale_items_cost() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.unit_cost_cents is null then
    select cost_cents into new.unit_cost_cents from products where id = new.product_id;
  end if;
  return new;
end;
$$;
create trigger sale_items_cost before insert on sale_items for each row execute function sale_items_cost();

-- report_lines con el costo de la venta; las líneas de antes (sin costo guardado) usan el costo actual.
create or replace view report_lines with (security_invoker = true) as
with returned as (
  select r.sale_id, ri.product_id, sum(ri.quantity) as qty, sum(ri.amount_cents) as cents
  from sale_returns r join sale_return_items ri on ri.return_id = r.id
  group by 1, 2
)
select s.id as sale_id,
       (s.created_at at time zone 'America/Lima')::date as day,
       extract(hour from s.created_at at time zone 'America/Lima')::integer as hour,
       l.product_id,
       coalesce(p.name, l.name) as name,
       coalesce(nullif(trim(p.category), ''), 'Sin categoría') as category,
       l.quantity - coalesce(rt.qty, 0) as quantity,
       l.paid_cents - coalesce(rt.cents, 0)::integer as net_cents,
       case when coalesce(si.unit_cost_cents, p.cost_cents) is null then null
            else round(coalesce(si.unit_cost_cents, p.cost_cents) * (l.quantity - coalesce(rt.qty, 0)))::integer end as cost_cents,
       (si.unit_cost_cents is null and p.cost_cents is not null) as uses_current_cost
from sales s
cross join lateral sale_item_paid(s.id) l
left join products p on p.id = l.product_id
left join lateral (select max(x.unit_cost_cents) as unit_cost_cents from sale_items x
                   where x.sale_id = s.id and x.product_id = l.product_id) si on true
left join returned rt on rt.sale_id = s.id and rt.product_id = l.product_id
where s.status = 'completed' and is_admin();

-- Ganancia por día (con IGV, como la app). Lo vendido sin costo queda aparte, no se cuenta como ganancia.
create view report_profit_daily with (security_invoker = true) as
select day,
       sum(net_cents)::bigint as net_cents,
       coalesce(sum(net_cents) filter (where cost_cents is not null), 0)::bigint as net_with_cost_cents,
       coalesce(sum(cost_cents), 0)::bigint as cost_cents,
       (coalesce(sum(net_cents) filter (where cost_cents is not null), 0) - coalesce(sum(cost_cents), 0))::bigint as margin_cents,
       coalesce(sum(net_cents) filter (where cost_cents is null), 0)::bigint as net_without_cost_cents,
       count(*) filter (where uses_current_cost) as lines_with_current_cost
from report_lines
group by day;

-- ───────────────────────── Vencimientos ─────────────────────────

alter table stock_movements add column expires_on date;

-- register_receipt acepta "expires_on": "AAAA-MM-DD" por línea (opcional).
create or replace function register_receipt(p_lines jsonb, p_supplier text default null, p_document text default null)
returns setof stock_movements
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_receipt uuid := gen_random_uuid();
  v_supplier text := nullif(trim(coalesce(p_supplier, '')), '');
  v_document text := nullif(trim(coalesce(p_document, '')), '');
  v_note text;
  v_exp date;
  r record;
  p products;
begin
  if not is_admin() then raise exception 'Solo un administrador registra recepciones'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'La recepción está vacía'; end if;
  v_note := concat_ws(' · ', 'Recepción', v_supplier, 'doc. ' || v_document);
  for r in select (l->>'product_id')::uuid as product_id, (l->>'quantity')::numeric as qty, nullif(trim(coalesce(l->>'expires_on', '')), '') as exp
           from jsonb_array_elements(p_lines) l order by 1 loop
    if r.qty is null or r.qty <= 0 or r.qty <> round(r.qty, 3) then raise exception 'Cantidad inválida'; end if;
    v_exp := null;
    if r.exp is not null then
      if r.exp !~ '^20\d{2}-\d{2}-\d{2}$' then raise exception 'Fecha de vencimiento inválida'; end if;
      begin
        v_exp := r.exp::date;
      exception when others then
        raise exception 'Fecha de vencimiento inválida';
      end;
    end if;
    select * into p from products where id = r.product_id for update;
    if not found then raise exception 'Producto no encontrado'; end if;
    if p.unit = 'und' and r.qty <> trunc(r.qty) then raise exception '% se cuenta en unidades enteras', p.name; end if;
    perform pos_move_stock(r.product_id, 'purchase', r.qty, null, v_note);
    update stock_movements set receipt_id = v_receipt, supplier = v_supplier, document = v_document, expires_on = v_exp
    where id = (select id from stock_movements where product_id = r.product_id and receipt_id is null
                order by created_at desc, id desc limit 1);
  end loop;
  return query select * from stock_movements where receipt_id = v_receipt order by product_id;
end;
$$;

-- Lo que podría quedar de cada recepción con fecha: el stock de hoy se asigna de la recepción más nueva
-- a la más antigua (se supone que se vende primero lo más antiguo). Filtrar "vence pronto" con days_left <= 30.
create view expiring_lots with (security_invoker = true) as
with lots as (
  select m.id, m.product_id, m.created_at, m.quantity, m.expires_on,
         sum(m.quantity) over (partition by m.product_id order by m.created_at desc, m.id desc rows unbounded preceding) as upto
  from stock_movements m
  where m.type = 'purchase' and m.quantity > 0
)
select l.product_id, p.name, l.expires_on, l.created_at as received_at, l.quantity as received_qty,
       greatest(0, least(l.quantity, greatest(p.stock, 0) - (l.upto - l.quantity))) as remaining_qty,
       l.expires_on - (now() at time zone 'America/Lima')::date as days_left,
       case when l.expires_on < (now() at time zone 'America/Lima')::date then 'vencido' else 'pronto' end as status
from lots l join products p on p.id = l.product_id
where p.active and l.expires_on is not null
  and greatest(0, least(l.quantity, greatest(p.stock, 0) - (l.upto - l.quantity))) > 0
  and is_staff();

-- ───────────────────────── Contador: columna de fiado ─────────────────────────

create or replace view accounting_daily with (security_invoker = true) as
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
         coalesce(sum(p.amount_cents) filter (where p.method = 'transferencia'), 0) as transferencia_cents,
         coalesce(sum(p.amount_cents) filter (where p.method = 'fiado'), 0) as fiado_cents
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
       coalesce(paid.transferencia_cents, 0)::bigint as transferencia_cents,
       coalesce(paid.fiado_cents, 0)::bigint as fiado_cents
from days d
left join sold on sold.day = d.day
left join paid on paid.day = d.day
left join ret on ret.day = d.day
where is_admin();
-- ───────────────────────── Permisos ─────────────────────────

alter table credit_payments enable row level security;
create policy "personal lee abonos" on credit_payments for select to authenticated using (is_staff());
revoke all on credit_payments from anon, authenticated;
grant select on credit_payments to authenticated; -- se escriben solo con register_credit_payment

-- El tope se cambia solo con set_credit_limit.
revoke update (credit_limit_cents) on customers from authenticated;

revoke all on credit_accounts, credit_statement, report_profit_daily, expiring_lots from anon;
grant select on credit_accounts, credit_statement, report_profit_daily, expiring_lots to authenticated;

revoke execute on function pos_credit_balance(uuid), pos_count_total(jsonb), payments_credit_guard(),
  sale_returns_credit_guard(), sale_items_cost() from public, anon, authenticated;
revoke execute on function close_shift(integer, text, jsonb), register_credit_payment(doc_type, text, integer, payment_method, text, text),
  set_credit_limit(doc_type, text, integer) from public, anon;
grant execute on function close_shift(integer, text, jsonb), register_credit_payment(doc_type, text, integer, payment_method, text, text),
  set_credit_limit(doc_type, text, integer) to authenticated;
