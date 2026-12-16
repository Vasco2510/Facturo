-- Decimocuarta tanda (bloques 95 a 98): buscar ventas, reporte de turnos y cuadres, revisión del catálogo y ventas
-- por proveedor. Mismas reglas que la app (src/domain/saleSearch.ts, shiftReport.ts, catalogReview.ts, supplierSales.ts).
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.

-- ───────────────────────── Buscar ventas (bloque 95) ─────────────────────────
-- Según lo escrito:
-- - "#123" o un número de hasta 5 cifras: el ticket con ese número (o el ticket unido con ese número de origen).
-- - 6 o más cifras: el ticket, un documento del cliente que empieza así o un código de barras exacto.
-- - un monto con decimales ("12.50", "S/ 12,5"): ventas con ese total.
-- - texto: nombre del cliente o de un producto (sin mayúsculas ni tildes), un código exacto o el nombre del cajero.
-- Para todo el personal; incluye anuladas (el historial las muestra). De la más nueva a la más vieja.
create or replace function search_sales(p_query text, p_limit integer default 100)
returns table (sale_id uuid, number bigint, created_at timestamptz, status sale_status, total_cents integer,
               customer_doc text, customer_name text, cashier_name text, kind text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  q text := btrim(coalesce(p_query, ''));
  v_kind text;
  v_num bigint;
  v_cents integer;
  v_text text;
begin
  if not is_staff() then raise exception 'Solo el personal busca ventas'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'Elige entre 1 y 500 resultados'; end if;
  if q = '' then return; end if;
  if char_length(q) > 60 then raise exception 'La búsqueda es muy larga'; end if;
  if q ~ '^#\d{1,18}$' then v_kind := 'ticket'; v_num := substr(q, 2)::bigint;
  elsif q ~ '^\d{1,18}$' then v_kind := case when char_length(q) >= 6 then 'documento' else 'ticket' end; v_num := q::bigint;
  elsif q ~* '^(s/\s*)?\d{1,9}[.,]\d{1,2}$' then
    v_kind := 'monto';
    v_text := replace(regexp_replace(q, '^[sS]/\s*', ''), ',', '.');
    v_cents := round(v_text::numeric * 100)::integer;
  else v_kind := 'texto'; v_text := pos_reason_key(q);
  end if;
  return query
  select s.id, s.number, s.created_at, s.status, s.total_cents, c.doc_number, c.name, pr.display_name, v_kind
  from sales s
  left join customers c on c.id = s.customer_id
  left join profiles pr on pr.id = s.cashier_id
  where case v_kind
    when 'ticket' then s.number = v_num or s.merged_from_number = v_num
    when 'documento' then s.number = v_num or c.doc_number like q || '%'
                          or exists (select 1 from sale_items si where si.sale_id = s.id and si.barcode = q)
    when 'monto' then s.total_cents = v_cents
    else position(v_text in pos_reason_key(c.name)) > 0
         or exists (select 1 from sale_items si where si.sale_id = s.id and (position(v_text in pos_reason_key(si.name)) > 0 or si.barcode = q))
         or pos_reason_key(pr.display_name) = v_text
  end
  order by s.created_at desc, s.number desc
  limit p_limit;
end;
$$;

-- ───────────────────────── Turnos y diferencias de caja (bloque 96) ─────────────────────────
-- Turnos cerrados cuyo cierre (hora de Lima) cae en [p_from, p_to], por quien abrió el turno. short_cents es la suma
-- de faltantes en positivo; net_cents, sobrantes menos faltantes. Primero quien más faltante tiene.
create or replace function report_shifts(p_from date, p_to date)
returns table (cashier text, shifts bigint, exact bigint, short_cents bigint, over_cents bigint, net_cents bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  select cs.opened_by_name, count(*),
         count(*) filter (where cs.difference_cents = 0),
         coalesce(sum(-cs.difference_cents) filter (where cs.difference_cents < 0), 0)::bigint,
         coalesce(sum(cs.difference_cents) filter (where cs.difference_cents > 0), 0)::bigint,
         sum(cs.difference_cents)::bigint
  from cash_shifts cs
  where cs.closed_at is not null and (cs.closed_at at time zone 'America/Lima')::date between p_from and p_to
  group by cs.opened_by_name
  order by 4 desc, 1;
end;
$$;

-- ───────────────────────── Revisión del catálogo (bloque 97) ─────────────────────────
-- Dígito de control GS1 (EAN-8, UPC-A, EAN-13, GTIN-14). Otro largo o con letras: no aplica (null).
create or replace function pos_gs1_valid(p_code text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select case when p_code !~ '^(\d{8}|\d{12,14})$' then null else
    (10 - (select sum(substr(reverse(left(p_code, -1)), i, 1)::integer * case when i % 2 = 1 then 3 else 1 end)
           from generate_series(1, char_length(p_code) - 1) i) % 10) % 10 = right(p_code, 1)::integer
  end
$$;

-- Productos activos con: sin costo (un combo, si a alguna parte le falta), sin categoría, un código EAN/UPC con el
-- dígito de control mal (también los códigos extra) o el nombre repetido en otro activo (sin mayúsculas, tildes ni espacios).
create view catalog_review with (security_invoker = true) as
with a as (
  select p.id, p.barcode, p.name, p.category, pos_unit_cost(p.id) as unit_cost, pos_reason_key(p.name) as k
  from products p where p.active and is_admin()
), d as (
  select a.*,
         (select array_agg(x.code order by x.code) from (
            select a.barcode as code union all select pc.code from product_codes pc where pc.product_id = a.id) x
          where pos_gs1_valid(x.code) = false) as bad_codes,
         count(*) over (partition by a.k) as same_name
  from a
), i as (
  select d.*, array_remove(array[
           case when d.unit_cost is null then 'sin-costo' end,
           case when nullif(btrim(coalesce(d.category, '')), '') is null then 'sin-categoria' end,
           case when d.bad_codes is not null then 'codigo' end,
           case when d.same_name > 1 then 'repetido' end], null) as issues
  from d
)
select i.id as product_id, i.barcode, i.name, i.issues, coalesce(i.bad_codes, '{}') as bad_codes
from i where cardinality(i.issues) > 0;

-- ───────────────────────── Ventas por proveedor (bloque 98) ─────────────────────────
-- Las líneas del reporte de ventas (report_lines) por el proveedor habitual de cada producto. Un combo cuenta como
-- combo, no por sus partes. margin_cents solo con los productos que tienen costo; without_cost cuenta los que no.
-- share_pct es la parte del neto total. "Sin proveedor" (supplier_id nulo) va al final.
create or replace function report_sales_by_supplier(p_from date, p_to date)
returns table (supplier_id uuid, supplier text, products bigint, quantity numeric, net_cents bigint, margin_cents bigint,
               without_cost bigint, share_pct numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador ve los reportes'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Revisa las fechas: "desde" debe ser anterior a "hasta"'; end if;
  return query
  with per_product as (
    select rl.product_id, sum(rl.quantity) as qty, sum(rl.net_cents) as net,
           case when bool_and(rl.cost_cents is not null) then sum(rl.net_cents) - sum(rl.cost_cents) end as margin
    from report_lines rl where rl.day between p_from and p_to
    group by rl.product_id
  ), g as (
    select sp.id as sid, coalesce(sp.name, 'Sin proveedor') as sname, count(*) as n, sum(pp.qty) as q, sum(pp.net)::bigint as net,
           sum(pp.margin)::bigint as margin, count(*) filter (where pp.margin is null) as wc
    from per_product pp left join products p on p.id = pp.product_id left join suppliers sp on sp.id = p.supplier_id
    group by sp.id, coalesce(sp.name, 'Sin proveedor')
  )
  select g.sid, g.sname, g.n, g.q, g.net, g.margin, g.wc,
         case when sum(g.net) over () > 0 then round(g.net * 100.0 / sum(g.net) over (), 1) else 0 end
  from g
  order by (g.sid is null), g.net desc, g.sname;
end;
$$;

revoke execute on function search_sales(text, integer), report_shifts(date, date), report_sales_by_supplier(date, date) from public, anon;
grant execute on function search_sales(text, integer), report_shifts(date, date), report_sales_by_supplier(date, date) to authenticated;
grant select on catalog_review to authenticated;
