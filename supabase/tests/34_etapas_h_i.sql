-- Prueba de punta a punta de las Etapas H (granel) e I (catálogo base), bloque 159. Sin migración nueva: lo que piden
-- los bloques 150–158 ya está en 0029–0034; aquí se recorre en la nube el camino completo de «Cargar mi tienda».
-- Corre después de 33. Usa la dueña d0 y Vanesa b1 (vendedora) de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;

-- ── Paso 1: la plantilla crea productos inactivos, precio 0, código interno y su nota ──
select save_products($$[
  {"id": null, "barcode": "2003400000011", "name": "Gaseosa", "brand": "Inca Kola T34", "content": "500 ml", "price_cents": 0,
   "unit": "und", "active": false, "min_stock": 0, "stock": 0, "category": "Bebidas", "note": "De la plantilla: falta código y precio"},
  {"id": null, "barcode": "2003400000028", "name": "Perejil T34", "price_cents": 0, "unit": "kg", "active": false, "min_stock": 0, "stock": 0,
   "category": "Verduras", "igv_kind": "exonerado", "perishable": true, "shelf_life_days": 5, "note": "De la plantilla: falta código y precio"}
]$$::jsonb);
select t.eq((select count(*) from products where barcode in ('2003400000011', '2003400000028') and not active and price_cents = 0), 2::bigint, 'nacen inactivos y sin precio');
select t.fails($$select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '2003400000011'), 'quantity', 1)),
  '[{"method": "efectivo", "amount_cents": 100}]')$$, 'Producto no disponible');

-- ── Pasos 2 y 3: al escanear se asocia el código real (el interno queda como adicional), se pone precio y costo y se activa ──
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = '2003400000011'), 'barcode', '7751234000034', 'alt_barcodes', jsonb_build_array('2003400000011'),
  'name', 'Gaseosa', 'brand', 'Inca Kola T34', 'content', '500 ml', 'price_cents', 350, 'cost_cents', 280,
  'unit', 'und', 'active', true, 'min_stock', 0, 'category', 'Bebidas', 'note', null)));
select t.eq((select barcode || ':' || price_cents || ':' || active || ':' || coalesce(note, '-') from catalog_products where name = 'Gaseosa' and brand = 'Inca Kola T34'),
            '7751234000034:350:true:-', 'código real, precio, activo y sin la nota de la plantilla');
select t.eq((select alt_barcodes from catalog_products where barcode = '7751234000034'), array['2003400000011']::text[], 'el interno sigue como código adicional');

-- El perejil (por kg) no lleva código de barras: solo porciones y precio.
select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = '2003400000028'), 'barcode', '2003400000028', 'name', 'Perejil T34', 'price_cents', 800,
  'unit', 'kg', 'active', true, 'min_stock', 0, 'category', 'Verduras', 'igv_kind', 'exonerado', 'perishable', true, 'shelf_life_days', 5,
  'bulk', '{"by_weight": false, "by_amount": true, "stock_control": "none", "min_amount_cents": 20,
            "portions": [{"id": "r", "name": "Ramita", "price_cents": 20, "grams": 25, "pieces": 3}]}'::jsonb)));

-- ── Ya se vende: por código (con el nombre completo) y por porción ──
-- El stock real entra con una recepción (otra prueba); aquí se permite vender sin stock solo durante este paso.
reset role;
create temp table t34_neg as select allow_negative_stock as v from settings;
update settings set allow_negative_stock = true;
set role authenticated;
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = '7751234000034'), 'quantity', 2),
                    jsonb_build_object('product_id', (select id from products where barcode = '2003400000028'), 'quantity', 1,
                                       'bulk', '{"form": "portion", "portion_id": "r", "count": 2}'::jsonb)),
  '[{"method": "efectivo", "amount_cents": 740}]');
select t.eq((select total_cents from sales order by number desc limit 1), 740, '2 × 3.50 + 2 ramitas × 0.20');
select t.eq((select name from sale_items where sale_id = (select id from sales order by number desc limit 1) and unit = 'und'),
            'Gaseosa Inca Kola T34 500 ml', 'la venta guarda el nombre completo');
select t.eq((select no_stock from sale_items where sale_id = (select id from sales order by number desc limit 1) and unit = 'kg'), true, 'el perejil sin control de stock');
reset role;
update settings set allow_negative_stock = (select v from t34_neg);

-- ── La vendedora no activa ni cambia productos ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
set role authenticated;
select t.fails($$select save_products(jsonb_build_array(jsonb_build_object(
  'id', (select id from products where barcode = '7751234000034'), 'barcode', '7751234000034', 'name', 'Gaseosa', 'price_cents', 1,
  'unit', 'und', 'active', true, 'min_stock', 0)))$$, 'permiso');
reset role;
