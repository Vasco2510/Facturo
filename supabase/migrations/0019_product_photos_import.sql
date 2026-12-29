-- Etapa B (bloques 112 a 116): Vitrina. Fotos de productos e importar que crea y actualiza.
-- Mismas reglas que la app (src/domain/productPhoto.ts, importPlan.ts y csvImport.ts).
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.
--
-- Qué cambia:
-- - products.photo_path: archivo de la foto en el bucket privado "products", siempre dentro de la carpeta del
--   producto (<id del producto>/<archivo>). Lo cambia quien tiene «Ver y editar productos» (trigger de 0018).
-- - Bucket "products" (privado, máx. 1 MB, PNG/JPEG/WebP): lo lee todo el personal activo (la caja muestra la foto,
--   con URL firmada); sube, cambia y borra quien tiene «Ver y editar productos».
-- - import_products(filas, modo, aplicar): vista previa y aplicar en una sola función, con las mismas reglas de
--   planImport. Todo o nada: si una fila tiene error no se guarda ninguna.

-- ───────────────────────── Fotos de productos (bloque 112) ─────────────────────────

alter table products add column if not exists photo_path text;
alter table products add constraint products_photo_path_folder check (
  photo_path is null or (photo_path like (id::text || '/%') and photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$')
);

-- La bitácora de productos no mira la foto: este trigger lo anota aparte.
create or replace function products_photo_activity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pos_log('producto', new.name || ': ' || case
    when new.photo_path is null then 'quitó la foto'
    when old.photo_path is null then 'puso foto'
    else 'cambió la foto' end);
  return null;
end;
$$;
create trigger products_photo_activity after update of photo_path on products for each row
  when (new.photo_path is distinct from old.photo_path) execute function products_photo_activity();

-- Privado: las fotos no salen en el ticket, solo en la Vitrina y la caja (personal con sesión).
-- Sin SVG: puede llevar código; la app ya reduce la foto a 512 px.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('products', 'products', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- El nombre del archivo: <id del producto>/<archivo>, como photo_path.
create or replace function pos_product_photo_name_ok(p_name text) returns boolean
language sql immutable as $$
  select coalesce(p_name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$', false)
$$;

create policy "personal ve fotos de productos" on storage.objects for select to authenticated
  using (bucket_id = 'products' and is_staff());
create policy "productos sube fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'products' and has_permission('productos') and pos_product_photo_name_ok(name));
create policy "productos cambia fotos" on storage.objects for update to authenticated
  using (bucket_id = 'products' and has_permission('productos'))
  with check (bucket_id = 'products' and has_permission('productos') and pos_product_photo_name_ok(name));
create policy "productos borra fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'products' and has_permission('productos'));

-- ───────────────────────── Importar que crea y actualiza (bloques 114 a 116) ─────────────────────────

-- Número de una celda: nulo si viene vacía; 'NaN' si no es un número (la regla lo marca como inválido).
-- Acepta número JSON o texto con punto o coma decimal.
create or replace function pos_import_num(j jsonb) returns numeric
language plpgsql immutable as $$
declare v text;
begin
  if j is null or jsonb_typeof(j) = 'null' then return null; end if;
  if jsonb_typeof(j) = 'number' then return j::text::numeric; end if;
  if jsonb_typeof(j) <> 'string' then return 'NaN'; end if;
  v := replace(trim(j #>> '{}'), ',', '.');
  if v = '' then return null; end if;
  if v !~ '^-?\d+(\.\d+)?$' then return 'NaN'; end if;
  return v::numeric;
end;
$$;

-- Texto de una celda, sin espacios de más; nulo si viene vacía.
create or replace function pos_import_text(j jsonb) returns text
language sql immutable as $$
  select nullif(regexp_replace(trim(case when jsonb_typeof(j) in ('string', 'number') then j #>> '{}' end), '\s+', ' ', 'g'), '')
$$;

-- Cantidad como la muestra la app (String(roundQty(n))): 12, 1.5, 0.25.
create or replace function pos_qty_text(n numeric) returns text
language sql immutable as $$
  select trim_scale(round(n, 3))::text
$$;

-- Filas: lista de objetos {line, barcode, name, price_cents, stock, category, cost_cents, min_stock} (como ImportRow;
-- una celda vacía o que no viene = no cambia). Modo del stock de los que ya existen: 'conteo' («es lo que hay»,
-- ajuste por la diferencia) o 'llegada' («llegó», ingreso). Con p_apply = false solo devuelve la vista previa;
-- con true la vuelve a calcular con los datos de ahora y, si no hay errores y algo cambia, guarda todo o nada.
-- Devuelve una fila por fila del archivo: estado (nuevo / cambia / igual / error), cambios
-- [{field, before, after}] y errores (lista de textos), con los mismos textos que la app.
-- Abre la pantalla «Importar en lote»; precios, ajuste e ingreso piden además su permiso (como ImportAccess).
create or replace function import_products(p_rows jsonb, p_mode text, p_apply boolean default true)
returns table (line integer, barcode text, name text, status text, changes jsonb, errors jsonb)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_can_price boolean;
  v_can_stock boolean;
  v_can_receive boolean;
  r jsonb;
  i integer := 0;
  v_line integer;
  v_code text;
  v_name text;
  v_price numeric;
  v_stock numeric;
  v_cat text;
  v_cost numeric;
  v_min numeric;
  v_q numeric;
  v_err text[];
  v_chg jsonb;
  v_set jsonb;
  v_status text;
  v_seen jsonb := '{}';
  v_by_product jsonb := '{}';
  v_plan jsonb := '[]';
  p products;
  v_found boolean;
  v_tier wholesale_tiers;
  n_new integer := 0;
  n_upd integer := 0;
  n_eq integer := 0;
  n_err integer := 0;
  v_moves boolean := false;
  v_note text := case when p_mode = 'conteo' then 'Importación: es lo que hay' else 'Importación: llegó' end;
  v_id uuid;
  x jsonb;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if not has_permission('importar_lote') then raise exception 'No tienes permiso para importar en lote'; end if;
  if p_mode is null or p_mode not in ('conteo', 'llegada') then
    raise exception 'Elige qué significa el stock: conteo («es lo que hay») o llegada («llegó»)';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Las filas deben ser una lista'; end if;
  if jsonb_array_length(p_rows) = 0 then raise exception 'El archivo está vacío o solo tiene el encabezado.'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Máximo 5000 productos por archivo.'; end if;
  v_can_price := has_permission('cambiar_precios');
  v_can_stock := has_permission('ajustar_stock');
  v_can_receive := has_permission('registrar_compras');
  -- Una importación a la vez: el plan se calcula y se aplica con los mismos datos.
  perform pg_advisory_xact_lock(hashtext('pos.import_products'));

  -- ── Plan (planImport): qué pasa con cada fila ──
  for r in select e from jsonb_array_elements(p_rows) e loop
    i := i + 1;
    v_err := '{}';
    v_chg := '[]';
    v_set := '{}';
    if jsonb_typeof(r) <> 'object' then r := '{}'; end if;
    v_line := case when jsonb_typeof(r->'line') = 'number' then (r->>'line')::numeric::integer else i + 1 end;

    -- Lo que se ve sin mirar Productos (parseProductTable).
    v_code := coalesce(regexp_replace(case when jsonb_typeof(r->'barcode') in ('string', 'number') then r->>'barcode' end, '\s+', '', 'g'), '');
    if v_code = '' then v_err := array_append(v_err, 'falta el código'); end if;
    v_name := pos_import_text(r->'name');
    if char_length(v_name) > 80 then v_err := array_append(v_err, 'nombre muy largo (máx. 80)'); end if;
    v_price := pos_import_num(r->'price_cents');
    if v_price = 'NaN' or v_price <= 0 or v_price <> trunc(v_price) then v_err := array_append(v_err, 'precio inválido'); v_price := null; end if;
    v_stock := pos_import_num(r->'stock');
    if v_stock = 'NaN' or v_stock < 0 or v_stock <> round(v_stock, 3) then
      v_err := array_append(v_err, 'stock inválido (número desde 0)'); v_stock := null;
    end if;
    v_cat := pos_import_text(r->'category');
    v_cost := pos_import_num(r->'cost_cents');
    if v_cost = 'NaN' or v_cost < 0 or v_cost <> trunc(v_cost) then v_err := array_append(v_err, 'costo inválido'); v_cost := null; end if;
    v_min := pos_import_num(r->'min_stock');
    if v_min = 'NaN' or v_min < 0 or v_min <> trunc(v_min) then v_err := array_append(v_err, 'mínimo inválido'); v_min := null; end if;
    if v_code <> '' then
      if v_seen ? v_code then v_err := array_append(v_err, format('código repetido (fila %s)', v_seen->>v_code));
      else v_seen := v_seen || jsonb_build_object(v_code, v_line); end if;
    end if;

    -- Por código principal y luego por códigos extra, también entre los desactivados.
    v_found := false;
    if v_code <> '' then
      select pr.* into p from products pr where pr.barcode = v_code for update;
      v_found := found;
      if not v_found then
        select pr.* into p from product_codes c join products pr on pr.id = c.product_id where c.code = v_code for update of pr;
        v_found := found;
      end if;
    end if;

    if not v_found then
      -- Nuevo (planNew).
      if v_name is null then v_err := array_append(v_err, 'falta el nombre (producto nuevo)'); end if;
      if v_price is null then v_err := array_append(v_err, 'falta el precio (producto nuevo)'); end if;
      if coalesce(v_stock, 0) <> trunc(coalesce(v_stock, 0)) then
        v_err := array_append(v_err, 'stock inicial entero (el producto nuevo se vende por unidad)');
      end if;
      v_status := case when cardinality(v_err) > 0 then 'error' else 'nuevo' end;
      if v_status = 'nuevo' then
        v_set := jsonb_build_object('name', v_name, 'price_cents', v_price, 'stock', coalesce(v_stock, 0),
                                    'category', v_cat, 'cost_cents', v_cost, 'min_stock', v_min);
      end if;
      v_name := coalesce(v_name, '');
    else
      -- Ya existe (planExisting).
      if v_by_product ? p.id::text then
        if not exists (select 1 from unnest(v_err) e where e like 'código repetido%') then
          v_err := array_append(v_err, format('es el mismo producto de la fila %s', v_by_product->>p.id::text));
        end if;
      else
        v_by_product := v_by_product || jsonb_build_object(p.id::text, v_line);
      end if;
      if not p.active then v_err := array_append(v_err, format('«%s» está desactivado: actívalo en Productos antes de importarlo', p.name)); end if;
      if v_name is not null and v_name <> p.name then
        v_set := v_set || jsonb_build_object('name', v_name);
        v_chg := v_chg || jsonb_build_object('field', 'name', 'before', p.name, 'after', v_name);
      end if;
      if v_price is not null and v_price <> p.price_cents then
        if not v_can_price then v_err := array_append(v_err, 'no tienes permiso para cambiar precios'); end if;
        select w.* into v_tier from wholesale_tiers w where w.product_id = p.id and w.price_cents >= v_price order by w.min_qty limit 1;
        if found then
          v_err := v_err || format('Su precio por mayor desde %s (%s) dejaría de ser menor: cámbialo primero',
                                   pos_qty_text(v_tier.min_qty), pos_pen(v_tier.price_cents));
        end if;
        v_set := v_set || jsonb_build_object('price_cents', v_price);
        v_chg := v_chg || jsonb_build_object('field', 'price', 'before', pos_pen(p.price_cents), 'after', pos_pen(v_price::integer));
      end if;
      if v_cat is not null and v_cat <> coalesce(p.category, '') then
        v_set := v_set || jsonb_build_object('category', v_cat);
        v_chg := v_chg || jsonb_build_object('field', 'category', 'before', coalesce(p.category, '—'), 'after', v_cat);
      end if;
      if v_cost is not null and v_cost is distinct from p.cost_cents then
        v_set := v_set || jsonb_build_object('cost_cents', v_cost);
        v_chg := v_chg || jsonb_build_object('field', 'cost', 'before', coalesce(pos_pen(p.cost_cents), '—'), 'after', pos_pen(v_cost::integer));
      end if;
      if v_min is not null and v_min <> p.min_stock then
        v_set := v_set || jsonb_build_object('min_stock', v_min);
        v_chg := v_chg || jsonb_build_object('field', 'min', 'before', pos_qty_text(p.min_stock), 'after', pos_qty_text(v_min));
      end if;
      if v_stock is not null then
        v_q := case when p_mode = 'conteo' then round(v_stock - p.stock, 3) else v_stock end;
        if v_q <> 0 then
          if pos_is_combo(p.id) then v_err := array_append(v_err, 'un combo no tiene stock propio: ajusta sus partes');
          elsif p.unit = 'und' and v_stock <> trunc(v_stock) then v_err := array_append(v_err, 'stock entero (se vende por unidad)');
          end if;
          if p_mode = 'conteo' and not v_can_stock then v_err := array_append(v_err, 'no tienes permiso para ajustar stock'); end if;
          if p_mode = 'llegada' and not v_can_receive then v_err := array_append(v_err, 'no tienes permiso para registrar ingresos'); end if;
          v_set := v_set || jsonb_build_object('movement', v_q);
          v_chg := v_chg || jsonb_build_object('field', 'stock', 'before', pos_qty_text(p.stock), 'after', pos_qty_text(p.stock + v_q));
        end if;
      end if;
      v_status := case when cardinality(v_err) > 0 then 'error' when jsonb_array_length(v_chg) = 0 then 'igual' else 'cambia' end;
      v_name := coalesce(v_name, p.name);
    end if;

    case v_status when 'nuevo' then n_new := n_new + 1; when 'cambia' then n_upd := n_upd + 1;
                  when 'igual' then n_eq := n_eq + 1; else n_err := n_err + 1; end case;
    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'line', v_line, 'barcode', v_code, 'name', v_name, 'status', v_status, 'changes', v_chg, 'errors', to_jsonb(v_err),
      'product_id', case when v_found then p.id end, 'set', v_set));
  end loop;

  -- ── Aplicar: todo o nada (importPlanProblem) ──
  if p_apply then
    if n_err > 0 then
      raise exception 'Hay % fila% con error: corrige el archivo y vuelve a cargarlo (se importa todo o nada)',
        n_err, case when n_err = 1 then '' else 's' end;
    end if;
    if n_new + n_upd = 0 then raise exception 'No hay nada que crear ni cambiar: todo está igual'; end if;
    for x in select e from jsonb_array_elements(v_plan) e where e->>'status' in ('nuevo', 'cambia') loop
      begin
        if x->>'status' = 'nuevo' then
          insert into products (barcode, name, price_cents, category, cost_cents, min_stock, unit, active)
          values (x->>'barcode', x->'set'->>'name', (x->'set'->>'price_cents')::integer, x->'set'->>'category',
                  (x->'set'->>'cost_cents')::integer, coalesce((x->'set'->>'min_stock')::numeric, 0), 'und', true)
          returning id into v_id;
          if (x->'set'->>'stock')::numeric <> 0 then
            perform pos_move_stock(v_id, 'purchase', (x->'set'->>'stock')::numeric, null, 'Stock inicial (importación)');
          end if;
        else
          v_id := (x->>'product_id')::uuid;
          if (x->'set') - 'movement' <> '{}'::jsonb then
            -- El cambio de precio queda en price_changes con quien importó (trigger products_guard).
            update products pr set
              name = coalesce(x->'set'->>'name', pr.name),
              price_cents = coalesce((x->'set'->>'price_cents')::integer, pr.price_cents),
              category = coalesce(x->'set'->>'category', pr.category),
              cost_cents = coalesce((x->'set'->>'cost_cents')::integer, pr.cost_cents),
              min_stock = coalesce((x->'set'->>'min_stock')::numeric, pr.min_stock)
            where pr.id = v_id;
          end if;
          if x->'set' ? 'movement' then
            v_moves := true;
            perform pos_move_stock(v_id, (case when p_mode = 'conteo' then 'adjustment' else 'purchase' end)::movement_type,
                                   (x->'set'->>'movement')::numeric, null, v_note);
          end if;
        end if;
      exception when others then
        raise exception 'Fila % (%): %', x->>'line', x->>'barcode', sqlerrm;
      end;
    end loop;
    perform pos_log('producto', format('Importó productos: %s nuevo%s, %s actualizado%s%s%s',
      n_new, case when n_new = 1 then '' else 's' end, n_upd, case when n_upd = 1 then '' else 's' end,
      case when n_eq > 0 then format(', %s igual%s', n_eq, case when n_eq = 1 then '' else 'es' end) else '' end,
      case when v_moves then ' · stock: ' || case when p_mode = 'conteo' then 'es lo que hay (ajuste)' else 'llegó (ingreso)' end else '' end));
  end if;

  return query
  select (e->>'line')::integer, e->>'barcode', e->>'name', e->>'status', e->'changes', e->'errors'
  from jsonb_array_elements(v_plan) e;
end;
$$;

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke execute on function products_photo_activity(), pos_product_photo_name_ok(text), pos_import_num(jsonb),
  pos_import_text(jsonb), pos_qty_text(numeric), import_products(jsonb, text, boolean) from public, anon;
-- pos_product_photo_name_ok la usan las políticas de storage (corren con el rol de quien llama).
grant execute on function pos_product_photo_name_ok(text), import_products(jsonb, text, boolean) to authenticated;
