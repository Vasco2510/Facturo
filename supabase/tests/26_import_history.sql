-- Pruebas de 0027 (bloque 177: subir los datos del equipo a la nube con import_history). Corre después de 25.
-- Usuarios de antes: la dueña d0 y Vero vendedora (f1).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select t.eq(has_function_privilege('anon', 'public.import_history(text,jsonb)', 'execute'), false, 'anon no sube datos');
select t.eq(has_function_privilege('authenticated', 'public.import_history(text,jsonb)', 'execute'), true, 'la app llama import_history');
select t.eq(has_function_privilege('authenticated', 'public.pos_import_one(text,jsonb)', 'execute'), false, 'la función interna no se llama');

-- Solo la dueña.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
set role authenticated;
select t.fails($$select import_history('suppliers', '[]')$$, 'Solo el dueño sube datos');
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d0', false);
set role authenticated;
select t.fails($$select import_history('cosas', '[]')$$, 'Tipo de carga desconocido');
select t.fails($$select import_history('suppliers', '{}')$$, 'lista de filas es inválida');

-- ── Proveedores: por id y por nombre ──
select t.eq((import_history('suppliers', '[{"id": "00000000-0000-0000-0000-000000002601", "name": "Proveedor T26", "phone": "999"}]')->>'uploaded'), '1', 'proveedor subido');
select t.eq((import_history('suppliers', '[{"id": "00000000-0000-0000-0000-000000002601", "name": "Proveedor T26"}]')->>'skipped'), '1', 'repetido: se salta');
select t.eq((select count(*) from suppliers where name = 'Proveedor T26'), 1::bigint, 'no se duplicó');
select t.eq((import_history('suppliers', '[{"id": "00000000-0000-0000-0000-000000002602", "name": "proveedor  t26"}]')->'mapped'->>'00000000-0000-0000-0000-000000002602'),
            '00000000-0000-0000-0000-000000002601', 'mismo nombre con otro id: devuelve el de la nube');

-- ── Productos: con su stock, sin moverlo ──
select t.eq((import_history('products', $j$[
  {"id": "00000000-0000-0000-0000-000000002611", "barcode": "T26-A", "name": "Producto T26 A", "price_cents": 500, "cost_cents": 300, "stock": 7,
   "unit": "und", "active": true, "category": "Abarrotes", "min_stock": 2, "supplier_id": "00000000-0000-0000-0000-000000002601",
   "alt_barcodes": ["T26-A-EXTRA"], "wholesale": [{"min_qty": 6, "price_cents": 450}]},
  {"id": "00000000-0000-0000-0000-000000002612", "barcode": "T26-B", "name": "Producto T26 B", "price_cents": 300, "stock": 3, "unit": "und", "active": false},
  {"id": "00000000-0000-0000-0000-000000002614", "barcode": "T26-C", "name": "Producto sin precio", "stock": 0, "unit": "und"}
]$j$)->>'uploaded'), '2', 'dos productos subidos (el tercero no trae precio)');
select t.eq((select stock from products where barcode = 'T26-A'), 7.000, 'el stock llega como el del equipo');
select t.eq((select count(*) from stock_movements where product_id = '00000000-0000-0000-0000-000000002611'), 0::bigint, 'subir un producto no inventa movimientos');
select t.eq((select count(*) from product_codes where code = 'T26-A-EXTRA' and product_id = '00000000-0000-0000-0000-000000002611'), 1::bigint, 'código extra');
select t.eq((select count(*) from wholesale_tiers where product_id = '00000000-0000-0000-0000-000000002611'), 1::bigint, 'precio por mayor');
select t.eq((select active from products where barcode = 'T26-B'), false, 'respeta si estaba desactivado');
select t.eq((import_history('products', '[{"id": "00000000-0000-0000-0000-000000002611", "barcode": "T26-A", "name": "x", "price_cents": 1, "stock": 0, "unit": "und"}]')->>'skipped'), '1', 'producto repetido: se salta');
select t.eq((select price_cents from products where barcode = 'T26-A'), 500, 'lo que ya estaba no se pisa');
select t.eq((select count(*) from products where barcode = 'T26-C'), 0::bigint, 'el producto malo no deja nada a medias');
select t.eq((jsonb_array_length(import_history('products', '[{"id": "00000000-0000-0000-0000-000000002614", "barcode": "T26-C", "name": "Producto sin precio", "stock": 0, "unit": "und"}]')->'errors')), 1, 'una fila mala vuelve en errors');

-- El mismo código con otro id se reapunta al de la nube.
select t.eq((import_history('products', '[{"id": "00000000-0000-0000-0000-000000002613", "barcode": "T26-A", "name": "Otro con el mismo código", "price_cents": 100, "stock": 1, "unit": "und"}]')
            ->'mapped'->>'00000000-0000-0000-0000-000000002613'), '00000000-0000-0000-0000-000000002611', 'mismo código: se reapunta al de la nube');

-- Combo, historial de precios y promoción.
select t.eq((import_history('products', $j$[{"id": "00000000-0000-0000-0000-000000002615", "barcode": "T26-COMBO", "name": "Combo T26", "price_cents": 700, "stock": 0, "unit": "und"}]$j$)->>'uploaded'), '1', 'combo creado');
select t.eq((import_history('combos', '[{"id": "00000000-0000-0000-0000-000000002615", "combo": [{"product_id": "00000000-0000-0000-0000-000000002611", "quantity": 1}, {"product_id": "00000000-0000-0000-0000-000000002612", "quantity": 1}]}]')->>'uploaded'), '1', 'partes del combo');
select t.eq((import_history('combos', '[{"id": "00000000-0000-0000-0000-000000002615", "combo": [{"product_id": "00000000-0000-0000-0000-000000002611", "quantity": 1}]}]')->>'skipped'), '1', 'combo repetido: se salta');
select t.eq((import_history('price_changes', '[{"id": "00000000-0000-0000-0000-000000002621", "product_id": "00000000-0000-0000-0000-000000002611", "old_price_cents": 450, "new_price_cents": 500, "user_name": "Dueña", "created_at": "2026-02-01T12:00:00Z"}]')->>'uploaded'), '1', 'cambio de precio');
select t.eq((select created_at from price_changes where id = '00000000-0000-0000-0000-000000002621'), '2026-02-01T12:00:00Z'::timestamptz, 'con su fecha de entonces');
select t.eq((import_history('promotions', '[{"id": "00000000-0000-0000-0000-000000002631", "product_id": "00000000-0000-0000-0000-000000002611", "kind": "nxm", "n": 3, "m": 2, "active": true}]')->>'uploaded'), '1', 'promoción');

-- ── Clientes ──
select t.eq((import_history('customers', '[{"doc_type": "DNI", "doc_number": "26262626", "name": "Cliente T26", "credit_limit_cents": 100}]')->>'uploaded'), '1', 'cliente');
select t.eq((import_history('customers', '[{"doc_type": "DNI", "doc_number": "26262626", "name": "Cliente T26"}]')->>'skipped'), '1', 'cliente repetido: se salta');

-- ── Turno y efectivo ──
select t.eq((import_history('shifts', '[{"id": "00000000-0000-0000-0000-000000002641", "opened_at": "2026-01-05T13:00:00Z", "opened_by_name": "Dueña", "opening_float_cents": 5000,
  "closed_at": "2026-01-05T23:00:00Z", "closed_by_name": "Dueña", "counted_cents": 6000, "expected_cents": 6050, "sales_count": 2, "count": {"1000": 6}}]')->>'uploaded'), '1', 'turno cerrado');
select t.eq((select difference_cents from cash_shifts where id = '00000000-0000-0000-0000-000000002641'), -50, 'la diferencia se calcula');
select t.eq((import_history('cash_moves', '[{"id": "00000000-0000-0000-0000-000000002651", "shift_id": "00000000-0000-0000-0000-000000002641", "direction": "out", "amount_cents": 800, "reason": "Pago a proveedor", "user_name": "Dueña", "created_at": "2026-01-05T18:00:00Z"}]')->>'uploaded'), '1', 'salida de efectivo');

-- ── Ventas: con los precios de entonces, sin mover stock ──
select t.eq((import_history('sales', $j$[
  {"id": "00000000-0000-0000-0000-000000002661", "number": 90001, "created_at": "2026-01-05T15:00:00Z", "cashier_name": "Dueña",
   "customer": null, "subtotal_cents": 381, "tax_cents": 69, "total_cents": 450, "gross_cents": 450, "status": "completed",
   "lines": [{"product_id": "00000000-0000-0000-0000-000000002611", "barcode": "T26-A", "name": "Producto T26 A", "unit_price_cents": 450, "quantity": 1,
              "line_total_cents": 450, "unit_cost_cents": 280}],
   "payments": [{"method": "efectivo", "amount_cents": 450, "received_cents": 500, "change_cents": 50}]},
  {"id": "00000000-0000-0000-0000-000000002662", "number": 90001, "created_at": "2026-01-06T15:00:00Z", "cashier_name": "Alguien que ya no está",
   "customer": {"doc_type": "DNI", "doc_number": "26262626", "name": "Cliente T26"}, "subtotal_cents": 509, "tax_cents": 91, "total_cents": 600, "status": "completed",
   "lines": [{"product_id": "00000000-0000-0000-0000-000000002611", "barcode": "T26-A", "name": "Producto T26 A", "unit_price_cents": 300, "quantity": 2, "line_total_cents": 600}],
   "payments": [{"method": "fiado", "amount_cents": 600}],
   "returns": [{"id": "00000000-0000-0000-0000-000000002671", "created_at": "2026-01-07T10:00:00Z", "reason": "Vencido", "refund_method": "fiado", "refund_cents": 300,
                "lines": [{"product_id": "00000000-0000-0000-0000-000000002611", "name": "Producto T26 A", "quantity": 1, "amount_cents": 300}]}]},
  {"id": "00000000-0000-0000-0000-000000002663", "number": 90003, "created_at": "2026-01-08T15:00:00Z", "cashier_name": "Dueña",
   "subtotal_cents": 254, "tax_cents": 46, "total_cents": 300, "status": "voided", "voided_at": "2026-01-08T16:00:00Z", "void_reason": "Error de cobro",
   "lines": [{"product_id": "00000000-0000-0000-0000-000000002612", "barcode": "T26-B", "name": "Producto T26 B", "unit_price_cents": 300, "quantity": 1, "line_total_cents": 300}],
   "payments": [{"method": "yape", "amount_cents": 300, "reference": "Y123"}]},
  {"id": "00000000-0000-0000-0000-000000002664", "number": 90004, "created_at": "2026-01-09T15:00:00Z", "cashier_name": "Dueña",
   "subtotal_cents": 254, "tax_cents": 46, "total_cents": 300, "status": "completed",
   "lines": [{"product_id": "00000000-0000-0000-0000-0000000099ff", "name": "Producto que no está", "unit_price_cents": 300, "quantity": 1, "line_total_cents": 300}],
   "payments": [{"method": "efectivo", "amount_cents": 300}]}
]$j$)->>'uploaded'), '3', 'tres ventas subidas (la cuarta tiene un producto que no está)');
select t.eq((select count(*) from sales where id = '00000000-0000-0000-0000-000000002664'), 0::bigint, 'la venta con error no deja nada a medias');
select t.eq((select count(*) from sale_items where product_id = '00000000-0000-0000-0000-0000000099ff'), 0::bigint, 'ni sus líneas');
select t.eq((select stock from products where barcode = 'T26-A'), 7.000, 'las ventas de antes NO mueven el stock');
select t.eq((select unit_price_cents from sale_items where sale_id = '00000000-0000-0000-0000-000000002661'), 450, 'el precio de entonces, no el de hoy (500)');
select t.eq((select unit_cost_cents from sale_items where sale_id = '00000000-0000-0000-0000-000000002661'), 280, 'el costo de entonces');
select t.eq((select created_at from sales where id = '00000000-0000-0000-0000-000000002661'), '2026-01-05T15:00:00Z'::timestamptz, 'la fecha de la venta');
select t.eq((select number from sales where id = '00000000-0000-0000-0000-000000002661'), 90001::bigint, 'conserva su número');
select t.eq((select merged_from_number from sales where id = '00000000-0000-0000-0000-000000002662'), 90001::bigint, 'el número repetido guarda el original');
select t.eq((select number <> 90001 from sales where id = '00000000-0000-0000-0000-000000002662'), true, 'y recibe uno nuevo');
select t.eq((select status::text from sales where id = '00000000-0000-0000-0000-000000002663'), 'voided', 'anulada sigue anulada');
select t.eq((select count(*) from sale_returns where id = '00000000-0000-0000-0000-000000002671'), 1::bigint, 'devolución');
select t.eq((select balance_cents from credit_accounts where doc_number = '26262626'), 300::bigint, 'el fiado pasa el tope de entonces y queda: 600 - 300 devueltos');
select t.eq((import_history('sales', '[{"id": "00000000-0000-0000-0000-000000002661", "number": 1, "subtotal_cents": 1, "tax_cents": 0, "total_cents": 1}]')->>'skipped'), '1', 'venta repetida: se salta');
select t.eq((select count(*) from sales where id = '00000000-0000-0000-0000-000000002661'), 1::bigint, 'sin duplicar');

-- El próximo ticket de la caja sigue después del más alto subido.
select register_sale(jsonb_build_array(jsonb_build_object('product_id', (select id from products where barcode = 'T26-A'), 'quantity', 1)),
                     '[{"method": "efectivo", "amount_cents": 500}]');
select t.eq((select max(number) > 90003 from sales), true, 'el correlativo sigue después de lo subido');
select t.eq((select stock from products where barcode = 'T26-A'), 6.000, 'una venta de hoy sí mueve el stock');

-- ── Comprobante, kardex, pago a proveedor, abono ──
select t.eq((import_history('purchase_docs', $j$[
  {"id": "00000000-0000-0000-0000-000000002681", "type": "factura", "supplier_ruc": "20123456789", "supplier_name": "Proveedor T26",
   "supplier_id": "00000000-0000-0000-0000-000000002601", "number": "F001-26", "issued_on": "2026-01-04", "condition": "credito", "due_on": "2026-02-04",
   "base_cents": 2000, "igv_cents": 360, "total_cents": 2360, "lines_include_igv": false, "status": "aplicado", "created_at": "2026-01-04T10:00:00Z",
   "created_by_name": "Dueña", "applied_at": "2026-01-04T11:00:00Z", "applied_by_name": "Dueña", "receipt_id": "00000000-0000-0000-0000-000000002691",
   "lines": [{"product_id": "00000000-0000-0000-0000-000000002611", "quantity": 10, "unit_cost_cents": 200}]}
]$j$)->>'uploaded'), '1', 'comprobante aplicado');
select t.eq((select count(*) from purchase_doc_lines where doc_id = '00000000-0000-0000-0000-000000002681'), 1::bigint, 'con su línea');
select t.eq((import_history('movements', $j$[
  {"id": "00000000-0000-0000-0000-0000000026a1", "product_id": "00000000-0000-0000-0000-000000002611", "type": "purchase", "quantity": 10, "stock_after": 10,
   "note": "Factura F001-26", "user_name": "Dueña", "created_at": "2026-01-04T11:00:00Z", "receipt_id": "00000000-0000-0000-0000-000000002691",
   "supplier": "Proveedor T26", "document": "Factura F001-26", "expires_on": "2026-12-31", "purchase_doc_id": "00000000-0000-0000-0000-000000002681"},
  {"id": "00000000-0000-0000-0000-0000000026a2", "product_id": "00000000-0000-0000-0000-000000002611", "type": "sale", "quantity": -1, "stock_after": 9,
   "sale_id": "00000000-0000-0000-0000-000000002661", "note": "Venta #90001", "user_name": "Dueña", "created_at": "2026-01-05T15:00:00Z"},
  {"id": "00000000-0000-0000-0000-0000000026a3", "product_id": "00000000-0000-0000-0000-000000002611", "type": "adjustment", "quantity": -1, "stock_after": 8,
   "note": "Merma", "waste_reason": "roto", "unit_cost_cents": 200, "created_at": "2026-01-10T09:00:00Z"}
]$j$)->>'uploaded'), '3', 'kardex de entonces');
select t.eq((select stock from products where barcode = 'T26-A'), 6.000, 'el kardex de antes tampoco mueve el stock');
select t.eq((import_history('movements', '[{"id": "00000000-0000-0000-0000-0000000026a1", "product_id": "00000000-0000-0000-0000-000000002611", "type": "purchase", "quantity": 1, "stock_after": 1}]')->>'skipped'), '1', 'movimiento repetido: se salta');
select t.eq((import_history('supplier_payments', '[{"id": "00000000-0000-0000-0000-0000000026b1", "doc_id": "00000000-0000-0000-0000-000000002681", "created_at": "2026-01-05T18:00:00Z",
  "amount_cents": 800, "method": "efectivo", "user_name": "Dueña", "cash_move_id": "00000000-0000-0000-0000-000000002651"}]')->>'uploaded'), '1', 'pago a proveedor');
select t.eq((select supplier_payment_id from cash_moves where id = '00000000-0000-0000-0000-000000002651'), '00000000-0000-0000-0000-0000000026b1'::uuid, 'su salida de caja queda vinculada');
select t.eq((import_history('credit_payments', '[{"id": "00000000-0000-0000-0000-0000000026c1", "doc_type": "DNI", "doc_number": "26262626", "created_at": "2026-01-20T12:00:00Z",
  "amount_cents": 100, "method": "efectivo", "user_name": "Dueña"}]')->>'uploaded'), '1', 'abono');
select t.eq((select balance_cents from credit_accounts where doc_number = '26262626'), 200::bigint, 'el saldo con el abono');
select t.eq((jsonb_array_length(import_history('credit_payments', '[{"id": "00000000-0000-0000-0000-0000000026c2", "doc_type": "DNI", "doc_number": "00000000", "amount_cents": 100, "method": "efectivo"}]')->'errors')), 1, 'abono de un cliente que no está: error');
select t.eq((import_history('purchase_doc_photos', '[{"id": "00000000-0000-0000-0000-000000002681", "photo_path": "00000000-0000-0000-0000-000000002681/foto-1.jpg"}]')->>'uploaded'), '1', 'foto del comprobante');
select t.eq((import_history('purchase_doc_photos', '[{"id": "00000000-0000-0000-0000-000000002681", "photo_path": "00000000-0000-0000-0000-000000002681/foto-2.jpg"}]')->>'skipped'), '1', 'ya tenía foto: se salta');
reset role;
