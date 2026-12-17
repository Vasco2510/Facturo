-- Pruebas de 0021 (Etapa D: comprobantes de compra, revisar, aplicar, anular, cuentas por pagar y lista). Corre después de 18.
-- Usuarios de 16: el admin 'a' (con «Registrar compras») y Beto vendedor (d3, sin compras ni finanzas).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Preparación: productos propios y una tabla para guardar los id ──
create table t.ids (k text primary key, id uuid);
grant select, insert on t.ids to authenticated;
insert into products (barcode, name, price_cents, cost_cents, unit) values
  ('9900000000001', 'Arroz Costeño', 450, 400, 'und'),
  ('9900000000002', 'Queso Fresco', 2500, null, 'kg'),
  ('9900000000003', 'Pack Compra', 800, null, 'und');
insert into combo_items (combo_id, part_id, quantity)
  select c.id, p.id, 2 from products c, products p where c.barcode = '9900000000003' and p.barcode = '9900000000001';
insert into t.ids select 'arroz', id from products where barcode = '9900000000001';
insert into t.ids select 'queso', id from products where barcode = '9900000000002';
insert into t.ids select 'pack', id from products where barcode = '9900000000003';

-- ── Ayudantes con los textos de la app ──
select t.eq(pos_normalize_doc_number(' f001 - 00000123 '), 'F001-123', 'serie-número normalizado');
select t.eq(pos_normalize_doc_number('F001-0'), 'F001-0', 'el cero solo se queda');
select t.eq(pos_normalize_doc_number('F01-123'), null::text, 'serie de 3 caracteres no vale');
select t.eq(pos_supplier_key('', '  Bodega   NORTE '), 'nombre:bodega norte', 'clave por nombre sin RUC');
select t.eq(pos_purchase_doc_text('guia', '', 'X', 5000), 'Guía de remisión (sin número) de X', 'la guía no muestra monto');
select t.eq(pos_fold('  Ñandú CAFÉ '), 'ñandu cafe', 'sin tildes y con ñ');

-- ── Sin «Registrar compras» no se registra nada ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select save_purchase_draft('{"type": "factura"}')$$, 'No tienes permiso para registrar compras');
select t.fails($$insert into purchase_docs (type, lines_include_igv) values ('factura', false)$$, 'permission denied');
reset role;

-- ── Forma del borrador (cleanPurchaseDoc) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select save_purchase_draft('{"type": "recibo"}')$$, 'Tipo de comprobante desconocido');
select t.fails($$select save_purchase_draft('{"type": "factura", "supplier_ruc": "2010007097"}')$$, 'El RUC tiene 11 dígitos');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'factura', 'supplier_name', repeat('a', 101)))$$, 'hasta 100 caracteres');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'nota_venta', 'number', repeat('9', 21)))$$, 'El número puede tener hasta 20 caracteres');
select t.fails($$select save_purchase_draft('{"type": "factura", "issued_on": "2026-02-30"}')$$, 'Fecha de emisión inválida');
select t.fails($$select save_purchase_draft('{"type": "factura", "condition": "credito", "due_on": "mañana"}')$$, 'Fecha de vencimiento inválida');
select t.fails($$select save_purchase_draft('{"type": "factura", "condition": "fiado"}')$$, 'Condición de pago desconocida');
select t.fails($$select save_purchase_draft('{"type": "factura", "base_cents": -1}')$$, 'Los montos deben ser cero o más');
select t.fails($$select save_purchase_draft('{"type": "factura", "total_cents": 10.5}')$$, 'Los montos deben ser cero o más');
select t.fails($$select save_purchase_draft('{"type": "factura", "lines": [{"quantity": 1, "unit_cost_cents": 100}]}')$$, 'Cada línea necesita un producto');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'factura', 'lines', jsonb_build_array(
  jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 0, 'unit_cost_cents', 100))))$$,
  'La cantidad de cada línea debe ser mayor que cero');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'factura', 'lines', jsonb_build_array(
  jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 1))))$$,
  'El costo unitario debe ser cero o más');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'factura', 'lines', jsonb_build_array(
  jsonb_build_object('product_id', gen_random_uuid(), 'quantity', 1, 'unit_cost_cents', 1))))$$, 'Producto no encontrado');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'factura', 'lines',
  (select jsonb_agg(jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 1, 'unit_cost_cents', 1))
   from generate_series(1, 201))))$$, 'hasta 200 líneas');
select t.fails($$select save_purchase_draft(jsonb_build_object('type', 'factura', 'note', repeat('n', 201)))$$, 'La nota puede tener hasta 200 caracteres');

-- ── Un borrador a medias se guarda (y queda en la bitácora) ──
insert into t.ids select 'f1', (save_purchase_draft('{"type": "factura", "number": "f001 - 00000007"}')).id;
reset role;
select t.eq((select number || ':' || lines_include_igv || ':' || status || ':' || created_by_name from purchase_docs where id = (select id from t.ids where k = 'f1')),
            'F001-7:false:borrador:Admin', 'número normalizado; en factura las líneas van sin IGV');
select t.eq((select count(*) from activity_log where kind = 'producto' and detail = 'Empezó el comprobante de compra Factura F001-7'), 1::bigint,
            'bitácora del borrador nuevo');
set role authenticated;
select t.eq((select string_agg(check_id, ',' order by ord) from purchase_doc_checks((select id from t.ids where k = 'f1'))),
            'ruc,proveedor,numero,serie,repetido,fecha,total,suma,igv,lineas', 'chequeos de una factura, en orden');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f1')) where not ok and level = 'error' order by ord limit 1),
            'Falta el RUC del proveedor', 'el primer problema');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f1')) where check_id = 'lineas'),
            'Agrega al menos una línea (producto y cantidad)', 'sin líneas');
select t.fails($$select apply_purchase_doc((select id from t.ids where k = 'f1'))$$, 'No se puede aplicar: Falta el RUC del proveedor');

-- ── Se completa: factura a crédito, líneas sin IGV que suman la base ──
select save_purchase_draft(jsonb_build_object(
  'id', (select id from t.ids where k = 'f1'), 'type', 'factura', 'supplier_ruc', '201 0007 0970',
  'supplier_name', '  Distribuidora   Sol SAC ', 'number', 'F001-7', 'issued_on', (pos_lima_today() - 1)::text,
  'condition', 'credito', 'due_on', (pos_lima_today() + 3)::text, 'base_cents', 10000, 'igv_cents', 1800, 'total_cents', 11800,
  'lines', jsonb_build_array(
    jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 10, 'unit_cost_cents', 500),
    jsonb_build_object('product_id', (select id from t.ids where k = 'queso'), 'quantity', 2.5, 'unit_cost_cents', 2000))));
select t.eq((select supplier_ruc || ':' || supplier_name from purchase_docs where id = (select id from t.ids where k = 'f1')),
            '20100070970:Distribuidora Sol SAC', 'RUC sin espacios y razón social limpia');
select t.eq((select count(*) from purchase_doc_lines where doc_id = (select id from t.ids where k = 'f1')), 2::bigint, 'las líneas se reemplazan');
select t.eq((select count(*) from purchase_doc_checks((select id from t.ids where k = 'f1')) where not ok), 0::bigint, 'todo en verde');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f1')) where check_id = 'lineas'),
            'Las líneas suman S/ 100.00, igual que la base (sin IGV)', 'suma de líneas contra la base');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f1')) where check_id = 'ruc'), 'RUC 20100070970 válido', 'RUC válido');
select t.eq((select string_agg(name || ':' || coalesce(current_cents::text, '-') || ':' || new_cents || ':' || changed, ',')
             from purchase_cost_offers((select id from t.ids where k = 'f1'))),
            'Arroz Costeño:400:590:true,Queso Fresco:-:2360:true', 'costos con IGV que se ofrecen');

-- ── Otro borrador con el mismo número del mismo proveedor ──
insert into t.ids select 'f2', (save_purchase_draft(jsonb_build_object(
  'type', 'boleta', 'supplier_ruc', '20100070970', 'supplier_name', 'DISTRIBUIDORA SOL SAC', 'number', 'F001-7',
  'issued_on', (pos_lima_today() + 1)::text, 'condition', 'credito', 'due_on', (pos_lima_today() - 5)::text,
  'base_cents', 1000, 'igv_cents', 100, 'total_cents', 1200,
  'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 2, 'unit_cost_cents', 500, 'amount_cents', 1300))))).id;
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'serie'),
            'Una boleta electrónica suele tener serie que empieza con B: ¿es otro tipo de comprobante?', 'aviso de serie');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'repetido'),
            'Ya está registrado: Factura F001-7 de este proveedor (borrador)', 'repetido (el RUC manda, no el nombre)');
select t.eq((select message like 'La fecha __/__/____ es posterior a hoy' from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'fecha'),
            true, 'fecha futura');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'vencimiento'),
            'El vencimiento es anterior a la emisión', 'vencimiento antes de la emisión');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'suma'),
            'Base S/ 10.00 + IGV S/ 1.00 = S/ 11.00, no S/ 12.00', 'base + IGV no da el total');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'igv'),
            'El 18 % de la base sería S/ 1.80, no S/ 1.00 (¿hay productos exonerados?)', 'aviso del IGV');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'lineas'),
            'Las líneas suman S/ 13.00 y el total es S/ 12.00 (diferencia S/ 1.00)', 'el importe anotado manda; boleta con IGV');
select t.eq((select message from purchase_doc_checks((select id from t.ids where k = 'f2')) where check_id = 'importes'),
            'Una línea: cantidad × costo unitario no da el importe anotado', 'importe raro');

-- ── Guía con un combo y media unidad ──
insert into t.ids select 'f3', (save_purchase_draft(jsonb_build_object(
  'type', 'guia', 'supplier_ruc', '20100070970', 'supplier_name', 'Distribuidora Sol SAC', 'number', 'T001-5',
  'issued_on', pos_lima_today()::text,
  'lines', jsonb_build_array(
    jsonb_build_object('product_id', (select id from t.ids where k = 'pack'), 'quantity', 1, 'unit_cost_cents', 0),
    jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 1.5, 'unit_cost_cents', 0))))).id;
select t.eq((select string_agg(check_id, ',' order by ord) from purchase_doc_checks((select id from t.ids where k = 'f3'))),
            'ruc,proveedor,numero,serie,repetido,fecha,productos', 'la guía no revisa montos');
select t.fails($$select apply_purchase_doc((select id from t.ids where k = 'f3'))$$,
  'No se puede aplicar: Pack Compra: un combo no recibe stock (registra sus partes); Arroz Costeño: se vende por unidad, la cantidad va sin decimales');
select t.eq((select count(*) from purchase_cost_offers((select id from t.ids where k = 'f3'))), 0::bigint, 'la guía no ofrece costos');
select delete_purchase_draft((select id from t.ids where k = 'f3'));
reset role;
select t.eq((select count(*) from purchase_docs where id = (select id from t.ids where k = 'f3')), 0::bigint, 'borrador descartado');
select t.eq((select count(*) from activity_log where detail = 'Descartó el borrador Guía de remisión T001-5 de Distribuidora Sol SAC'), 1::bigint,
            'bitácora del descarte');

-- ── Foto del comprobante (bucket privado purchase-docs) ──
select t.eq((select public::text || ':' || file_size_limit || ':' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'purchase-docs'),
            'false:2097152:image/png,image/jpeg,image/webp', 'bucket privado de 2 MB');
set role authenticated;
insert into storage.objects (bucket_id, name) select 'purchase-docs', id::text || '/foto-1.jpg' from t.ids where k = 'f1';
select t.fails($$insert into storage.objects (bucket_id, name) values ('purchase-docs', 'otro/foto.jpg')$$, 'row-level security');
select t.fails(format($f$insert into storage.objects (bucket_id, name) values ('purchase-docs', '%s/foto.jpg')$f$, gen_random_uuid()), 'row-level security');
select t.fails($$select set_purchase_doc_photo((select id from t.ids where k = 'f1'), 'x/foto.jpg')$$, 'Foto: ruta inválida');
select t.fails($$select set_purchase_doc_photo((select id from t.ids where k = 'f1'), (select id::text || '/no-subida.jpg' from t.ids where k = 'f1'))$$,
               'Primero sube la foto');
select set_purchase_doc_photo((select id from t.ids where k = 'f1'), (select id::text || '/foto-1.jpg' from t.ids where k = 'f1'));
reset role;
select t.eq((select count(*) from activity_log where detail = 'Puso la foto de Factura F001-7 de Distribuidora Sol SAC por S/ 118.00'), 1::bigint,
            'bitácora de la foto');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select count(*) from storage.objects where bucket_id = 'purchase-docs'), 0::bigint, 'el vendedor no ve las fotos');
select t.eq((select count(*) from purchase_docs), 0::bigint, 'ni los comprobantes');
select t.eq((select count(*) from purchase_doc_lines), 0::bigint, 'ni sus líneas');
select t.fails($$select purchase_doc_checks(gen_random_uuid())$$, 'No tienes permiso');
reset role;

-- ── Aplicar: recepción, costos elegidos y estado (bloque 125) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select apply_purchase_doc(gen_random_uuid())$$, 'Comprobante no encontrado');
-- Un borrador con el mismo número también cuenta como repetido: se descarta y se aplica el bueno.
select t.fails($$select apply_purchase_doc((select id from t.ids where k = 'f1'))$$,
               'No se puede aplicar: Ya está registrado: Boleta F001-7 de este proveedor (borrador)');
select delete_purchase_draft((select id from t.ids where k = 'f2'));
select apply_purchase_doc((select id from t.ids where k = 'f1'), array[(select id from t.ids where k = 'arroz')]);
-- El mismo borrador otra vez, ahora frente a uno aplicado.
reset role;
delete from t.ids where k = 'f2';
set role authenticated;
insert into t.ids select 'f2', (save_purchase_draft(jsonb_build_object(
  'type', 'boleta', 'supplier_ruc', '20100070970', 'supplier_name', 'Otra razón', 'number', 'F001-00007', 'issued_on', pos_lima_today()::text,
  'base_cents', 1000, 'igv_cents', 180, 'total_cents', 1180,
  'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 2, 'unit_cost_cents', 590))))).id;
reset role;
select t.eq((select status || ':' || applied_by_name || ':' || (receipt_id is not null) from purchase_docs where id = (select id from t.ids where k = 'f1')),
            'aplicado:Admin:true', 'queda aplicado, con quién');
select t.eq((select stock from products where barcode = '9900000000001') || ':' || (select stock from products where barcode = '9900000000002'),
            '10.000:2.500', 'ingresó el stock');
select t.eq((select string_agg(distinct note || ' | ' || document || ' | ' || supplier || ' | ' || type, ',') from stock_movements
             where purchase_doc_id = (select id from t.ids where k = 'f1')),
            'Recepción · Distribuidora Sol SAC · doc. Factura F001-7 | Factura F001-7 | Distribuidora Sol SAC | purchase', 'movimientos de la recepción');
select t.eq((select count(distinct receipt_id) || ':' || count(*) from stock_movements where purchase_doc_id = (select id from t.ids where k = 'f1')),
            '1:2', 'una recepción con dos ingresos');
select t.eq((select coalesce(cost_cents::text, '-') from products where barcode = '9900000000001') || ':' ||
            (select coalesce(cost_cents::text, '-') from products where barcode = '9900000000002'), '590:-', 'solo cambia el costo elegido');
select t.eq((select count(*) from activity_log where detail in (
  'Aplicó Factura F001-7 de Distribuidora Sol SAC por S/ 118.00: ingresaron 2 productos',
  'Costo de Arroz Costeño: S/ 4.00 → S/ 5.90 (Factura F001-7)')), 2::bigint, 'bitácora del aplicar y del costo');
set role authenticated;
select t.fails($$select apply_purchase_doc((select id from t.ids where k = 'f1'))$$, 'ya está aplicado: no se aplica dos veces');
select t.fails($$select save_purchase_draft(jsonb_build_object('id', (select id from t.ids where k = 'f1'), 'type', 'factura'))$$,
               'El comprobante ya está aplicado: no se puede editar');
select t.fails($$select delete_purchase_draft((select id from t.ids where k = 'f1'))$$, 'Solo se descarta un borrador');
select t.fails($$select apply_purchase_doc((select id from t.ids where k = 'f2'))$$, 'No se puede aplicar: Ya está registrado: Factura F001-7 de este proveedor (aplicado)');
-- La foto de un aplicado es su respaldo: no se quita ni se borra; sí se cambia por otro archivo.
select t.fails($$select set_purchase_doc_photo((select id from t.ids where k = 'f1'), null)$$, 'es su respaldo: no se quita');
delete from storage.objects where bucket_id = 'purchase-docs'; -- RLS: 0 filas
select t.eq((select count(*) from storage.objects where bucket_id = 'purchase-docs'), 1::bigint, 'la foto del aplicado no se borra');
insert into storage.objects (bucket_id, name) select 'purchase-docs', id::text || '/foto-2.jpg' from t.ids where k = 'f1';
select set_purchase_doc_photo((select id from t.ids where k = 'f1'), (select id::text || '/foto-2.jpg' from t.ids where k = 'f1'));
delete from storage.objects where bucket_id = 'purchase-docs';
select t.eq((select string_agg(name, ',') from storage.objects where bucket_id = 'purchase-docs'),
            (select id::text || '/foto-2.jpg' from t.ids where k = 'f1'), 'se borra la vieja, queda la que usa');
reset role;
select t.eq((select count(*) from activity_log where detail = 'Cambió la foto de Factura F001-7 de Distribuidora Sol SAC por S/ 118.00'), 1::bigint,
            'bitácora del cambio de foto');

-- ── Cuentas por pagar (bloque 127) ──
set role authenticated;
select t.eq((select balance_cents || ':' || status || ':' || days_left from payables where doc_id = (select id from t.ids where k = 'f1')),
            '11800:por_vencer:3', 'deuda por vencer');
select t.eq((select alert from payables where doc_id = (select id from t.ids where k = 'f1')),
            'Factura F001-7 de Distribuidora Sol SAC: debes S/ 118.00, vence en 3 días (' || pos_day_label(pos_lima_today() + 3) || ')', 'texto del aviso');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f2'), 100, 'yape')$$, 'Primero aplica el comprobante');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 100, 'fiado')$$, 'Elige el medio de pago');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 0, 'yape')$$, 'Monto inválido');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 20000, 'yape')$$, 'El saldo es S/ 118.00: no se puede pagar más');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 100, 'yape', repeat('1', 61))$$, 'La referencia es muy larga');
select register_supplier_payment((select id from t.ids where k = 'f1'), 5000, 'yape', ' 123 ');
reset role;
select t.eq((select count(*) from activity_log where detail = 'Pagó S/ 50.00 (Yape 123) de Factura F001-7 de Distribuidora Sol SAC; queda S/ 68.00'),
            1::bigint, 'bitácora del pago');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 100, 'yape')$$, 'No tienes permiso para pagar a proveedores');
select t.eq((select count(*) from payables), 0::bigint, 'el vendedor no ve las cuentas por pagar');
select t.eq((select count(*) from supplier_payments), 0::bigint, 'ni los pagos');
reset role;

-- En efectivo sale de la caja del turno abierto.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
do $$ begin
  if exists (select 1 from cash_shifts where closed_at is null) then perform close_shift(0, 'cierre antes de probar'); end if;
end $$;
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 800, 'efectivo')$$, 'abre un turno o elige otro medio');
select open_shift(1000);
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 2000, 'efectivo')$$,
               'En la caja debería haber S/ 10.00: no alcanza para ese pago');
insert into t.ids select 'p2', (register_supplier_payment((select id from t.ids where k = 'f1'), 800, 'efectivo')).id;
reset role;
select t.eq((select m.direction || ':' || m.amount_cents || ':' || m.reason || ':' || (p.cash_move_id = m.id)
             from cash_moves m join supplier_payments p on p.id = m.supplier_payment_id where p.id = (select id from t.ids where k = 'p2')),
            'out:800:Pago a proveedor: Factura F001-7 · Distribuidora Sol SAC:true', 'salida de caja marcada con el pago');
select t.eq((select expected_cents from pos_shift_expected((select s from cash_shifts s where closed_at is null), now())), 200,
            'la caja ya cuenta la salida');
select t.eq((select paid_cents || ':' || balance_cents from payables where doc_id = (select id from t.ids where k = 'f1')), '5800:6000', 'pagos parciales');

-- Nota de venta sin RUC, vencida.
set role authenticated;
insert into t.ids select 'f4', (save_purchase_draft(jsonb_build_object(
  'type', 'nota_venta', 'supplier_name', 'Bodega Norte', 'number', 'nv-15', 'issued_on', (pos_lima_today() - 10)::text,
  'condition', 'credito', 'due_on', (pos_lima_today() - 2)::text, 'base_cents', 3000, 'total_cents', 3000,
  'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from t.ids where k = 'queso'), 'quantity', 1, 'unit_cost_cents', 3000))))).id;
select t.eq((select string_agg(check_id, ',' order by ord) from purchase_doc_checks((select id from t.ids where k = 'f4'))),
            'proveedor,numero,repetido,fecha,vencimiento,total,suma,productos,lineas', 'nota de venta: RUC opcional, número libre');
select apply_purchase_doc((select id from t.ids where k = 'f4'));
select t.eq((select status || ':' || days_left || ':' || alert from payables where doc_id = (select id from t.ids where k = 'f4')),
            'vencido:-2:Nota de venta nv-15 de Bodega Norte: debes S/ 30.00, venció hace 2 días (' || pos_day_label(pos_lima_today() - 2) || ')',
            'deuda vencida');
select t.eq((select string_agg(name || ':' || balance_cents || ':' || overdue_cents || ':' || due_soon_cents || ':' || doc_count, ','
                               order by overdue_cents desc, balance_cents desc) from payables_by_supplier),
            'Bodega Norte:3000:3000:0:1,Distribuidora Sol SAC:6000:0:6000:1', 'saldo por proveedor, primero lo vencido');
select register_supplier_payment((select id from t.ids where k = 'f1'), 6000, 'transferencia', 'OP-9');
select t.eq((select status || ':' || balance_cents from payables where doc_id = (select id from t.ids where k = 'f1')), 'pagado:0', 'quedó pagado');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f1'), 1, 'yape')$$, 'Este comprobante ya está pagado');
select t.eq((select string_agg(name, ',') from payables_by_supplier), 'Bodega Norte', 'el pagado sale del saldo por proveedor');
reset role;
select t.eq((select count(*) from activity_log where detail = 'Pagó S/ 60.00 (Transferencia OP-9) de Factura F001-7 de Distribuidora Sol SAC; quedó pagado'),
            1::bigint, 'bitácora del último pago');

-- ── Anular (bloque 125) ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select void_purchase_doc((select id from t.ids where k = 'f4'), 'x')$$, 'No tienes permiso para registrar compras');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select void_purchase_doc((select id from t.ids where k = 'f2'), 'x')$$, 'Un borrador no se anula: se descarta');
select t.fails($$select void_purchase_doc((select id from t.ids where k = 'f4'), '   ')$$, 'Indica el motivo de la anulación');
select t.fails($$select void_purchase_doc((select id from t.ids where k = 'f4'), repeat('m', 201))$$, 'hasta 200 caracteres');
select void_purchase_doc((select id from t.ids where k = 'f4'), ' mal registrado ');
reset role;
select t.eq((select stock from products where barcode = '9900000000002'), 2.500::numeric(12, 3), 'el stock vuelve');
select t.eq((select count(*) from stock_movements where type = 'adjustment' and quantity = -1
             and note = 'Anulación de Nota de venta nv-15 · mal registrado'), 1::bigint, 'ajuste que revierte el ingreso');
select t.eq((select status || ':' || voided_by_name || ':' || void_reason from purchase_docs where id = (select id from t.ids where k = 'f4')),
            'anulado:Admin:mal registrado', 'queda anulado con quién y por qué');
select t.eq((select count(*) from activity_log where detail = 'Anuló Nota de venta nv-15 de Bodega Norte por S/ 30.00: mal registrado'), 1::bigint,
            'bitácora de la anulación');
set role authenticated;
select t.fails($$select void_purchase_doc((select id from t.ids where k = 'f4'), 'otra vez')$$, 'Este comprobante ya está anulado');
select t.fails($$select apply_purchase_doc((select id from t.ids where k = 'f4'))$$, 'está anulado: regístralo de nuevo');
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f4'), 100, 'yape')$$, 'El comprobante está anulado');
select t.eq((select count(*) from payables where doc_id = (select id from t.ids where k = 'f4')), 0::bigint, 'el anulado ya no es deuda');
select t.eq((select count(*) from payables_by_supplier), 0::bigint, 'nadie debe nada');

-- Al contado no hay deuda.
insert into t.ids select 'f5', (save_purchase_draft(jsonb_build_object(
  'type', 'boleta', 'supplier_ruc', '20600123450', 'supplier_name', 'Mercado Central', 'number', 'B001-88', 'issued_on', pos_lima_today()::text,
  'base_cents', 1000, 'igv_cents', 180, 'total_cents', 1180,
  'lines', jsonb_build_array(jsonb_build_object('product_id', (select id from t.ids where k = 'arroz'), 'quantity', 2, 'unit_cost_cents', 590))))).id;
select apply_purchase_doc((select id from t.ids where k = 'f5'));
select t.fails($$select register_supplier_payment((select id from t.ids where k = 'f5'), 100, 'yape')$$, 'El comprobante es al contado: se pagó al recibirlo');
select t.eq((select count(*) from payables where doc_id = (select id from t.ids where k = 'f5')), 0::bigint, 'al contado no aparece en por pagar');

-- ── Lista de comprobantes (bloque 128) ──
select delete_purchase_draft((select id from t.ids where k = 'f2'));
insert into t.ids select 'f6', (save_purchase_draft('{"type": "boleta"}')).id;
select t.eq((select string_agg(number, ',') from search_purchase_docs('f001-00000007')), 'F001-7', 'busca por serie-número con ceros');
select t.eq((select string_agg(number, ',') from search_purchase_docs('sol DISTRIBUIDORA')), 'F001-7', 'varias palabras, sin mayúsculas');
select t.eq((select string_agg(number, ',') from search_purchase_docs('2060012345')), 'B001-88', 'por RUC');
select t.eq((select string_agg(number, ',') from search_purchase_docs('nota venta')), 'nv-15', 'por tipo (los anulados también)');
select t.eq((select count(*) from search_purchase_docs()), 4::bigint, 'sin filtro, también el borrador sin fecha');
select t.eq((select string_agg(coalesce(nullif(number, ''), '(borrador)'), ',') from search_purchase_docs()),
            '(borrador),B001-88,F001-7,nv-15', 'del más nuevo al más viejo');
select t.eq((select string_agg(number, ',') from search_purchase_docs('', pos_lima_today() - 5, pos_lima_today())), 'B001-88,F001-7',
            'por fechas: sin el borrador sin fecha');
select t.eq((select string_agg(number, ',') from search_purchase_docs('', null, null, 'aplicado', 'factura')), 'F001-7', 'por estado y tipo');
select t.fails($$select * from search_purchase_docs('', pos_lima_today(), pos_lima_today() - 1)$$, 'La fecha «desde» es posterior a «hasta».');
select t.fails($$select * from search_purchase_docs('', null, null, 'pagado')$$, 'Estado desconocido');
select t.eq((select doc_count || ':' || applied_count || ':' || applied_base_cents || ':' || applied_igv_cents || ':' || applied_total_cents
                    || ':' || draft_count || ':' || voided_count || ':' || voided_total_cents || ':' || credit_cents from purchase_list_totals()),
            '4:2:11000:1980:12980:1:1:3000:11800', 'totales del período');
select t.eq((select tipo || ':' || tipo_sunat || ':' || serie || ':' || numero || ':' || condicion || ':' || vencimiento || ':' || base || ':' || igv || ':' || total || ':' || estado
             from purchase_docs_export where id = (select id from t.ids where k = 'f1')),
            'Factura:01:F001:7:crédito:' || (pos_lima_today() + 3) || ':100.00:18.00:118.00:aplicado', 'fila del CSV para el contador');
select t.eq((select tipo_sunat || ':' || serie || ':' || numero || ':' || anulado_el || ':' || motivo_anulacion
             from purchase_docs_export where id = (select id from t.ids where k = 'f4')),
            '::nv-15:' || pos_lima_today() || ':mal registrado', 'nota de venta anulada');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select * from search_purchase_docs('sol')$$, 'No tienes permiso para ver los comprobantes');
select t.eq((select count(*) from purchase_docs_export), 0::bigint, 'el vendedor no ve el CSV');
reset role;

-- ── Lo aplicado no se repite ni a mano: índice único por proveedor y número ──
select t.fails($$update purchase_docs set status = 'aplicado', applied_at = now(), number = 'F001-7', supplier_ruc = '20100070970'
                 where id = (select id from t.ids where k = 'f6')$$, 'purchase_docs_applied_number');

-- ── Se cierra el turno de la prueba ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select close_shift(200, 'fin de la prueba');
reset role;

\echo 'TODAS LAS PRUEBAS SQL PASARON'
