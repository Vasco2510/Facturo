-- Pruebas de 0037 (bloques 227–229: precios de la competencia). Corre después de 36.
-- La carga es del rol de la base (como el script); la app solo lee. Usa la dueña d0 de las pruebas anteriores.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos ──
select t.eq(has_function_privilege('anon', 'public.import_market_prices(jsonb)', 'execute'), false, 'anon no carga precios');
select t.eq(has_function_privilege('authenticated', 'public.import_market_prices(jsonb)', 'execute'), false, 'la app no carga (solo el script)');
select t.eq(has_function_privilege('authenticated', 'public.pos_market_price_problem(jsonb)', 'execute'), false, 'el validador es interno');
select t.eq(has_table_privilege('anon', 'public.market_prices', 'select'), false, 'anon no lee precios');
select t.eq(has_table_privilege('anon', 'public.market_prices_latest', 'select'), false, 'anon no lee la vista');

-- ── Carga (rol de la base), repetible ──
select t.eq(import_market_prices($$[
  {"store": "plazavea", "barcode": "7750151008259", "name": "Yogurt SBELT Sabor a Fresa Botella 946g", "priceCents": 580,
   "regularCents": 650, "offer": true, "available": true, "url": "https://www.plazavea.com.pe/yogurt-sbelt/p",
   "at": "2026-12-20T15:00:00.000Z", "match": "codigo"},
  {"store": "plazavea", "barcode": "7750151008259", "name": "Yogurt SBELT Sabor a Fresa Botella 946g", "priceCents": 600,
   "regularCents": 650, "available": true, "url": "https://www.plazavea.com.pe/yogurt-sbelt/p",
   "at": "2026-12-23T15:00:00.000Z", "match": "codigo"},
  {"store": "tottus", "barcode": "7750151008259", "name": "Yogurt Laive Sbelt Fresa Botella 946 g", "priceCents": 570,
   "regularCents": 670, "available": null, "url": "https://www.tottus.com.pe/tottus-pe/articulo/1", "at": "2026-12-23T15:00:00.000Z",
   "match": "nombre", "score": 0.8},
  {"store": "otra", "barcode": "7750151008259", "name": "X", "priceCents": 1, "regularCents": 1, "at": "2026-12-23T15:00:00Z", "match": "codigo"},
  {"store": "metro", "barcode": "123", "name": "X", "priceCents": 1, "regularCents": 1, "at": "2026-12-23T15:00:00Z", "match": "codigo"},
  {"store": "metro", "barcode": "7750151008259", "name": "X", "priceCents": 5.5, "regularCents": 6, "at": "2026-12-23T15:00:00Z", "match": "codigo"},
  {"store": "metro", "barcode": "7750151008259", "name": "X", "priceCents": 500, "regularCents": 400, "at": "2026-12-23T15:00:00Z", "match": "codigo"},
  {"store": "wong", "barcode": "7750151008259", "name": "X", "priceCents": 500, "regularCents": 500, "at": "2026-12-23T15:00:00Z", "match": "codigo", "url": "https://malo.example/"},
  {"store": "wong", "barcode": "7750151008259", "name": "X", "priceCents": 500, "regularCents": 500, "at": "2099-01-01T00:00:00Z", "match": "codigo"},
  {"store": "wong", "barcode": "7750151008259", "name": "X", "priceCents": 500, "regularCents": 500, "at": "ayer", "match": "codigo"},
  {"store": "tottus", "barcode": "7750151008259", "name": "X", "priceCents": 500, "regularCents": 500, "at": "2026-12-23T16:00:00Z", "match": "nombre", "score": 3}
]$$), '{"nuevas": 3, "ya_cargadas": 0, "invalidas": 8}'::jsonb, 'carga las válidas y cuenta las inválidas (tienda, código, centavos, oferta al revés, enlace, fecha, parecido)');
select t.eq(import_market_prices($$[{"store": "tottus", "barcode": "7750151008259", "name": "Yogurt Laive Sbelt Fresa Botella 946 g",
  "priceCents": 570, "regularCents": 670, "at": "2026-12-23T15:00:00.000Z", "match": "nombre", "score": 0.8}]$$),
  '{"nuevas": 0, "ya_cargadas": 1, "invalidas": 0}'::jsonb, 'repetir la carga no duplica');
select t.fails($$select import_market_prices('{}')$$, 'Se esperaba una lista');

-- ── La vista: la última lectura por tienda ──
select t.eq((select count(*) from market_prices_latest where barcode = '7750151008259'), 2::bigint, 'una fila por tienda');
select t.eq((select price_cents || ':' || offer::text from market_prices_latest where store = 'plazavea'), '600:true', 'la más reciente, con su oferta');
select t.eq((select match || ':' || score::text from market_prices_latest where store = 'tottus'), 'nombre:0.80', 'emparejada por nombre');

-- ── La app (personal activo) lee; no escribe directo ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select count(*) from market_prices_latest), 2::bigint, 'el personal lee la vista');
select t.fails($$insert into market_prices (store, barcode, name, price_cents, regular_cents, match, read_at)
  values ('tottus', '7750151008259', 'Directo', 100, 100, 'codigo', now())$$, 'permission denied');
select t.fails($$select import_market_prices('[]')$$, 'permission denied');
reset role;

-- Alguien sin perfil en el negocio no ve nada.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ffff', false);
set role authenticated;
select t.eq((select count(*) from market_prices_latest), 0::bigint, 'sin perfil: nada');
reset role;
