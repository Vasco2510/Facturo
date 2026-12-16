-- Duodécima tanda (bloques 85 a 88): cliente conocido en caja, productos que se venden juntos y catálogo para exportar.
-- El aviso de stock bajo en caja (bloque 88) se calcula en la app con products.stock y min_stock; no necesita SQL.
-- Todo es de solo lectura.

-- ───────────────────────── Cliente conocido en caja (bloque 85) ─────────────────────────
-- Para la caja: compras vigentes, gastado (cobrado menos reembolsado), ticket promedio, última compra y lo que más lleva.
-- Sin filas si el cliente no existe o no tiene compras vigentes (igual que customerVisit en la app).
create or replace function customer_visit(p_doc_type doc_type, p_doc_number text)
returns table (sales_count bigint, spent_cents bigint, avg_cents bigint, last_at timestamptz, favorites text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_customer uuid;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  select c.id into v_customer from customers c where c.doc_type = p_doc_type and c.doc_number = btrim(coalesce(p_doc_number, ''));
  if v_customer is null then return; end if;
  return query
  with own as (
    select s.id, s.created_at, s.total_cents - coalesce((select sum(r.refund_cents) from sale_returns r where r.sale_id = s.id), 0) as net
    from sales s where s.customer_id = v_customer and s.status = 'completed'
  ), fav as (
    select si.product_id, (array_agg(si.name order by o.created_at desc))[1] as name, sum(si.quantity) as qty
    from own o join sale_items si on si.sale_id = o.id group by si.product_id
  )
  select count(*), sum(o.net)::bigint, round(sum(o.net)::numeric / count(*))::bigint, max(o.created_at),
         (select string_agg(f.name, ', ' order by f.qty desc, f.name) from (select * from fav order by qty desc, name limit 3) f)
  from own o
  having count(*) > 0;
end;
$$;

-- ───────────────────────── Productos que se venden juntos (bloque 87) ─────────────────────────
-- Pares de productos distintos en el mismo ticket vigente, en días de Lima [p_from, p_to]. Un combo cuenta como un
-- producto y un producto repetido en un ticket cuenta una vez. pct es sobre los tickets con 2 o más productos. Solo admin.
create or replace function report_product_pairs(p_from date, p_to date, p_limit integer default 20, p_min integer default 2)
returns table (product_a uuid, name_a text, product_b uuid, name_b text, tickets bigint, pct numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_multi bigint;
begin
  if not is_admin() then raise exception 'Solo un administrador puede ver este reporte'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then raise exception 'Elige entre 1 y 200 pares'; end if;
  select count(*) into v_multi from (
    select si.sale_id from sales s join sale_items si on si.sale_id = s.id
    where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date between p_from and p_to
    group by si.sale_id having count(distinct si.product_id) >= 2) m;
  if v_multi = 0 then return; end if;
  return query
  with items as (
    select distinct s.id as sale_id, si.product_id from sales s join sale_items si on si.sale_id = s.id
    where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date between p_from and p_to
  ), names as (
    select si.product_id, (array_agg(si.name order by s.created_at desc))[1] as name
    from sales s join sale_items si on si.sale_id = s.id
    where s.status = 'completed' and (s.created_at at time zone 'America/Lima')::date between p_from and p_to
    group by si.product_id
  ), pairs as (
    select a.product_id as pa, b.product_id as pb, count(*) as n
    from items a join items b on b.sale_id = a.sale_id and b.product_id > a.product_id
    group by a.product_id, b.product_id having count(*) >= coalesce(p_min, 2)
  ), named as (
    select p.n, na.product_id as ia, na.name as a, nb.product_id as ib, nb.name as b
    from pairs p join names na on na.product_id = p.pa join names nb on nb.product_id = p.pb
  ), ordered as (
    select n.n, case when n.b < n.a then n.ib else n.ia end as id1, least(n.a, n.b) as n1,
           case when n.b < n.a then n.ia else n.ib end as id2, greatest(n.a, n.b) as n2
    from named n
  )
  select o.id1, o.n1, o.id2, o.n2, o.n, round(o.n * 100.0 / v_multi, 1)
  from ordered o order by o.n desc, o.n1, o.n2 limit p_limit;
end;
$$;

-- ───────────────────────── Catálogo para exportar (bloque 86) ─────────────────────────
-- Mismas columnas que catalogToCsv en la app. Solo un admin ve filas.
create view catalog_export with (security_invoker = true) as
with c as (
  select p.*, pos_unit_cost(p.id) as unit_cost from products p
)
select c.id as product_id, c.barcode, c.name, c.price_cents, c.stock, c.category, c.unit_cost as cost_cents, c.min_stock,
       c.unit, c.active, sp.name as supplier_name,
       (select string_agg(pc.code, ' ' order by pc.created_at, pc.code) from product_codes pc where pc.product_id = c.id) as extra_codes,
       c.plu, pos_is_combo(c.id) as is_combo,
       case when c.unit_cost is null then null
            when c.price_cents > 0 then round((c.price_cents - c.unit_cost) * 100.0 / c.price_cents, 1)
            when c.unit_cost > 0 then -100.0 else 0.0 end as margin_pct
from c left join suppliers sp on sp.id = c.supplier_id
where is_admin();

revoke execute on function customer_visit(doc_type, text), report_product_pairs(date, date, integer, integer) from public, anon;
grant execute on function customer_visit(doc_type, text), report_product_pairs(date, date, integer, integer) to authenticated;
grant select on catalog_export to authenticated;
