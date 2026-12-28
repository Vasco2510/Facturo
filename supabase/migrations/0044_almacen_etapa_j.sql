-- 0044 · Bloque 167 (SQL de la Etapa J: el Almacén). Mismas reglas que la app:
-- - Permisos nuevos «Ver el almacén» (ver_almacen) y «Armar pedidos» (armar_pedidos), al final del catálogo
--   (src/domain/permissions.ts). El admin nace con todos (pos_default_permissions ya usa el catálogo completo).
--   Quien ya veía el Almacén los recibe una sola vez, como la migración local de la versión 23
--   (withAlmacenPermissions): «armar pedidos» quien registraba compras; «ver el almacén» quien tenía registrar_compras,
--   ajustar_stock, ver_reportes o cambiar_precios.
-- - purchase_doc_lines.expires_on: vencimiento del lote que llega; save_purchase_draft lo guarda y apply_purchase_doc lo
--   pasa a la recepción (stock_movements.expires_on), igual que applyPurchaseDoc en los dos repositorios.
-- - almacen_lots(): lotes reconstruidos con el mismo repaso FEFO de src/domain/stockLots.ts (vista stock_lots).
-- - Vistas lot_expiry (vencidos y por vencer en 30 días, por tramo), sales_projection (proyección simple: semanas
--   completas ponderadas N…1, sin índice por día de la semana) y overstock (cobertura > 60 días o sin venta).
--   Todas pasan por funciones que piden «ver el almacén» (o, los lotes, ajustar stock / registrar compras).

-- ───────────────────────── Permisos ─────────────────────────

create or replace function permission_catalog() returns table (id text, module text, label text, ord integer)
language sql immutable as $$
  select c.id, c.module, c.label, c.ord::integer from (values
    ('vender', 'caja', 'Vender', 1),
    ('consultar_precios', 'caja', 'Consultar precios', 2),
    ('ver_historial', 'caja', 'Ver historial de ventas', 3),
    ('anular_devolver', 'caja', 'Anular y devolver', 4),
    ('descuentos', 'caja', 'Dar descuentos', 5),
    ('productos', 'vitrina', 'Ver y editar productos', 6),
    ('cambiar_precios', 'vitrina', 'Cambiar precios', 7),
    ('ajustar_stock', 'vitrina', 'Ajustar stock', 8),
    ('importar_lote', 'vitrina', 'Importar en lote', 9),
    ('registrar_compras', 'cuentas', 'Registrar compras', 10),
    ('ver_movimiento_dia', 'cuentas', 'Ver el movimiento del día', 11),
    ('ver_finanzas', 'finanzas', 'Ver finanzas', 12),
    ('registrar_finanzas', 'finanzas', 'Registrar y corregir finanzas', 13),
    ('ver_reportes', 'reportes', 'Ver reportes', 14),
    ('configuracion', 'negocio', 'Configuración del negocio', 15),
    ('respaldo', 'negocio', 'Respaldo y restauración', 16),
    ('gestionar_equipo', 'equipo', 'Gestionar el equipo', 17),
    ('ver_almacen', 'almacen', 'Ver el almacén', 18),
    ('armar_pedidos', 'almacen', 'Armar pedidos', 19)
  ) as c(id, module, label, ord)
  order by c.ord
$$;

-- withAlmacenPermissions: agrega las casillas del Almacén que equivalen a lo que la persona ya veía.
create or replace function pos_with_almacen_permissions(p jsonb) returns jsonb
language sql immutable as $$
  select pos_clean_permissions(
    p
    || case when p ? 'registrar_compras' then '["armar_pedidos"]'::jsonb else '[]'::jsonb end
    || case when p ?| array['registrar_compras', 'ajustar_stock', 'ver_reportes', 'cambiar_precios'] then '["ver_almacen"]'::jsonb else '[]'::jsonb end
  )
$$;

-- aprobado-borra-datos: no borra nada, solo agrega las 2 casillas nuevas a quien ya veía esas pantallas (db-apply respalda antes)
update profiles set permissions = case when role::text = 'owner' then to_jsonb(pos_permission_ids()) else pos_with_almacen_permissions(permissions) end;
-- aprobado-borra-datos: igual para las invitaciones pendientes (no borra nada)
update team_invites set permissions = pos_with_almacen_permissions(permissions);

-- Puede ver los lotes: el Resumen del Almacén o Inventario › Vencimientos.
create or replace function pos_can_see_lots() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select has_permission('ver_almacen') or has_permission('ajustar_stock') or has_permission('registrar_compras')
$$;

-- ───────────────────────── Vencimiento en la línea del comprobante ─────────────────────────

alter table purchase_doc_lines add column if not exists expires_on date;

-- Igual que en la 0021, más el vencimiento de cada línea.
create or replace function save_purchase_draft(p_doc jsonb) returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
  v_id uuid;
  v_type text := p_doc->>'type';
  v_ruc text := regexp_replace(coalesce(p_doc->>'supplier_ruc', ''), '\s+', '', 'g');
  v_name text := btrim(regexp_replace(coalesce(p_doc->>'supplier_name', ''), '\s+', ' ', 'g'));
  v_supplier uuid;
  v_number text := btrim(regexp_replace(coalesce(p_doc->>'number', ''), '\s+', ' ', 'g'));
  v_issued date;
  v_condition text := coalesce(nullif(p_doc->>'condition', ''), 'contado');
  v_due date;
  v_base integer;
  v_igv integer;
  v_total integer;
  v_incl boolean;
  v_note text := nullif(btrim(coalesce(p_doc->>'note', '')), '');
  v_lines jsonb := coalesce(p_doc->'lines', '[]');
  l jsonb;
  v_pos integer := 0;
  v_product uuid;
  v_qty numeric;
  v_unit integer;
  v_amount integer;
  v_exp date;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'Comprobante inválido'; end if;
  if v_type is null or v_type not in ('factura', 'boleta', 'nota_venta', 'guia') then raise exception 'Tipo de comprobante desconocido'; end if;
  if v_ruc <> '' and v_ruc !~ '^\d{11}$' then raise exception 'El RUC tiene 11 dígitos'; end if;
  if char_length(v_name) > 100 then raise exception 'La razón social puede tener hasta 100 caracteres'; end if;
  if v_number <> '' and v_type <> 'nota_venta' then v_number := coalesce(pos_normalize_doc_number(v_number), upper(v_number)); end if;
  if char_length(v_number) > 20 then raise exception 'El número puede tener hasta 20 caracteres'; end if;
  v_issued := pos_json_day(p_doc->>'issued_on', 'Fecha de emisión inválida');
  if v_condition not in ('contado', 'credito') then raise exception 'Condición de pago desconocida'; end if;
  if v_condition = 'credito' then v_due := pos_json_day(p_doc->>'due_on', 'Fecha de vencimiento inválida'); end if;
  begin
    v_base := coalesce(pos_json_cents(p_doc->'base_cents'), 0);
    v_igv := coalesce(pos_json_cents(p_doc->'igv_cents'), 0);
    v_total := coalesce(pos_json_cents(p_doc->'total_cents'), 0);
  exception when others then
    raise exception 'Los montos deben ser cero o más, en céntimos';
  end;
  v_incl := case when jsonb_typeof(p_doc->'lines_include_igv') = 'boolean' then (p_doc->>'lines_include_igv')::boolean
                 else v_type <> 'factura' end;
  if jsonb_typeof(v_lines) <> 'array' then raise exception 'Las líneas deben ser una lista'; end if;
  if jsonb_array_length(v_lines) > 200 then raise exception 'Un comprobante puede tener hasta 200 líneas'; end if;
  if char_length(v_note) > 200 then raise exception 'La nota puede tener hasta 200 caracteres'; end if;
  if nullif(btrim(coalesce(p_doc->>'supplier_id', '')), '') is not null then
    begin
      v_supplier := btrim(p_doc->>'supplier_id')::uuid;
    exception when others then
      raise exception 'Proveedor no encontrado';
    end;
    if not exists (select 1 from suppliers where id = v_supplier) then raise exception 'Proveedor no encontrado'; end if;
  end if;

  if p_doc ? 'id' and jsonb_typeof(p_doc->'id') = 'string' then
    begin
      v_id := (p_doc->>'id')::uuid;
    exception when others then
      raise exception 'Comprobante no encontrado';
    end;
    select * into d from purchase_docs where id = v_id for update;
    if not found then raise exception 'Comprobante no encontrado'; end if;
    if d.status <> 'borrador' then raise exception 'El comprobante ya está %: no se puede editar', d.status; end if;
    update purchase_docs set type = v_type, supplier_ruc = v_ruc, supplier_name = v_name, supplier_id = v_supplier,
      number = v_number, issued_on = v_issued, condition = v_condition, due_on = v_due, base_cents = v_base,
      igv_cents = v_igv, total_cents = v_total, lines_include_igv = v_incl, note = v_note, updated_at = now()
    where id = v_id returning * into d;
    delete from purchase_doc_lines where doc_id = v_id;
  else
    insert into purchase_docs (type, supplier_ruc, supplier_name, supplier_id, number, issued_on, condition, due_on,
                               base_cents, igv_cents, total_cents, lines_include_igv, note, created_by, created_by_name)
    values (v_type, v_ruc, v_name, v_supplier, v_number, v_issued, v_condition, v_due, v_base, v_igv, v_total, v_incl,
            v_note, auth.uid(), pos_my_name())
    returning * into d;
    perform pos_log('producto', 'Empezó el comprobante de compra ' || pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents));
  end if;

  for l in select e from jsonb_array_elements(v_lines) e loop
    v_pos := v_pos + 1;
    if jsonb_typeof(l) <> 'object' or coalesce(l->>'product_id', '') !~ '^[0-9a-fA-F-]{36}$' then
      raise exception 'Cada línea necesita un producto';
    end if;
    v_product := (l->>'product_id')::uuid;
    if not exists (select 1 from products where id = v_product) then raise exception 'Producto no encontrado'; end if;
    if coalesce(jsonb_typeof(l->'quantity'), '') <> 'number' then
      raise exception 'La cantidad de cada línea debe ser mayor que cero';
    end if;
    if round((l->>'quantity')::numeric, 3) <= 0 then raise exception 'La cantidad de cada línea debe ser mayor que cero'; end if;
    v_qty := round((l->>'quantity')::numeric, 3);
    begin
      v_unit := pos_json_cents(l->'unit_cost_cents');
    exception when others then
      raise exception 'El costo unitario debe ser cero o más, en céntimos';
    end;
    if v_unit is null then raise exception 'El costo unitario debe ser cero o más, en céntimos'; end if;
    begin
      v_amount := pos_json_cents(l->'amount_cents');
    exception when others then
      raise exception 'El importe de la línea debe ser cero o más, en céntimos';
    end;
    -- Bloque 167: vencimiento del lote que llega (opcional), «AAAA-MM-DD».
    v_exp := null;
    if nullif(btrim(coalesce(l->>'expires_on', '')), '') is not null then
      v_exp := pos_json_day(l->>'expires_on', 'Fecha de vencimiento inválida');
    end if;
    insert into purchase_doc_lines (doc_id, position, product_id, quantity, unit_cost_cents, amount_cents, expires_on)
    values (d.id, v_pos, v_product, v_qty, v_unit, v_amount, v_exp);
  end loop;
  return d;
end;
$$;

-- Igual que en la 0021: además pasa el vencimiento de la línea a la recepción (abre el lote con fecha).
create or replace function apply_purchase_doc(p_id uuid, p_update_costs uuid[] default '{}')
returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
  v_problem text;
  v_receipt uuid := gen_random_uuid();
  v_ref text;
  v_note text;
  v_count integer;
  l purchase_doc_lines;
  o record;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  -- Uno a la vez: el chequeo de repetidos mira los demás comprobantes.
  perform pg_advisory_xact_lock(hashtext('pos.purchase_docs'));
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.status = 'aplicado' then raise exception 'Este comprobante ya está aplicado: no se aplica dos veces'; end if;
  if d.status = 'anulado' then raise exception 'Este comprobante está anulado: regístralo de nuevo si corresponde'; end if;
  select c.message into v_problem from purchase_doc_checks(p_id) c where not c.ok and c.level = 'error' order by c.ord limit 1;
  if v_problem is not null then raise exception 'No se puede aplicar: %', v_problem; end if;

  v_ref := pos_purchase_doc_reference(d.type, d.number);
  v_note := concat_ws(' · ', 'Recepción', nullif(d.supplier_name, ''), 'doc. ' || v_ref);
  select count(*) into v_count from purchase_doc_lines where doc_id = p_id;
  for l in select * from purchase_doc_lines where doc_id = p_id order by position loop
    perform 1 from products where id = l.product_id for update;
    perform pos_move_stock(l.product_id, 'purchase', l.quantity, null, v_note);
    update stock_movements set receipt_id = v_receipt, supplier = nullif(d.supplier_name, ''), document = v_ref, purchase_doc_id = d.id,
           expires_on = l.expires_on
    where id = (select id from stock_movements where product_id = l.product_id and receipt_id is null
                order by created_at desc, id desc limit 1);
  end loop;
  perform pos_log('producto', format('Aplicó %s: ingresaron %s %s', pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents),
                                     v_count, case when v_count = 1 then 'producto' else 'productos' end));

  for o in select * from purchase_cost_offers(p_id) c where c.changed and c.product_id = any (coalesce(p_update_costs, '{}')) loop
    update products set cost_cents = o.new_cents where id = o.product_id;
    perform pos_log('producto', format('%s (%s)', pos_cost_change_text(o.name, o.current_cents, o.new_cents), v_ref));
  end loop;

  update purchase_docs set status = 'aplicado', applied_at = now(), applied_by = auth.uid(), applied_by_name = pos_my_name(),
         receipt_id = v_receipt, updated_at = now()
  where id = p_id returning * into d;
  return d;
end;
$$;

-- ───────────────────────── Lotes (mismo repaso que src/domain/stockLots.ts) ─────────────────────────
-- Cada lote es un objeto jsonb: id, src (anterior/recepcion/ajuste), exp (AAAA-MM-DD o null), at (época en segundos;
-- -1 = sin movimientos), rq (recibido), rem (lo que queda) y los datos de la recepción.

-- Orden FEFO (drawOrder): «anterior» → con fecha (la más próxima primero) → sin fecha (el más antiguo primero).
-- Con p_dated_first (merma «vencido»): con fecha → «anterior» → sin fecha.
create or replace function pos_lot_rank(l jsonb, p_dated_first boolean) returns integer
language sql immutable as $$
  select case when p_dated_first then (case when l->>'exp' is not null then 0 when l->>'src' = 'anterior' then 1 else 2 end)
              else (case when l->>'src' = 'anterior' then 0 when l->>'exp' is not null then 1 else 2 end) end
$$;

-- Descuenta p_qty de los lotes en orden FEFO. Devuelve {lots, taken: [{i, q}]} (i = posición del lote, desde 0).
-- Lo que no alcanza se pierde (stock negativo), como en la app.
create or replace function pos_lot_draw(p_lots jsonb, p_qty numeric, p_dated_first boolean) returns jsonb
language plpgsql immutable as $$
declare
  v_lots jsonb := p_lots;
  v_taken jsonb := '[]';
  v_left numeric := round(p_qty, 3);
  v_take numeric;
  r record;
begin
  for r in
    select (e.ord - 1)::integer as i, e.l
    from jsonb_array_elements(p_lots) with ordinality as e(l, ord)
    order by pos_lot_rank(e.l, p_dated_first), e.l->>'exp' nulls last, (e.l->>'at')::numeric, e.ord
  loop
    exit when v_left <= 0;
    continue when (v_lots->r.i->>'rem')::numeric <= 0;
    v_take := round(least((v_lots->r.i->>'rem')::numeric, v_left), 3);
    v_lots := jsonb_set(v_lots, array[r.i::text, 'rem'], to_jsonb(round((v_lots->r.i->>'rem')::numeric - v_take, 3)));
    v_left := round(v_left - v_take, 3);
    v_taken := v_taken || jsonb_build_object('i', r.i, 'q', v_take);
  end loop;
  return jsonb_build_object('lots', v_lots, 'taken', v_taken);
end;
$$;

-- Lotes de un producto con lo que queda de cada uno (sin los agotados), en orden FEFO.
create or replace function pos_product_lots(p_product uuid)
returns table (lot_id text, product_id uuid, source text, expires_on date, received_at timestamptz, received_qty numeric,
               remaining_qty numeric, receipt_id uuid, supplier text, document text, purchase_doc_id uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_stock numeric;
  v_lots jsonb;
  v_sales jsonb := '{}';
  v_res jsonb;
  v_first stock_movements;
  v_open numeric := 0;
  v_left numeric;
  v_back numeric;
  v_total numeric;
  m stock_movements;
  d record;
begin
  select greatest(0, p.stock) into v_stock from products p where p.id = p_product;
  if not found then return; end if;
  select * into v_first from stock_movements sm where sm.product_id = p_product order by sm.created_at, sm.id limit 1;
  if found then v_open := greatest(0, round(v_first.stock_after - v_first.quantity, 3)); end if;
  v_lots := jsonb_build_array(jsonb_build_object(
    'id', p_product::text || ':anterior', 'src', 'anterior', 'exp', null,
    'at', coalesce(extract(epoch from v_first.created_at), -1), 'rq', v_open, 'rem', v_open));

  for m in select * from stock_movements sm where sm.product_id = p_product order by sm.created_at, sm.id loop
    if m.quantity < 0 then
      v_res := pos_lot_draw(v_lots, -m.quantity, coalesce(m.waste_reason = 'vencido', false));
      v_lots := v_res->'lots';
      if m.sale_id is not null then
        v_sales := jsonb_set(v_sales, array[m.sale_id::text], coalesce(v_sales->(m.sale_id::text), '[]') || (v_res->'taken'));
      end if;
      continue;
    end if;
    continue when m.quantity = 0;
    if m.type::text = 'purchase' then
      v_lots := v_lots || jsonb_build_object(
        'id', m.id::text, 'src', 'recepcion', 'exp', to_char(m.expires_on, 'YYYY-MM-DD'), 'at', extract(epoch from m.created_at),
        'rq', m.quantity, 'rem', m.quantity, 'receipt', m.receipt_id, 'supplier', m.supplier, 'document', m.document,
        'doc', m.purchase_doc_id);
      continue;
    end if;
    v_left := m.quantity;
    if m.sale_id is not null and v_sales ? (m.sale_id::text) then
      -- Vuelve primero al lote de fecha más lejana (orden FEFO al revés).
      for d in
        select (t.ord - 1)::integer as k, (t.x->>'i')::integer as i, (t.x->>'q')::numeric as q
        from jsonb_array_elements(v_sales->(m.sale_id::text)) with ordinality as t(x, ord)
        order by pos_lot_rank(v_lots->((t.x->>'i')::integer), false) desc, v_lots->((t.x->>'i')::integer)->>'exp' desc nulls first,
                 (v_lots->((t.x->>'i')::integer)->>'at')::numeric desc, t.ord
      loop
        exit when v_left <= 0;
        v_back := round(least(d.q, v_left), 3);
        continue when v_back <= 0;
        v_lots := jsonb_set(v_lots, array[d.i::text, 'rem'], to_jsonb(round((v_lots->d.i->>'rem')::numeric + v_back, 3)));
        v_sales := jsonb_set(v_sales, array[m.sale_id::text, d.k::text, 'q'], to_jsonb(round(d.q - v_back, 3)));
        v_left := round(v_left - v_back, 3);
      end loop;
    end if;
    if v_left > 0 then
      v_lots := v_lots || jsonb_build_object('id', m.id::text, 'src', 'ajuste', 'exp', null, 'at', extract(epoch from m.created_at),
                                             'rq', v_left, 'rem', v_left);
    end if;
  end loop;

  -- Cuadrar con el stock real: si falta, al lote «anterior»; si sobra, se descuenta como una venta.
  select coalesce(sum((l->>'rem')::numeric), 0) into v_total from jsonb_array_elements(v_lots) l;
  if v_stock > v_total then
    v_lots := jsonb_set(v_lots, '{0,rem}', to_jsonb(round((v_lots->0->>'rem')::numeric + v_stock - v_total, 3)));
    v_lots := jsonb_set(v_lots, '{0,rq}', to_jsonb(round((v_lots->0->>'rq')::numeric + v_stock - v_total, 3)));
  elsif v_total > v_stock then
    v_lots := pos_lot_draw(v_lots, v_total - v_stock, false)->'lots';
  end if;

  return query
    select l->>'id', p_product, l->>'src', (l->>'exp')::date,
           case when (l->>'at')::numeric < 0 then null else to_timestamp((l->>'at')::numeric) end,
           (l->>'rq')::numeric, (l->>'rem')::numeric, (l->>'receipt')::uuid, l->>'supplier', l->>'document', (l->>'doc')::uuid
    from jsonb_array_elements(v_lots) with ordinality as e(l, ord)
    where (l->>'rem')::numeric > 0
    order by pos_lot_rank(l, false), l->>'exp' nulls last, (l->>'at')::numeric, e.ord;
end;
$$;

-- Lotes con stock de todos los productos activos, con su valor a costo (stockLots + lotValueCents).
create or replace function almacen_lots()
returns table (lot_id text, product_id uuid, name text, source text, expires_on date, received_at timestamptz, received_qty numeric,
               remaining_qty numeric, value_cents integer, receipt_id uuid, supplier text, document text, purchase_doc_id uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pos_can_see_lots() then raise exception 'No tienes permiso para ver el almacén'; end if;
  return query
    select l.lot_id, p.id, p.name, l.source, l.expires_on, l.received_at, l.received_qty, l.remaining_qty,
           case when c.cost is null then null else round(c.cost * l.remaining_qty)::integer end,
           l.receipt_id, l.supplier, l.document, l.purchase_doc_id
    from products p
    cross join lateral pos_product_lots(p.id) l
    cross join lateral (select pos_unit_cost(p.id) as cost) c
    where p.active
    order by p.name, p.id;
end;
$$;

create or replace view stock_lots with (security_invoker = true) as select * from almacen_lots();

-- Tramo de un lote por días que le quedan (bucketOf): vencido, 7, 15 o 30 días; más lejos = null.
create or replace function pos_expiry_bucket(p_days integer) returns text
language sql immutable as $$
  select case when p_days < 0 then 'vencido' when p_days <= 7 then 'd7' when p_days <= 15 then 'd15' when p_days <= 30 then 'd30' end
$$;

-- Vencidos y por vencer en 30 días (Almacén › Resumen e Inventario › Vencimientos).
create or replace view lot_expiry with (security_invoker = true) as
select l.lot_id, l.product_id, l.name, l.expires_on, l.expires_on - pos_lima_today() as days_left,
       pos_expiry_bucket(l.expires_on - pos_lima_today()) as bucket, l.remaining_qty, l.value_cents, l.supplier, l.document
from almacen_lots() l
where l.expires_on is not null and pos_expiry_bucket(l.expires_on - pos_lima_today()) is not null
order by l.expires_on, l.name;

-- ───────────────────────── Proyección simple y sobrestock ─────────────────────────
-- Venta esperada por día de cada producto activo (projectSales sin índice por día de la semana): semanas completas de
-- historial hasta ayer (hasta p_weeks), ponderadas N…1 hacia la más reciente; con menos de una semana, el promedio de
-- los días que hay. Días hasta agotarse = stock ÷ venta por día, hacia arriba (más de 365 = null).
create or replace function almacen_projection(p_weeks integer default 8)
returns table (product_id uuid, name text, stock numeric, per_day numeric, weeks integer, confidence text, days_to_stockout integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_end date := pos_lima_today() - 1;
  v_first date;
  v_span integer := 0;
  v_weeks integer;
  v_buckets integer;
  v_days integer;
  v_start date;
begin
  if not (has_permission('ver_almacen') or has_permission('armar_pedidos') or has_permission('ver_reportes')) then
    raise exception 'No tienes permiso para ver el almacén';
  end if;
  if p_weeks is null or p_weeks < 1 or p_weeks > 52 then raise exception 'Semanas de historial: de 1 a 52'; end if;
  select min((s.created_at at time zone 'America/Lima')::date) into v_first from sales s where s.status <> 'voided';
  if v_first is not null and v_first <= v_end then v_span := v_end - v_first + 1; end if;
  v_weeks := least(p_weeks, v_span / 7);
  v_buckets := case when v_weeks > 0 then v_weeks when v_span > 0 then 1 else 0 end;
  v_days := case when v_weeks > 0 then 7 else v_span end;
  v_start := pos_lima_today() - (case when v_weeks > 0 then v_weeks * 7 else v_span end);
  return query
    with sold as (
      select l.product_id, (v_end - (l.sold_at at time zone 'America/Lima')::date) / greatest(v_days, 1) as k, l.quantity
      from pos_sold_lines(v_start, v_end) l
    ), wk as (
      select s.product_id, s.k, greatest(0, sum(s.quantity)) as q from sold s group by s.product_id, s.k
    ), pd as (
      select w.product_id, round(sum(w.q * (v_buckets - w.k)) / (v_buckets * (v_buckets + 1) / 2.0) / v_days, 3) as per_day
      from wk w where v_buckets > 0 group by w.product_id
    )
    select p.id, p.name, p.stock, coalesce(pd.per_day, 0), v_weeks,
           case when v_weeks >= 4 then 'alta' when v_weeks >= 2 then 'media' else 'poco-historial' end,
           case when coalesce(pd.per_day, 0) <= 0 then null
                when p.stock <= 0 then 0
                when ceil(p.stock / pd.per_day) <= 365 then ceil(p.stock / pd.per_day)::integer end
    from products p left join pd on pd.product_id = p.id
    where p.active
    order by p.name, p.id;
end;
$$;

create or replace view sales_projection with (security_invoker = true) as select * from almacen_projection(8);

-- Sobrestock (overstockList): activos con stock, que no son combo, con cobertura > p_days días o sin venta.
create or replace function almacen_overstock(p_days integer default 60)
returns table (product_id uuid, name text, stock numeric, per_day numeric, cover_days integer, value_cents integer, on_offer boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_days is null or p_days < 1 then raise exception 'Días de cobertura: 1 o más'; end if;
  return query
    select p.id, p.name, p.stock, j.per_day,
           case when j.per_day > 0 then round(p.stock / j.per_day)::integer end,
           case when c.cost is null then null else round(c.cost * p.stock)::integer end,
           exists (select 1 from promotions pr where pr.product_id = p.id and pr.active
                   and (pr.from_day is null or pr.from_day <= pos_lima_today()) and (pr.to_day is null or pr.to_day >= pos_lima_today()))
    from almacen_projection(8) j
    join products p on p.id = j.product_id
    cross join lateral (select pos_unit_cost(p.id) as cost) c
    where p.stock > 0 and not pos_is_combo(p.id) and (j.per_day <= 0 or round(p.stock / j.per_day) > p_days)
    order by coalesce(case when c.cost is null then null else round(c.cost * p.stock) end, 0) desc,
             (j.per_day <= 0) desc, p.name;
end;
$$;

create or replace view overstock with (security_invoker = true) as select * from almacen_overstock(60);

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke execute on function pos_with_almacen_permissions(jsonb), pos_can_see_lots(), pos_lot_rank(jsonb, boolean),
  pos_lot_draw(jsonb, numeric, boolean), pos_product_lots(uuid), almacen_lots(), pos_expiry_bucket(integer),
  almacen_projection(integer), almacen_overstock(integer) from public, anon;
-- Lo interno (lotes de un producto sin revisar permiso) no se llama desde la app.
revoke execute on function pos_product_lots(uuid), pos_lot_draw(jsonb, numeric, boolean) from authenticated;
grant execute on function pos_with_almacen_permissions(jsonb), pos_can_see_lots(), pos_lot_rank(jsonb, boolean),
  almacen_lots(), pos_expiry_bucket(integer), almacen_projection(integer), almacen_overstock(integer) to authenticated;
revoke all on table stock_lots, lot_expiry, sales_projection, overstock from anon;
grant select on table stock_lots, lot_expiry, sales_projection, overstock to authenticated;
