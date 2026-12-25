-- 0035 (bloque 186: catálogo base propio). Copia limpia y corregible de productos de referencia, común a las tiendas:
-- 1. `catalog_base`: productos de Open Food Facts / Open Products Facts / Open Beauty Facts vendidos en Perú (descargas
--    públicas, licencia ODbL; fotos CC BY-SA, solo el enlace) y los de la plantilla de bodega. Se identifican por
--    fuente + id en la fuente (el código de barras en las de Open Facts, la clave del ítem en la plantilla).
--    `edited` = corregido a mano: una importación nueva no lo pisa. `hidden` = oculto (duplicado o basura).
-- 2. Lectura para el personal activo; nadie escribe directo (no hay políticas de escritura):
--    - `import_catalog_base(p_rows)`: solo el rol de la base (el script `scripts/catalog-load.sh`), upsert repetible.
--    - `save_catalog_base_item(p_item)`: el dueño corrige, oculta o agrega uno a mano (queda `edited`).
-- Las reglas de cada campo repiten `cleanCatalogItem` de src/domain/catalogBase.ts.

create table catalog_base (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('off', 'opf', 'obf', 'plantilla', 'manual')),
  source_id text not null check (btrim(source_id) <> '' and length(source_id) <= 80),
  barcode text check (barcode is null or barcode ~ '^[0-9]{8,14}$'),
  name text not null check (btrim(name) <> '' and length(name) <= 120),
  brand text check (brand is null or (btrim(brand) <> '' and length(brand) <= 60)),
  content text check (content is null or (btrim(content) <> '' and length(content) <= 30)),
  category text check (category is null or (btrim(category) <> '' and length(category) <= 60)),
  unit text not null default 'und' check (unit in ('und', 'kg')),
  igv_kind text not null default 'gravado' check (igv_kind in ('gravado', 'exonerado', 'inafecto')),
  perishable boolean not null default false,
  shelf_life_days integer check (shelf_life_days is null or shelf_life_days between 1 and 3650),
  image_url text check (image_url is null or image_url ~ '^https://images\.open(food|products|beauty)facts\.org/'),
  edited boolean not null default false,
  hidden boolean not null default false,
  source_updated_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (source, source_id)
);
-- Un código abre un solo producto de referencia (el importador junta los repetidos entre fuentes).
create unique index catalog_base_barcode on catalog_base (barcode) where barcode is not null;
-- Para traer al celular solo lo que cambió desde la última vez.
create index catalog_base_updated on catalog_base (updated_at);

alter table catalog_base enable row level security;
create policy "personal lee el catálogo base" on catalog_base for select to authenticated using (is_staff());

-- Primer problema de un ítem (en el formato de la app/importador) o null.
create or replace function pos_catalog_item_problem(x jsonb) returns text
language plpgsql immutable as $$
begin
  if x is null or jsonb_typeof(x) <> 'object' then return 'Ítem inválido'; end if;
  if coalesce(btrim(x->>'name'), '') = '' or length(btrim(x->>'name')) > 120 then return 'El nombre es obligatorio (hasta 120 letras)'; end if;
  if nullif(btrim(coalesce(x->>'barcode', '')), '') is not null and btrim(x->>'barcode') !~ '^[0-9]{8,14}$' then
    return 'El código debe tener de 8 a 14 dígitos';
  end if;
  if length(btrim(coalesce(x->>'brand', ''))) > 60 then return 'La marca es muy larga (hasta 60)'; end if;
  if length(btrim(coalesce(x->>'content', ''))) > 30 then return 'El contenido es muy largo (hasta 30)'; end if;
  if length(btrim(coalesce(x->>'category', ''))) > 60 then return 'La categoría es muy larga (hasta 60)'; end if;
  if coalesce(x->>'unit', 'und') not in ('und', 'kg') then return 'Unidad inválida'; end if;
  if coalesce(x->>'igv_kind', 'gravado') not in ('gravado', 'exonerado', 'inafecto') then return 'Afectación del IGV inválida'; end if;
  if x ? 'shelf_life_days' and jsonb_typeof(x->'shelf_life_days') <> 'null'
     and (jsonb_typeof(x->'shelf_life_days') <> 'number' or (x->>'shelf_life_days')::numeric not between 1 and 3650
          or (x->>'shelf_life_days')::numeric <> trunc((x->>'shelf_life_days')::numeric)) then
    return 'La vida útil es de 1 a 3650 días';
  end if;
  if nullif(x->>'image_url', '') is not null and x->>'image_url' !~ '^https://images\.open(food|products|beauty)facts\.org/' then
    return 'La foto solo puede venir de las bases Open Facts';
  end if;
  return null;
end;
$$;

-- ───────────────────────── Importación (solo el rol de la base) ─────────────────────────
-- p_rows: [{source, source_id, barcode, name, brand, content, category, unit, igv_kind, perishable, shelf_life_days,
--           image_url, source_updated_at}]. Repetible: lo nuevo se crea, lo que cambió se actualiza (salvo lo corregido a
-- mano, `edited`), lo inválido o con un código que ya tiene otro ítem se salta. Devuelve el conteo de cada cosa.
create or replace function import_catalog_base(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  x jsonb;
  cur catalog_base%rowtype;
  v_code text;
  v_n jsonb := '{"nuevos": 0, "actualizados": 0, "iguales": 0, "corregidos_a_mano": 0, "invalidos": 0, "codigo_repetido": 0}';
  v_key text;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Se esperaba una lista'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    if x->>'source' is null or x->>'source' not in ('off', 'opf', 'obf', 'plantilla')
       or coalesce(btrim(x->>'source_id'), '') = '' or pos_catalog_item_problem(x) is not null then
      v_key := 'invalidos';
    else
      v_code := nullif(btrim(coalesce(x->>'barcode', '')), '');
      select * into cur from catalog_base where source = x->>'source' and source_id = btrim(x->>'source_id');
      if found and cur.edited then
        v_key := 'corregidos_a_mano';
      elsif v_code is not null and exists (select 1 from catalog_base c where c.barcode = v_code
                                             and (not found or c.id <> cur.id)) then
        v_key := 'codigo_repetido';
      elsif not found then
        insert into catalog_base (source, source_id, barcode, name, brand, content, category, unit, igv_kind, perishable,
                                  shelf_life_days, image_url, source_updated_at)
        values (x->>'source', btrim(x->>'source_id'), v_code, btrim(x->>'name'), nullif(btrim(coalesce(x->>'brand', '')), ''),
                nullif(btrim(coalesce(x->>'content', '')), ''), nullif(btrim(coalesce(x->>'category', '')), ''),
                coalesce(x->>'unit', 'und'), coalesce(x->>'igv_kind', 'gravado'), coalesce((x->>'perishable')::boolean, false),
                (x->>'shelf_life_days')::integer, nullif(x->>'image_url', ''), (x->>'source_updated_at')::timestamptz);
        v_key := 'nuevos';
      else
        update catalog_base set
          barcode = v_code,
          name = btrim(x->>'name'),
          brand = nullif(btrim(coalesce(x->>'brand', '')), ''),
          content = nullif(btrim(coalesce(x->>'content', '')), ''),
          category = nullif(btrim(coalesce(x->>'category', '')), ''),
          unit = coalesce(x->>'unit', 'und'),
          igv_kind = coalesce(x->>'igv_kind', 'gravado'),
          perishable = coalesce((x->>'perishable')::boolean, false),
          shelf_life_days = (x->>'shelf_life_days')::integer,
          image_url = nullif(x->>'image_url', ''),
          source_updated_at = (x->>'source_updated_at')::timestamptz,
          updated_at = now()
        where id = cur.id
          and (barcode, name, brand, content, category, unit, igv_kind, perishable, shelf_life_days, image_url)
              is distinct from
              (v_code, btrim(x->>'name'), nullif(btrim(coalesce(x->>'brand', '')), ''), nullif(btrim(coalesce(x->>'content', '')), ''),
               nullif(btrim(coalesce(x->>'category', '')), ''), coalesce(x->>'unit', 'und'), coalesce(x->>'igv_kind', 'gravado'),
               coalesce((x->>'perishable')::boolean, false), (x->>'shelf_life_days')::integer, nullif(x->>'image_url', ''));
        v_key := case when found then 'actualizados' else 'iguales' end;
      end if;
    end if;
    v_n := jsonb_set(v_n, array[v_key], to_jsonb((v_n->>v_key)::integer + 1));
  end loop;
  return v_n;
end;
$$;

-- ───────────────────────── Corregir a mano (el dueño) ─────────────────────────
-- p_item: {id?, barcode, name, brand, content, category, unit, igv_kind, perishable, shelf_life_days, hidden}.
-- Con id corrige ese ítem (no cambia su fuente ni su foto) y lo marca `edited`; sin id agrega uno «manual».
create or replace function save_catalog_base_item(p_item jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid := nullif(p_item->>'id', '')::uuid;
  v_code text := nullif(btrim(coalesce(p_item->>'barcode', '')), '');
begin
  if not pos_is_owner() then raise exception 'Solo el dueño corrige el catálogo base'; end if;
  if pos_catalog_item_problem(p_item) is not null then raise exception '%', pos_catalog_item_problem(p_item); end if;
  if v_code is not null and exists (select 1 from catalog_base where barcode = v_code and (v_id is null or id <> v_id)) then
    raise exception 'El código % ya está en otro producto del catálogo base', v_code;
  end if;
  if v_id is null then
    insert into catalog_base (source, source_id, barcode, name, brand, content, category, unit, igv_kind, perishable,
                              shelf_life_days, edited, hidden)
    values ('manual', gen_random_uuid()::text, v_code, btrim(p_item->>'name'), nullif(btrim(coalesce(p_item->>'brand', '')), ''),
            nullif(btrim(coalesce(p_item->>'content', '')), ''), nullif(btrim(coalesce(p_item->>'category', '')), ''),
            coalesce(p_item->>'unit', 'und'), coalesce(p_item->>'igv_kind', 'gravado'), coalesce((p_item->>'perishable')::boolean, false),
            (p_item->>'shelf_life_days')::integer, true, coalesce((p_item->>'hidden')::boolean, false))
    returning id into v_id;
  else
    update catalog_base set
      barcode = v_code,
      name = btrim(p_item->>'name'),
      brand = nullif(btrim(coalesce(p_item->>'brand', '')), ''),
      content = nullif(btrim(coalesce(p_item->>'content', '')), ''),
      category = nullif(btrim(coalesce(p_item->>'category', '')), ''),
      unit = coalesce(p_item->>'unit', 'und'),
      igv_kind = coalesce(p_item->>'igv_kind', 'gravado'),
      perishable = coalesce((p_item->>'perishable')::boolean, false),
      shelf_life_days = (p_item->>'shelf_life_days')::integer,
      hidden = coalesce((p_item->>'hidden')::boolean, hidden),
      edited = true,
      updated_at = now()
    where id = v_id;
    if not found then raise exception 'Producto del catálogo base no encontrado'; end if;
  end if;
  perform pos_log('producto', 'Catálogo base: ' || case when p_item ? 'id' and nullif(p_item->>'id', '') is not null then 'corrigió' else 'agregó' end
                  || ' «' || btrim(p_item->>'name') || '»');
  return v_id;
end;
$$;

revoke all on table catalog_base from anon;
revoke execute on function pos_catalog_item_problem(jsonb), import_catalog_base(jsonb), save_catalog_base_item(jsonb) from public, anon;
revoke execute on function import_catalog_base(jsonb) from authenticated;
grant execute on function pos_catalog_item_problem(jsonb), save_catalog_base_item(jsonb) to authenticated;
grant select on table catalog_base to authenticated;
