-- Séptima tanda (bloques 61–63): antigüedad de lo fiado, mermas con motivo y cambio de precios en lote.
-- Mismas reglas que src/domain/credit.ts (oldestUnpaid), src/domain/waste.ts y src/domain/bulkPrice.ts.

-- ───────────────────────── Antigüedad de lo fiado (bloque 61) ─────────────────────────
-- oldest_unpaid_at: la venta fiada más antigua que los abonos no alcanzan a cubrir.
-- Cada venta cuenta lo fiado menos lo devuelto a fiado; los abonos pagan de la más antigua a la más nueva.

create or replace view credit_accounts with (security_invoker = true) as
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
), per_sale as (
  select s.customer_id, s.id, s.created_at,
         (select coalesce(sum(p.amount_cents), 0) from payments p where p.sale_id = s.id and p.method = 'fiado')
       - (select coalesce(sum(r.refund_cents), 0) from sale_returns r where r.sale_id = s.id and r.refund_method = 'fiado') as cents
  from sales s
  where s.status = 'completed' and s.customer_id is not null
    and exists (select 1 from payments p where p.sale_id = s.id and p.method = 'fiado')
), running as (
  select customer_id, created_at, sum(cents) over (partition by customer_id order by created_at, id) as cum
  from per_sale where cents > 0
), oldest as (
  select r.customer_id, min(r.created_at) as at
  from running r left join paid pd on pd.customer_id = r.customer_id
  where r.cum > coalesce(pd.cents, 0)
  group by 1
)
select c.id as customer_id, c.doc_type, c.doc_number, c.name,
       coalesce(ch.cents, 0)::bigint as charged_cents,
       coalesce(rf.cents, 0)::bigint as refunded_cents,
       coalesce(pd.cents, 0)::bigint as paid_cents,
       (coalesce(ch.cents, 0) - coalesce(rf.cents, 0) - coalesce(pd.cents, 0))::bigint as balance_cents,
       c.credit_limit_cents as limit_cents,
       greatest(ch.last_at, rf.last_at, pd.last_at) as last_at,
       case when coalesce(ch.cents, 0) - coalesce(rf.cents, 0) - coalesce(pd.cents, 0) > 0 then o.at end as oldest_unpaid_at,
       case when coalesce(ch.cents, 0) - coalesce(rf.cents, 0) - coalesce(pd.cents, 0) > 0
            then (now() at time zone 'America/Lima')::date - (o.at at time zone 'America/Lima')::date end as debt_age_days
from customers c
left join charged ch on ch.customer_id = c.id
left join refunded rf on rf.customer_id = c.id
left join paid pd on pd.customer_id = c.id
left join oldest o on o.customer_id = c.id
where (ch.customer_id is not null or rf.customer_id is not null or pd.customer_id is not null or c.credit_limit_cents is not null)
  and is_staff();

-- ───────────────────────── Mermas con motivo (bloque 62) ─────────────────────────

alter table stock_movements
  add column waste_reason text check (waste_reason in ('vencido', 'roto', 'robo', 'consumo', 'otro')),
  add column unit_cost_cents integer check (unit_cost_cents >= 0),
  add constraint stock_movements_waste_check check (waste_reason is null or (type = 'adjustment' and quantity < 0));

create or replace function pos_waste_label(p_reason text) returns text language sql immutable as $$
  select case p_reason when 'vencido' then 'Vencido' when 'roto' then 'Roto o dañado' when 'robo' then 'Robo o pérdida'
                       when 'consumo' then 'Consumo interno' when 'otro' then 'Otro' end
$$;

-- p_quantity es lo que sale (positivo). Guarda el costo de ese momento. Solo admin.
create or replace function register_waste(p_product_id uuid, p_quantity numeric, p_reason text, p_note text default null)
returns stock_movements
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  m stock_movements;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not is_admin() then raise exception 'Solo un administrador registra mermas'; end if;
  if pos_waste_label(p_reason) is null then raise exception 'Elige el motivo de la merma'; end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity <> round(p_quantity, 3) then raise exception 'Cantidad inválida'; end if;
  if p_reason = 'otro' and char_length(coalesce(v_note, '')) < 3 then raise exception 'Con "Otro", escribe qué pasó'; end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  select * into p from products where id = p_product_id for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if p.unit = 'und' and p_quantity <> trunc(p_quantity) then raise exception 'Este producto se cuenta en unidades enteras'; end if;
  perform pos_move_stock(p_product_id, 'adjustment', -p_quantity, null,
    'Merma: ' || lower(pos_waste_label(p_reason)) || coalesce(' · ' || v_note, ''));
  update stock_movements set waste_reason = p_reason, unit_cost_cents = p.cost_cents
  where id = (select id from stock_movements where product_id = p_product_id order by created_at desc, id desc limit 1)
  returning * into m;
  return m;
end;
$$;

-- Una fila por merma. Para un período: where day between '2026-12-01' and '2026-12-31'. Solo admin (lleva costos).
create view waste_report with (security_invoker = true) as
select m.id as movement_id,
       (m.created_at at time zone 'America/Lima')::date as day,
       m.created_at, m.product_id, p.name, p.unit,
       m.waste_reason as reason, pos_waste_label(m.waste_reason) as reason_label,
       (-m.quantity) as quantity,
       m.unit_cost_cents,
       case when m.unit_cost_cents is not null then round(-m.quantity * m.unit_cost_cents)::bigint end as cost_cents,
       m.note, m.user_id
from stock_movements m join products p on p.id = m.product_id
where m.waste_reason is not null and is_admin();

-- Por motivo y día (sumar los días para un período).
create view waste_by_reason with (security_invoker = true) as
select day, reason, reason_label, count(*) as count,
       coalesce(sum(cost_cents), 0)::bigint as cost_cents,
       count(*) filter (where cost_cents is null) as without_cost
from waste_report group by day, reason, reason_label;

-- ───────────────────────── Cambio de precios en lote (bloque 63) ─────────────────────────
-- p_scope: 'all' | 'category' (p_category) | 'supplier' (p_supplier). p_mode: 'percent' (−90..90, 2 decimales) | 'amount' (céntimos).
-- Con p_apply = false solo devuelve la vista previa. Con true aplica los que no tienen problema, todo en una transacción;
-- cada cambio queda en price_changes (trigger de products) y una línea en la bitácora. Solo admin.

create or replace function bulk_change_prices(p_scope text, p_mode text, p_value numeric, p_category text default null,
  p_supplier uuid default null, p_apply boolean default false)
returns table (product_id uuid, name text, old_price_cents integer, new_price_cents integer, problem text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_applied integer;
  v_scope_name text;
begin
  if not is_admin() then raise exception 'Solo un administrador cambia precios en lote'; end if;
  if p_value is null or p_value = 0 then raise exception 'Escribe cuánto sube o baja'; end if;
  if p_mode = 'percent' then
    if abs(p_value) > 90 or p_value <> round(p_value, 2) then raise exception 'El porcentaje debe estar entre −90 y 90, con hasta 2 decimales'; end if;
  elsif p_mode = 'amount' then
    if p_value <> trunc(p_value) or abs(p_value) > 100000 then raise exception 'Monto inválido'; end if;
  else
    raise exception 'Modo inválido: %', p_mode;
  end if;
  if p_scope = 'category' and nullif(trim(coalesce(p_category, '')), '') is null then raise exception 'Elige la categoría'; end if;
  if p_scope = 'supplier' and p_supplier is null then raise exception 'Elige el proveedor'; end if;
  if p_scope not in ('all', 'category', 'supplier') then raise exception 'Alcance inválido: %', p_scope; end if;

  create temp table if not exists pg_temp.bulk_plan (product_id uuid, name text, old_price_cents integer, new_price_cents integer, problem text) on commit drop;
  delete from pg_temp.bulk_plan;
  insert into pg_temp.bulk_plan
  select x.id, x.name, x.price_cents, x.new_cents,
         case when x.new_cents < 10 then 'El precio quedaría en cero o negativo'
              when w.min_qty is not null then format('Su precio por mayor desde %s (%s) dejaría de ser menor: cámbialo primero', trim_scale(w.min_qty), pos_pen(w.price_cents))
         end
  from (
    select pr.id, pr.name, pr.price_cents,
           (round((case when p_mode = 'percent' then pr.price_cents * (10000 + round(p_value * 100)) / 10000.0
                        else pr.price_cents + p_value end) / 10) * 10)::integer as new_cents
    from products pr
    where pr.active
      and case p_scope
            when 'category' then lower(coalesce(nullif(trim(pr.category), ''), 'Sin categoría')) = lower(trim(p_category))
            when 'supplier' then pr.supplier_id = p_supplier
            else true end
    for update
  ) x
  left join lateral (
    select t.min_qty, t.price_cents from wholesale_tiers t where t.product_id = x.id and t.price_cents >= x.new_cents
    order by t.min_qty limit 1
  ) w on true
  where x.new_cents <> x.price_cents;

  if p_apply then
    if not exists (select 1 from pg_temp.bulk_plan b where b.problem is null) then
      if exists (select 1 from pg_temp.bulk_plan) then raise exception 'Ningún producto se puede cambiar: revisa los avisos'; end if;
      raise exception 'Ningún precio cambia con ese ajuste';
    end if;
    update products pr set price_cents = b.new_price_cents
    from pg_temp.bulk_plan b where b.product_id = pr.id and b.problem is null;
    get diagnostics v_applied = row_count;
    v_scope_name := case p_scope when 'all' then 'todos los productos'
      when 'category' then 'categoría ' || trim(p_category)
      else 'proveedor ' || coalesce((select s.name from suppliers s where s.id = p_supplier), 'borrado') end;
    perform pos_log('producto', format('Cambio de precios en lote (%s, %s, redondeado a 10 céntimos): %s producto%s', v_scope_name,
      case when p_mode = 'percent' then (case when p_value > 0 then '+' else '' end) || trim_scale(p_value)::text || ' %'
           else (case when p_value > 0 then '+' else '−' end) || pos_pen(abs(p_value)::integer) end,
      v_applied, case when v_applied = 1 then '' else 's' end));
  end if;
  return query select b.product_id, b.name, b.old_price_cents, b.new_price_cents, b.problem from pg_temp.bulk_plan b order by b.name;
end;
$$;

-- ───────────────────────── Permisos ─────────────────────────

revoke all on waste_report, waste_by_reason from anon;
grant select on credit_accounts, waste_report, waste_by_reason to authenticated;
revoke execute on function register_waste(uuid, numeric, text, text),
  bulk_change_prices(text, text, numeric, text, uuid, boolean) from public, anon;
grant execute on function register_waste(uuid, numeric, text, text),
  bulk_change_prices(text, text, numeric, text, uuid, boolean) to authenticated;
