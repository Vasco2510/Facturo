-- Bloque 263 (Fase 4, pedido de V45C0 el 2026-12-27): bebidas alcohólicas con sus precios en los supermercados
-- (Plaza Vea, Makro, Wong, Metro, Tottus), aunque todavía no tengamos su código. Lo recolecta en la PC
-- scripts/bebidas-mercado.ts (npm run bebidas:mercado; robots.txt, 1 consulta cada 2 s por tienda) y se carga con
-- bash scripts/db-apply.sh --bebidas (respalda antes). Reglas iguales a domain/liquorCatalog.ts (cleanMarketDrink).
-- - market_drinks: cada lectura (tienda, producto de la tienda, nombre, marca, tamaño, tipo, EAN si hay, precio,
--   precio normal, pack, fecha). Solo la lee el personal; solo la carga el rol de la base.
-- - catalog_base acepta la fuente «mercado»: una ficha por bebida (con su EAN si lo tiene) para sugerir nombres.
-- Solo agrega (la restricción de fuentes se reemplaza por otra que acepta una más).

alter table catalog_base drop constraint catalog_base_source_check;
alter table catalog_base add constraint catalog_base_source_check check (source in ('off', 'opf', 'obf', 'plantilla', 'mercado', 'manual'));

-- import_catalog_base (0035) acepta también la fuente «mercado»; lo demás, igual.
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
    if x->>'source' is null or x->>'source' not in ('off', 'opf', 'obf', 'plantilla', 'mercado')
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

create table market_drinks (
  id uuid primary key default gen_random_uuid(),
  store text not null check (store in ('plazavea', 'makro', 'wong', 'metro', 'tottus')),
  sku text not null check (btrim(sku) <> '' and length(sku) <= 40),
  name text not null check (btrim(name) <> '' and length(name) <= 160),
  brand text check (brand is null or (btrim(brand) <> '' and length(brand) <= 60)),
  content text check (content is null or (btrim(content) <> '' and length(content) <= 30)),
  kind text not null check (kind in ('cerveza', 'vino', 'espumante', 'pisco', 'whisky', 'ron', 'vodka', 'tequila', 'gin', 'licor', 'coctel')),
  ean text check (ean is null or ean ~ '^[0-9]{8,14}$'),
  pack boolean not null default false,
  price_cents integer not null check (price_cents > 0 and price_cents <= 10000000),
  regular_cents integer not null,
  available boolean,
  url text not null default '' check (url = '' or url ~ '^https://www\.(plazavea\.com\.pe|makro\.plazavea\.com\.pe|metro\.pe|wong\.pe|tottus\.com\.pe)/'),
  read_at timestamptz not null,
  loaded_at timestamptz not null default now(),
  check (regular_cents >= price_cents),
  unique (store, sku, read_at)
);
create index market_drinks_latest_idx on market_drinks (store, sku, read_at desc);
create index market_drinks_ean_idx on market_drinks (ean) where ean is not null;

alter table market_drinks enable row level security;
create policy "personal lee las bebidas del mercado" on market_drinks for select to authenticated using (is_staff());

create view market_drinks_latest with (security_invoker = true) as
select distinct on (store, sku)
  store, sku, name, brand, content, kind, ean, pack, price_cents, regular_cents, regular_cents > price_cents as offer, available, url, read_at
from market_drinks
order by store, sku, read_at desc;

-- Primer problema de una lectura (formato de liquorCatalog.ts) o null.
create or replace function pos_market_drink_problem(x jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(x) is distinct from 'object' then return 'No es un objeto'; end if;
  if coalesce(x->>'store', '') not in ('plazavea', 'makro', 'wong', 'metro', 'tottus') then return 'Tienda desconocida'; end if;
  if coalesce(btrim(x->>'sku'), '') = '' or length(x->>'sku') > 40 then return 'Producto de la tienda inválido'; end if;
  if coalesce(btrim(x->>'name'), '') = '' or length(x->>'name') > 160 then return 'Nombre inválido'; end if;
  if x ? 'brand' and (jsonb_typeof(x->'brand') <> 'string' or btrim(x->>'brand') = '' or length(x->>'brand') > 60) then return 'Marca inválida'; end if;
  if x ? 'content' and (jsonb_typeof(x->'content') <> 'string' or btrim(x->>'content') = '' or length(x->>'content') > 30) then return 'Tamaño inválido'; end if;
  if coalesce(x->>'kind', '') not in ('cerveza', 'vino', 'espumante', 'pisco', 'whisky', 'ron', 'vodka', 'tequila', 'gin', 'licor', 'coctel') then
    return 'Tipo de bebida desconocido';
  end if;
  if x ? 'ean' and coalesce(x->>'ean', '') !~ '^[0-9]{8,14}$' then return 'Código inválido'; end if;
  if jsonb_typeof(x->'priceCents') is distinct from 'number' or (x->>'priceCents')::numeric <= 0
     or (x->>'priceCents')::numeric <> round((x->>'priceCents')::numeric) or (x->>'priceCents')::numeric > 10000000 then
    return 'Precio inválido';
  end if;
  if jsonb_typeof(x->'regularCents') is distinct from 'number' or (x->>'regularCents')::numeric < (x->>'priceCents')::numeric
     or (x->>'regularCents')::numeric <> round((x->>'regularCents')::numeric) then
    return 'Precio normal inválido';
  end if;
  if coalesce(x->>'url', '') <> '' and x->>'url' !~ '^https://www\.(plazavea\.com\.pe|makro\.plazavea\.com\.pe|metro\.pe|wong\.pe|tottus\.com\.pe)/' then
    return 'Enlace de otra tienda';
  end if;
  if coalesce(x->>'at', '') !~ '^\d{4}-\d{2}-\d{2}T' then return 'Fecha inválida'; end if;
  begin
    if (x->>'at')::timestamptz > now() + interval '1 day' then return 'Fecha futura'; end if;
  exception when others then
    return 'Fecha inválida';
  end;
  return null;
end $$;

create or replace function import_market_drinks(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  x jsonb;
  v_new int := 0;
  v_same int := 0;
  v_bad int := 0;
  v_count int;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Se esperaba una lista'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    if pos_market_drink_problem(x) is not null then
      v_bad := v_bad + 1;
      continue;
    end if;
    insert into market_drinks (store, sku, name, brand, content, kind, ean, pack, price_cents, regular_cents, available, url, read_at)
    values (x->>'store', btrim(x->>'sku'), btrim(x->>'name'), nullif(btrim(coalesce(x->>'brand', '')), ''),
            nullif(btrim(coalesce(x->>'content', '')), ''), x->>'kind', nullif(x->>'ean', ''), coalesce((x->>'pack')::boolean, false),
            (x->>'priceCents')::integer, (x->>'regularCents')::integer,
            case jsonb_typeof(x->'available') when 'boolean' then (x->>'available')::boolean end,
            coalesce(x->>'url', ''), (x->>'at')::timestamptz)
    on conflict (store, sku, read_at) do nothing;
    get diagnostics v_count = row_count;
    if v_count = 1 then v_new := v_new + 1; else v_same := v_same + 1; end if;
  end loop;
  return jsonb_build_object('nuevas', v_new, 'ya_cargadas', v_same, 'invalidas', v_bad);
end $$;

revoke all on table market_drinks from anon;
revoke all on table market_drinks_latest from anon;
revoke execute on function pos_market_drink_problem(jsonb), import_market_drinks(jsonb) from public, anon;
revoke execute on function pos_market_drink_problem(jsonb), import_market_drinks(jsonb) from authenticated;
grant select on table market_drinks, market_drinks_latest to authenticated;
