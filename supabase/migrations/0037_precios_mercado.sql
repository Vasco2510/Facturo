-- 0037 (bloques 227–229: precios de la competencia). Lecturas de los catálogos públicos de Plaza Vea, Metro, Wong y
-- Tottus que junta `npm run precios:mercado` en la PC (src/domain/marketPrices.ts). Uso interno: no se republican.
-- 1. `market_prices`: una fila por lectura (tienda, código, fecha). Común a las tiendas, como `catalog_base`: el
--    precio público de un supermercado es el mismo para todos. Solo se guarda nombre, precio, precio normal,
--    disponibilidad, enlace, cómo se emparejó (código o nombre) y cuándo.
-- 2. Lectura para el personal activo; nadie escribe directo. `import_market_prices(p_rows)` solo para el rol de la
--    base (lo corre `bash scripts/db-apply.sh --precios`); repetible: una lectura ya cargada no se duplica.
-- 3. `market_prices_latest`: la última lectura de cada tienda y código (lo que muestra la app).
-- Del 222–225 no va nada a la base: la cantidad rápida y la pantalla Escanear son de la caja, la sesión recordada es
-- una preferencia de cada equipo y la cadena de IA vive en la función ai-proxy.
-- Las reglas de cada campo repiten las de parseVtex/parseTottus (marketPrices.ts).

create table market_prices (
  id uuid primary key default gen_random_uuid(),
  store text not null check (store in ('plazavea', 'metro', 'wong', 'tottus')),
  barcode text not null check (barcode ~ '^[0-9]{8,14}$'),
  name text not null check (btrim(name) <> '' and length(name) <= 160),
  price_cents integer not null check (price_cents > 0 and price_cents <= 10000000),
  regular_cents integer not null,
  available boolean,
  url text not null default '' check (url = '' or url ~ '^https://www\.(plazavea\.com\.pe|metro\.pe|wong\.pe|tottus\.com\.pe)/'),
  match text not null check (match in ('codigo', 'nombre')),
  score numeric(3, 2) check (score is null or (score >= 0 and score <= 1)),
  read_at timestamptz not null,
  loaded_at timestamptz not null default now(),
  check (regular_cents >= price_cents),
  unique (store, barcode, read_at)
);
create index market_prices_latest_idx on market_prices (barcode, store, read_at desc);

alter table market_prices enable row level security;
create policy "personal lee los precios del mercado" on market_prices for select to authenticated using (is_staff());

create view market_prices_latest with (security_invoker = true) as
select distinct on (store, barcode)
  store, barcode, name, price_cents, regular_cents, regular_cents > price_cents as offer, available, url, match, score, read_at
from market_prices
order by store, barcode, read_at desc;

-- Primer problema de una lectura (en el formato de marketPrices.ts) o null.
create or replace function pos_market_price_problem(x jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(x) is distinct from 'object' then return 'No es un objeto'; end if;
  if coalesce(x->>'store', '') not in ('plazavea', 'metro', 'wong', 'tottus') then return 'Tienda desconocida'; end if;
  if coalesce(x->>'barcode', '') !~ '^[0-9]{8,14}$' then return 'Código inválido'; end if;
  if coalesce(btrim(x->>'name'), '') = '' or length(x->>'name') > 160 then return 'Nombre inválido'; end if;
  if jsonb_typeof(x->'priceCents') is distinct from 'number' or (x->>'priceCents')::numeric <= 0
     or (x->>'priceCents')::numeric <> round((x->>'priceCents')::numeric) or (x->>'priceCents')::numeric > 10000000 then
    return 'Precio inválido';
  end if;
  if jsonb_typeof(x->'regularCents') is distinct from 'number' or (x->>'regularCents')::numeric < (x->>'priceCents')::numeric
     or (x->>'regularCents')::numeric <> round((x->>'regularCents')::numeric) then
    return 'Precio normal inválido';
  end if;
  if coalesce(x->>'match', '') not in ('codigo', 'nombre') then return 'Emparejamiento inválido'; end if;
  if x ? 'score' and jsonb_typeof(x->'score') is distinct from 'null'
     and (jsonb_typeof(x->'score') <> 'number' or (x->>'score')::numeric < 0 or (x->>'score')::numeric > 1) then
    return 'Parecido inválido';
  end if;
  if coalesce(x->>'url', '') <> '' and x->>'url' !~ '^https://www\.(plazavea\.com\.pe|metro\.pe|wong\.pe|tottus\.com\.pe)/' then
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

create or replace function import_market_prices(p_rows jsonb) returns jsonb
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
    if pos_market_price_problem(x) is not null then
      v_bad := v_bad + 1;
      continue;
    end if;
    insert into market_prices (store, barcode, name, price_cents, regular_cents, available, url, match, score, read_at)
    values (x->>'store', x->>'barcode', btrim(x->>'name'), (x->>'priceCents')::integer, (x->>'regularCents')::integer,
            case jsonb_typeof(x->'available') when 'boolean' then (x->>'available')::boolean end,
            coalesce(x->>'url', ''), x->>'match', (x->>'score')::numeric, (x->>'at')::timestamptz)
    on conflict (store, barcode, read_at) do nothing;
    get diagnostics v_count = row_count;
    if v_count = 1 then v_new := v_new + 1; else v_same := v_same + 1; end if;
  end loop;
  return jsonb_build_object('nuevas', v_new, 'ya_cargadas', v_same, 'invalidas', v_bad);
end $$;

revoke all on table market_prices from anon;
revoke all on table market_prices_latest from anon;
revoke execute on function pos_market_price_problem(jsonb), import_market_prices(jsonb) from public, anon;
revoke execute on function pos_market_price_problem(jsonb), import_market_prices(jsonb) from authenticated;
grant select on table market_prices, market_prices_latest to authenticated;
