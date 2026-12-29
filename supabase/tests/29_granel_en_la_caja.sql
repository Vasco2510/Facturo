-- Pruebas de 0030 (bloque 151: granel en la Caja). Corre después de 28. Usa la dueña d0 de antes.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Permisos de ejecución ──
select t.eq(has_function_privilege('anon', 'public.pos_bulk_line(products,jsonb,numeric)', 'execute'), false, 'anon no calcula líneas a granel');
select t.eq(has_function_privilege('anon', 'public.register_sale(jsonb,jsonb,jsonb,jsonb,text)', 'execute'), false, 'anon sigue sin vender');
select t.eq(has_function_privilege('anon', 'public.pos_move_stock(uuid,movement_type,numeric,uuid,text)', 'execute'), false, 'anon no mueve stock');
select t.eq(has_function_privilege('authenticated', 'public.register_sale(jsonb,jsonb,jsonb,jsonb,text)', 'execute'), true, 'authenticated sí vende');

-- ── Productos: queso con monto, porción y peso; apio sin control de stock; arroz sin datos de granel ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select save_products($$[
  {"id": null, "barcode": "T29-QUESO", "name": "Queso T29", "price_cents": 1200, "unit": "kg", "active": true, "min_stock": 0, "stock": 5, "stock_note": "Stock inicial",
   "bulk": {"by_weight": true, "by_amount": true, "stock_control": "approx", "min_amount_cents": 100,
            "portions": [{"id": "p1", "name": "Lonja", "price_cents": 150, "grams": 100, "pieces": 2}]}},
  {"id": null, "barcode": "T29-APIO", "name": "Apio T29", "price_cents": 600, "unit": "kg", "active": true, "min_stock": 0, "stock": 0,
   "bulk": {"by_weight": true, "by_amount": true, "stock_control": "none", "portions": []}},
  {"id": null, "barcode": "T29-SOLOPESO", "name": "Arroz T29", "price_cents": 400, "unit": "kg", "active": true, "min_stock": 0, "stock": 20},
  {"id": null, "barcode": "T29-GAS", "name": "Gaseosa T29", "price_cents": 350, "unit": "und", "active": true, "min_stock": 0, "stock": 10}
]$$::jsonb);
reset role;

-- ── La función pura ──
select t.eq((select qty || ':' || total_cents || ':' || fixed from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "amount", "amount_cents": 200}', 99)),
            '0.167:200:true', 'por monto: 200 / 12.00 por kg = 167 g, se cobra el monto exacto');
select t.eq((select qty || ':' || total_cents || ':' || fixed from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "portion", "portion_id": "p1", "count": 2}', 99)),
            '0.200:300:true', 'por porción: 2 lonjas = 200 g y S/ 3.00');
select t.eq((select qty || ':' || total_cents || ':' || fixed from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "weight"}', 0.5)),
            '0.500:600:false', 'por peso: precio por kg × peso');
select t.fails($$select * from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "amount", "amount_cents": 50}', 1)$$, 'El monto mínimo de venta');
select t.fails($$select * from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "portion", "portion_id": "zz", "count": 1}', 1)$$, 'no tiene esa porción');
select t.fails($$select * from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "portion", "portion_id": "p1", "count": 1.5}', 1)$$, 'entero desde 1');
select t.fails($$select * from pos_bulk_line((select p from products p where p.barcode = 'T29-QUESO'), '{"form": "raro"}', 1)$$, 'Forma de venta inválida');
select t.fails($$select * from pos_bulk_line((select p from products p where barcode = 'T29-SOLOPESO'), '{"form": "amount", "amount_cents": 200}', 1)$$, 'no se vende por monto');
select t.fails($$select * from pos_bulk_line((select p from products p where barcode = 'T29-GAS'), '{"form": "weight"}', 1)$$, 'no se vende a granel');

-- ── Ventas ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
-- Por monto: la caja dice cantidad 99, pero la base calcula 0.167 kg y cobra 200.
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 99,
                    'bulk', '{"form": "amount", "amount_cents": 200}'::jsonb)),
  '[{"method": "efectivo", "amount_cents": 200}]');
select t.eq((select quantity from sale_items where sale_id = (select id from sales order by number desc limit 1)), 0.167, 'cantidad calculada por la base');
select t.eq((select line_total_cents from sale_items where sale_id = (select id from sales order by number desc limit 1)), 200, 'total exacto del monto');
select t.eq((select total_cents from sales order by number desc limit 1), 200, 'la venta cobra el monto');
select t.eq((select stock from products where barcode = 'T29-QUESO'), 4.833, 'el stock baja lo estimado');
-- Por porción.
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 1,
                    'bulk', '{"form": "portion", "portion_id": "p1", "count": 2}'::jsonb)),
  '[{"method": "efectivo", "amount_cents": 300}]');
select t.eq((select stock from products where barcode = 'T29-QUESO'), 4.633, 'dos lonjas bajan 200 g');
-- Por peso con la marca de granel: igual que antes.
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 0.5, 'bulk', '{"form": "weight"}'::jsonb)),
  '[{"method": "efectivo", "amount_cents": 600}]');
select t.eq((select total_cents from sales order by number desc limit 1), 600, 'por peso: 0.5 kg a 12.00');
-- Lo que no manda bulk se calcula como siempre (0010).
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-GAS'), 'quantity', 2)),
  '[{"method": "efectivo", "amount_cents": 700}]');
select t.eq((select stock from products where barcode = 'T29-GAS'), 8::numeric, 'unidades sin bulk, como antes');
-- Por monto no recibe precio por mayor ni promoción: el total es el monto aunque haya escalón.
reset role;
insert into wholesale_tiers (product_id, min_qty, price_cents) select id, 0.1, 800 from products where barcode = 'T29-QUESO';
set role authenticated;
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 1,
                    'bulk', '{"form": "amount", "amount_cents": 500}'::jsonb)),
  '[{"method": "efectivo", "amount_cents": 500}]');
select t.eq((select discount_cents from sale_items where sale_id = (select id from sales order by number desc limit 1)), 0, 'sin precio por mayor en monto');
-- Lo inválido se rechaza y no deja nada.
select t.fails($$select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 1,
  'bulk', '{"form": "amount", "amount_cents": 50}'::jsonb)), '[{"method": "efectivo", "amount_cents": 50}]')$$, 'monto mínimo');
select t.fails($$select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-SOLOPESO'), 'quantity', 1,
  'bulk', '{"form": "amount", "amount_cents": 200}'::jsonb)), '[{"method": "efectivo", "amount_cents": 200}]')$$, 'no se vende por monto');
select t.fails($$select register_sale(jsonb_build_array(
  jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 1, 'bulk', '{"form": "weight"}'::jsonb),
  jsonb_build_object('product_id', (select id from products where barcode = 'T29-QUESO'), 'quantity', 1)), '[{"method": "efectivo", "amount_cents": 2400}]')$$, 'granel repetido');
select t.eq((select stock from products where barcode = 'T29-QUESO'), 4.133 - 0.417, 'lo rechazado no movió stock');

-- ── Anular devuelve lo descontado ──
select void_sale((select s.id from sales s join sale_items i on i.sale_id = s.id join products p on p.id = i.product_id
                  where p.barcode = 'T29-QUESO' and i.line_total_cents = 200 order by s.number desc limit 1), 'prueba de granel');
select t.eq((select stock from products where barcode = 'T29-QUESO'), 4.133 - 0.417 + 0.167, 'anular devuelve los 167 g');

-- ── Sin control de stock: no mueve el inventario al vender ni al anular o devolver ──
select register_sale(
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-APIO'), 'quantity', 1,
                    'bulk', '{"form": "amount", "amount_cents": 100}'::jsonb)),
  '[{"method": "efectivo", "amount_cents": 100}]');
select t.eq((select no_stock from sale_items where sale_id = (select id from sales order by number desc limit 1)), true, 'la línea queda sin control');
select t.eq((select stock from products where barcode = 'T29-APIO'), 0::numeric, 'vender sin control no toca el stock');
select t.eq((select count(*) from stock_movements where product_id = (select id from products where barcode = 'T29-APIO') and type = 'sale'), 0::bigint, 'sin movimiento de venta');
select return_items((select id from sales order by number desc limit 1),
  jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T29-APIO'), 'quantity', 0.05)), 'prueba', 'efectivo');
select t.eq((select stock from products where barcode = 'T29-APIO'), 0::numeric, 'devolver sin control no toca el stock');
select void_sale((select id from sales order by number desc limit 1), 'prueba de granel sin control');
select t.eq((select stock from products where barcode = 'T29-APIO'), 0::numeric, 'anular sin control no toca el stock');
select t.eq((select count(*) from stock_movements where product_id = (select id from products where barcode = 'T29-APIO')), 0::bigint, 'ningún movimiento del apio');
reset role;
