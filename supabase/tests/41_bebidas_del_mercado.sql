-- Pruebas de 0041 (bloque 263: bebidas alcohólicas con precios del mercado). Corre después de 40.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq(has_function_privilege('anon', 'public.import_market_drinks(jsonb)', 'execute'), false, 'anon no carga bebidas');
select t.eq(has_function_privilege('authenticated', 'public.import_market_drinks(jsonb)', 'execute'), false, 'la app no carga (solo el script)');
select t.eq(has_function_privilege('authenticated', 'public.pos_market_drink_problem(jsonb)', 'execute'), false, 'interna');

-- ── Carga (rol de la base) ──
select t.eq(import_market_drinks($$[
  {"store": "plazavea", "sku": "5375", "name": "Espumante Santiago Queirolo Primado 750ml", "brand": "Santiago Queirolo", "content": "750 ml",
   "kind": "espumante", "ean": "7758218196017", "pack": false, "priceCents": 1280, "regularCents": 1450, "available": true,
   "url": "https://www.plazavea.com.pe/espumante/p", "at": "2026-12-27T18:00:00Z"},
  {"store": "tottus", "sku": "2", "name": "Pisco Quebranta Tacama 700 ml", "kind": "pisco", "priceCents": 3990, "regularCents": 4500, "at": "2026-12-27T18:00:00Z"},
  {"store": "makro", "sku": "9", "name": "Pack x6 Cerveza Pilsen 355ml", "kind": "cerveza", "pack": true, "priceCents": 2500, "regularCents": 2500,
   "url": "https://www.makro.plazavea.com.pe/pack/p", "at": "2026-12-27T18:00:00Z"},
  {"store": "otra", "sku": "1", "name": "x", "kind": "vino", "priceCents": 100, "regularCents": 100, "at": "2026-12-27T18:00:00Z"},
  {"store": "wong", "sku": "1", "name": "Vino", "kind": "agua", "priceCents": 100, "regularCents": 100, "at": "2026-12-27T18:00:00Z"},
  {"store": "wong", "sku": "1", "name": "Vino", "kind": "vino", "priceCents": 100, "regularCents": 50, "at": "2026-12-27T18:00:00Z"},
  {"store": "wong", "sku": "1", "name": "Vino", "kind": "vino", "priceCents": 100, "regularCents": 100, "url": "https://otra.com/x", "at": "2026-12-27T18:00:00Z"},
  {"store": "wong", "sku": "1", "name": "Vino", "kind": "vino", "ean": "12", "priceCents": 100, "regularCents": 100, "at": "2026-12-27T18:00:00Z"}
]$$::jsonb), '{"nuevas": 3, "invalidas": 5, "ya_cargadas": 0}'::jsonb, 'carga lo válido y cuenta lo inválido');
-- Repetible: la misma lectura no se duplica; una nueva fecha es otra lectura y la vista da la última.
select t.eq(import_market_drinks($$[
  {"store": "plazavea", "sku": "5375", "name": "Espumante Santiago Queirolo Primado 750ml", "kind": "espumante", "priceCents": 1280, "regularCents": 1450, "at": "2026-12-27T18:00:00Z"},
  {"store": "plazavea", "sku": "5375", "name": "Espumante Santiago Queirolo Primado 750ml", "kind": "espumante", "priceCents": 1450, "regularCents": 1450, "at": "2026-12-28T18:00:00Z"}
]$$::jsonb), '{"nuevas": 1, "invalidas": 0, "ya_cargadas": 1}'::jsonb, 'repetible');
select t.eq((select price_cents || ':' || offer::text from market_drinks_latest where store = 'plazavea'), '1450:false', 'la más reciente');
select t.fails($$select import_market_drinks('{}')$$, 'Se esperaba una lista');

-- ── El catálogo base acepta la fuente «mercado» ──
select t.eq(import_catalog_base($$[
  {"source": "mercado", "source_id": "ean:7758218196017", "barcode": "7758218196017", "name": "Espumante Santiago Queirolo Primado 750ml",
   "brand": "Santiago Queirolo", "content": "750 ml", "category": "Licores", "unit": "und", "igv_kind": "gravado", "perishable": false},
  {"source": "mercado", "source_id": "n:pisco quebranta tacama|700 ml", "name": "Pisco Quebranta Tacama 700 ml", "category": "Licores",
   "unit": "und", "igv_kind": "gravado", "perishable": false},
  {"source": "manual", "source_id": "x", "name": "No se importa a mano", "unit": "und", "igv_kind": "gravado", "perishable": false}
]$$::jsonb)->>'nuevos', '2', 'fichas «mercado» con y sin código');
select t.eq((select count(*) from catalog_base where source = 'mercado'), 2::bigint, 'quedaron en el catálogo base');
select t.fails($$insert into catalog_base (source, source_id, name) values ('otra', 'x', 'y')$$, 'catalog_base_source_check');

-- ── La app lee; no escribe directo ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.eq((select count(*) from market_drinks_latest), 3::bigint, 'el personal lee la vista');
select t.fails($$insert into market_drinks (store, sku, name, kind, price_cents, regular_cents, read_at) values ('wong', '1', 'x', 'vino', 1, 1, now())$$, 'permission denied');
select t.fails($$select import_market_drinks('[]')$$, 'permission denied');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ffff', false);
set role authenticated;
select t.eq((select count(*) from market_drinks_latest), 0::bigint, 'sin perfil: nada');
reset role;
delete from catalog_base where source = 'mercado';
