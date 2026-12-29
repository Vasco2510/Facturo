-- 0029 (bloque 150: formas de vender a granel). Cada producto en kg puede venderse por peso, por monto y/o por
-- porciones fijas, con monto mínimo y control de stock exacto / aproximado / sin control. Mismas reglas que
-- cleanBulk en src/domain/bulk.ts. Sin dato (null) = lo de antes: por peso con stock exacto.
--
-- 1. products.bulk (jsonb): {by_weight, by_amount, stock_control, min_amount_cents, portions: [{id, name, price_cents, grams, pieces}]}.
-- 2. pos_valid_bulk(bulk, unit) y el trigger products_bulk_guard: solo kg, formas y porciones válidas (como la app).
-- 3. catalog_products suma `bulk` (al final, para no mover columnas) y save_products lo guarda con el producto.
--
-- Pendiente para el bloque 159 (SQL de las etapas H e I): register_sale con venta por monto y porción, y el margen del
-- granel. Esta migración solo guarda el modelo; no cambia ventas ni stock.

alter table products add column bulk jsonb;

create or replace function pos_valid_bulk(p_bulk jsonb, p_unit text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_portion jsonb;
  v_n integer;
  v_names text[] := '{}';
  v_ids text[] := '{}';
  v_name text;
  v_id text;
begin
  if p_bulk is null then return null; end if;
  if jsonb_typeof(p_bulk) <> 'object' then return 'Formas de venta inválidas'; end if;
  if p_unit is distinct from 'kg' then return 'Solo un producto en kg puede venderse a granel'; end if;
  if jsonb_typeof(p_bulk->'by_weight') is distinct from 'boolean' or jsonb_typeof(p_bulk->'by_amount') is distinct from 'boolean' then
    return 'Formas de venta inválidas';
  end if;
  if (p_bulk->>'stock_control') is null or (p_bulk->>'stock_control') not in ('exact', 'approx', 'none') then return 'Control de stock inválido'; end if;
  if jsonb_typeof(coalesce(p_bulk->'portions', '[]'::jsonb)) <> 'array' then return 'Porciones inválidas'; end if;
  v_n := jsonb_array_length(coalesce(p_bulk->'portions', '[]'::jsonb));
  if v_n > 8 then return 'Como máximo 8 porciones'; end if;
  if jsonb_typeof(p_bulk->'min_amount_cents') = 'number' then
    if (p_bulk->>'min_amount_cents')::numeric <> trunc((p_bulk->>'min_amount_cents')::numeric) then return 'El monto mínimo debe ser en céntimos enteros'; end if;
    if (p_bulk->>'min_amount_cents')::numeric < 0 then return 'El monto mínimo no puede ser negativo'; end if;
  end if;
  for v_portion in select value from jsonb_array_elements(coalesce(p_bulk->'portions', '[]'::jsonb)) loop
    v_name := btrim(coalesce(v_portion->>'name', ''));
    v_id := btrim(coalesce(v_portion->>'id', ''));
    if v_name = '' then return 'Cada porción necesita un nombre'; end if;
    if v_id = '' then return 'La porción "' || v_name || '" no tiene identificador'; end if;
    if v_id = any (v_ids) then return 'Hay dos porciones con el mismo identificador'; end if;
    if lower(v_name) = any (v_names) then return 'Hay dos porciones llamadas "' || v_name || '"'; end if;
    if jsonb_typeof(v_portion->'price_cents') is distinct from 'number' or (v_portion->>'price_cents')::numeric <= 0
       or (v_portion->>'price_cents')::numeric <> trunc((v_portion->>'price_cents')::numeric) then
      return 'El precio de "' || v_name || '" debe ser mayor que cero';
    end if;
    if jsonb_typeof(v_portion->'grams') is distinct from 'number' or (v_portion->>'grams')::numeric <= 0 or (v_portion->>'grams')::numeric > 50000
       or (v_portion->>'grams')::numeric <> trunc((v_portion->>'grams')::numeric) then
      return 'El peso aproximado de "' || v_name || '" debe ser de 1 a 50000 g';
    end if;
    if jsonb_typeof(v_portion->'pieces') = 'number'
       and ((v_portion->>'pieces')::numeric <= 0 or (v_portion->>'pieces')::numeric <> trunc((v_portion->>'pieces')::numeric)) then
      return 'Las unidades de "' || v_name || '" deben ser un entero mayor que cero';
    end if;
    v_ids := v_ids || v_id;
    v_names := v_names || lower(v_name);
  end loop;
  if not (p_bulk->>'by_weight')::boolean and not (p_bulk->>'by_amount')::boolean and v_n = 0 then
    return 'Elige al menos una forma de venta: peso, monto o una porción';
  end if;
  return null;
end;
$$;

create or replace function products_bulk_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare v_problem text;
begin
  v_problem := pos_valid_bulk(new.bulk, new.unit);
  if v_problem is not null then raise exception '%', v_problem; end if;
  return new;
end;
$$;

create trigger products_bulk_guard before insert or update of bulk, unit on products for each row execute function products_bulk_guard();

-- catalog_products: igual que en 0023 más `bulk` al final.
create or replace view catalog_products with (security_invoker = true) as
select p.id, p.barcode, p.name, p.price_cents, p.cost_cents, p.stock, p.unit, p.active, p.category, p.plu, p.min_stock,
       p.supplier_id, p.photo_path, p.created_at, p.updated_at,
       coalesce((select array_agg(c.code order by c.created_at, c.code) from product_codes c where c.product_id = p.id),
                '{}'::text[]) as alt_barcodes,
       coalesce((select jsonb_agg(jsonb_build_object('min_qty', t.min_qty, 'price_cents', t.price_cents) order by t.min_qty)
                 from wholesale_tiers t where t.product_id = p.id), '[]'::jsonb) as wholesale,
       coalesce((select jsonb_agg(jsonb_build_object('product_id', ci.part_id, 'quantity', ci.quantity) order by ci.part_id)
                 from combo_items ci where ci.combo_id = p.id), '[]'::jsonb) as combo,
       p.bulk
from products p;

-- save_products de 0023 más `bulk` (viene en cada producto; sin él queda null = por peso exacto).
create or replace function save_products(p_products jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  x jsonb;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
  v_n integer;
  v_i integer := 0;
  v_stock numeric;
  v_codes text[];
  v_tiers jsonb;
  v_combo jsonb;
  v_old_tiers jsonb;
  v_old_combo jsonb;
  v_clash text;
  v_bulk jsonb;
  v_owner text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil activo en la tienda'; end if;
  if jsonb_typeof(p_products) is distinct from 'array' then raise exception 'Lista de productos inválida'; end if;
  v_n := jsonb_array_length(p_products);
  if v_n > 2000 then raise exception 'Como máximo 2000 productos por vez'; end if;
  for x in select value from jsonb_array_elements(p_products) loop
    v_i := v_i + 1;
    begin
      if jsonb_typeof(x) is distinct from 'object' then raise exception 'Producto inválido'; end if;
      if coalesce(btrim(x->>'barcode'), '') = '' or coalesce(btrim(x->>'name'), '') = '' then
        raise exception 'El código y el nombre son obligatorios';
      end if;
      if (x->>'price_cents') is null or (x->>'price_cents')::integer < 0 then raise exception 'El precio no puede ser negativo'; end if;
      if (x->>'cost_cents')::integer < 0 then raise exception 'El costo no puede ser negativo'; end if;
      v_id := nullif(x->>'id', '')::uuid;
      v_bulk := case when jsonb_typeof(x->'bulk') = 'object' then x->'bulk' else null end;
      v_stock := 0;
      v_codes := coalesce(array(select jsonb_array_elements_text(coalesce(x->'alt_barcodes', '[]'::jsonb))), '{}'::text[]);
      v_tiers := coalesce((select jsonb_agg(jsonb_build_object('min_qty', (t->>'min_qty')::numeric, 'price_cents', (t->>'price_cents')::integer)
                                            order by (t->>'min_qty')::numeric)
                           from jsonb_array_elements(coalesce(x->'wholesale', '[]'::jsonb)) t), '[]'::jsonb);
      v_combo := coalesce((select jsonb_agg(jsonb_build_object('product_id', c->>'product_id', 'quantity', (c->>'quantity')::numeric)
                                            order by c->>'product_id')
                           from jsonb_array_elements(coalesce(x->'combo', '[]'::jsonb)) c), '[]'::jsonb);
      if v_id is null then
        v_stock := coalesce((x->>'stock')::numeric, 0);
        if v_stock < 0 then raise exception 'Stock inicial inválido'; end if;
        if v_stock <> 0 and jsonb_array_length(v_combo) > 0 then
          raise exception 'Un combo no lleva stock propio: se cuenta con el de sus partes';
        end if;
        insert into products (barcode, name, price_cents, cost_cents, unit, active, category, plu, min_stock, supplier_id, bulk)
        values (btrim(x->>'barcode'), btrim(x->>'name'), (x->>'price_cents')::integer, (x->>'cost_cents')::integer,
                coalesce(x->>'unit', 'und'), coalesce((x->>'active')::boolean, true), nullif(btrim(coalesce(x->>'category', '')), ''),
                nullif(btrim(coalesce(x->>'plu', '')), ''), coalesce((x->>'min_stock')::numeric, 0), nullif(x->>'supplier_id', '')::uuid, v_bulk)
        returning id into v_id;
        v_old_tiers := '[]'::jsonb;
        v_old_combo := '[]'::jsonb;
      else
        perform 1 from products where id = v_id;
        if not found then raise exception 'Producto no encontrado'; end if;
        select coalesce(jsonb_agg(jsonb_build_object('min_qty', min_qty, 'price_cents', price_cents) order by min_qty), '[]'::jsonb)
          into v_old_tiers from wholesale_tiers where product_id = v_id;
        select coalesce(jsonb_agg(jsonb_build_object('product_id', part_id::text, 'quantity', quantity) order by part_id::text), '[]'::jsonb)
          into v_old_combo from combo_items where combo_id = v_id;
        -- Primero se quitan los precios por mayor que cambian: así bajar el precio normal no choca con los de antes.
        if v_old_tiers is distinct from v_tiers then delete from wholesale_tiers where product_id = v_id; end if;
        update products set
          barcode = btrim(x->>'barcode'),
          name = btrim(x->>'name'),
          price_cents = (x->>'price_cents')::integer,
          cost_cents = (x->>'cost_cents')::integer,
          unit = coalesce(x->>'unit', 'und'),
          active = coalesce((x->>'active')::boolean, true),
          category = nullif(btrim(coalesce(x->>'category', '')), ''),
          plu = nullif(btrim(coalesce(x->>'plu', '')), ''),
          min_stock = coalesce((x->>'min_stock')::numeric, 0),
          supplier_id = nullif(x->>'supplier_id', '')::uuid,
          bulk = v_bulk
        where id = v_id;
        if not found then raise exception 'No tienes permiso para editar productos'; end if;
      end if;
      if v_old_combo is distinct from v_combo then perform set_combo(v_id, v_combo); end if;
      delete from product_codes where product_id = v_id and not (code = any (v_codes));
      select c.code, o.name into v_clash, v_owner from product_codes c join products o on o.id = c.product_id
      where c.code = any (v_codes) and c.product_id <> v_id order by c.code limit 1;
      if found then raise exception 'El código % ya es de "%"', v_clash, v_owner; end if;
      insert into product_codes (code, product_id, created_at)
      select u.c, v_id, clock_timestamp() from unnest(v_codes) with ordinality u(c, o)
      where not exists (select 1 from product_codes pc where pc.code = u.c and pc.product_id = v_id)
      order by u.o;
      if v_old_tiers is distinct from v_tiers then
        insert into wholesale_tiers (product_id, min_qty, price_cents)
        select v_id, (t->>'min_qty')::numeric, (t->>'price_cents')::integer
        from jsonb_array_elements(v_tiers) t order by (t->>'min_qty')::numeric;
      end if;
      if v_stock > 0 then
        perform add_stock_movement(v_id, 'purchase', v_stock, coalesce(nullif(btrim(x->>'stock_note'), ''), 'Stock inicial'));
      end if;
    exception when others then
      -- Con varios productos (importación), el error dice cuál fue; nada queda guardado.
      if v_n > 1 then raise exception 'Producto % (%): %', v_i, x->>'barcode', sqlerrm; end if;
      raise;
    end;
    v_ids := v_ids || to_jsonb(v_id::text);
  end loop;
  return v_ids;
end;
$$;

revoke execute on function pos_valid_bulk(jsonb, text), products_bulk_guard(), save_products(jsonb) from public, anon;
grant execute on function pos_valid_bulk(jsonb, text) to authenticated;
grant execute on function save_products(jsonb) to authenticated;
