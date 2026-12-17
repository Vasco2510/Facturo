-- Etapa D (bloques 122 a 128): Cuentas. Comprobantes de compra con foto, revisar, aplicar y anular, cuentas por pagar
-- y lista de comprobantes. Mismas reglas que la app (src/domain/purchaseDocs.ts, payables.ts y purchaseList.ts, y
-- applyPurchaseDoc / voidPurchaseDoc / registerSupplierPayment de src/data/localRepository.ts).
-- Estado: BORRADOR probado solo en un Postgres local (tests/run_local.sh), aún no en Supabase.
--
-- Qué cambia:
-- - purchase_docs y purchase_doc_lines: el comprobante (factura, boleta, nota de venta o guía) con su proveedor,
--   serie-número, fechas, condición, montos, foto y estado (borrador / aplicado / anulado), y sus líneas (producto,
--   cantidad, costo unitario, importe opcional). Solo se escriben con funciones:
--   save_purchase_draft (crea o edita un borrador; solo revisa la forma, como cleanPurchaseDoc),
--   delete_purchase_draft, set_purchase_doc_photo, apply_purchase_doc y void_purchase_doc.
-- - purchase_doc_checks(id): los mismos chequeos y textos que purchaseDocChecks (error impide aplicar, aviso no).
--   purchase_cost_offers(id): los costos con IGV que el comprobante ofrece actualizar (costUpdateOffers).
-- - apply_purchase_doc(id, costos): registra la recepción (ingreso con proveedor y documento, movimientos con
--   purchase_doc_id), actualiza los costos elegidos y lo deja aplicado, todo o nada. Un aplicado no se aplica dos veces.
-- - void_purchase_doc(id, motivo): revierte cada ingreso con un ajuste y lo deja anulado; los costos no se tocan.
-- - supplier_payments y register_supplier_payment: pagos parciales de un comprobante aplicado a crédito, sin pasar
--   el saldo; en efectivo sale de la caja (cash_moves con supplier_payment_id en el turno abierto).
-- - Vistas payables (cada comprobante por pagar con saldo, días y estado vencido / por vencer / al día / pagado) y
--   payables_by_supplier (saldo por proveedor), con «por vencer» = dentro de 7 días, hoy incluido.
-- - search_purchase_docs y purchase_list_totals (lista de comprobantes, bloque 128) y la vista purchase_docs_export
--   (las columnas del CSV para el contador).
-- - Bucket privado "purchase-docs" (máx. 2 MB, PNG/JPEG/WebP) para las fotos, en la carpeta del comprobante
--   (<id del comprobante>/<archivo>). La foto de un comprobante aplicado o anulado es su respaldo: no se borra.
-- Escribe quien tiene «Registrar compras»; lee también quien ve o registra finanzas (Cuentas › Por pagar).
-- Los pagos los registra quien tiene «Registrar compras» o «Registrar y corregir finanzas».

-- ───────────────────────── Ayudantes (textos como en la app) ─────────────────────────

create or replace function pos_purchase_type_label(p_type text) returns text
language sql immutable as $$
  select case p_type when 'factura' then 'Factura' when 'boleta' then 'Boleta' when 'nota_venta' then 'Nota de venta'
                     when 'guia' then 'Guía de remisión' else p_type end
$$;

-- Serie-número de SUNAT: «f001 - 00000123» → «F001-123»; nulo si no tiene esa forma (normalizeDocNumber).
create or replace function pos_normalize_doc_number(p_raw text) returns text
language sql immutable as $$
  select m[1] || '-' || m[2]
  from (select regexp_match(upper(btrim(coalesce(p_raw, ''))), '^([A-Z0-9]{4})\s*-\s*0*(\d{1,8})$') as m) x
  where m is not null
$$;

-- Clave del proveedor para buscar repetidos y agrupar saldos: el RUC, o el nombre si no hay RUC (supplierKeyOf).
create or replace function pos_supplier_key(p_ruc text, p_name text) returns text
language sql immutable as $$
  select case when coalesce(p_ruc, '') <> '' then 'ruc:' || p_ruc
              else 'nombre:' || lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')) end
$$;

-- Sin mayúsculas ni tildes (deja la ñ, como foldText).
create or replace function pos_fold(p text) returns text
language sql immutable as $$
  select btrim(lower(translate(coalesce(p, ''), 'ÁÉÍÓÚÜÀÈÌÒÙÄËÏÖáéíóúüàèìòùäëïö', 'AEIOUUAEIOUAEIOaeiouuaeiouaeio')))
$$;

create or replace function pos_day_label(d date) returns text
language sql immutable as $$
  select to_char(d, 'DD/MM/YYYY')
$$;

-- «Factura F001-123» (purchaseDocReference).
create or replace function pos_purchase_doc_reference(p_type text, p_number text) returns text
language sql immutable as $$
  select pos_purchase_type_label(p_type) || ' ' || coalesce(nullif(p_number, ''), '(sin número)')
$$;

-- «Factura F001-123 de Distribuidora SAC por S/ 118.00» (purchaseDocText).
create or replace function pos_purchase_doc_text(p_type text, p_number text, p_supplier text, p_total integer) returns text
language sql immutable as $$
  select concat_ws(' ', pos_purchase_doc_reference(p_type, p_number),
                   'de ' || nullif(p_supplier, ''),
                   case when p_type <> 'guia' and p_total > 0 then 'por ' || pos_pen(p_total) end)
$$;

-- Lee comprobantes: quien registra compras o ve / registra finanzas (Cuentas › Por pagar).
create or replace function pos_can_see_purchases() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select has_permission('registrar_compras') or has_permission('ver_finanzas') or has_permission('registrar_finanzas')
$$;

create or replace function pos_my_name() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select display_name from profiles where id = auth.uid()
$$;

-- ───────────────────────── Comprobantes y líneas (bloque 123) ─────────────────────────

create table purchase_docs (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('factura', 'boleta', 'nota_venta', 'guia')),
  supplier_ruc text not null default '' check (supplier_ruc = '' or supplier_ruc ~ '^\d{11}$'),
  supplier_name text not null default '' check (char_length(supplier_name) <= 100
                                                and supplier_name = btrim(regexp_replace(supplier_name, '\s+', ' ', 'g'))),
  supplier_id uuid references suppliers (id) on delete set null,
  number text not null default '' check (char_length(number) <= 20),
  issued_on date,
  condition text not null default 'contado' check (condition in ('contado', 'credito')),
  due_on date check (due_on is null or condition = 'credito'),
  base_cents integer not null default 0 check (base_cents >= 0),
  igv_cents integer not null default 0 check (igv_cents >= 0),
  total_cents integer not null default 0 check (total_cents >= 0),
  -- En una factura las líneas suelen ir sin IGV: la suma se compara con la base; si no, con el total.
  lines_include_igv boolean not null,
  photo_path text check (photo_path is null
                         or (photo_path like (id::text || '/%') and photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$')),
  note text check (note is null or char_length(note) between 1 and 200),
  status text not null default 'borrador' check (status in ('borrador', 'aplicado', 'anulado')),
  created_at timestamptz not null default now(),
  created_by uuid references profiles (id),
  created_by_name text,
  updated_at timestamptz not null default now(),
  applied_at timestamptz,
  applied_by uuid references profiles (id),
  applied_by_name text,
  -- La recepción que generó al aplicarse (stock_movements.receipt_id).
  receipt_id uuid,
  voided_at timestamptz,
  voided_by uuid references profiles (id),
  voided_by_name text,
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 200),
  constraint purchase_docs_applied check ((status = 'borrador') = (applied_at is null)),
  constraint purchase_docs_voided check ((status = 'anulado') = (voided_at is not null and void_reason is not null))
);
create index on purchase_docs (issued_on desc);
create index on purchase_docs (status);
-- Un mismo serie-número del mismo proveedor no se aplica dos veces (el chequeo «repetido» lo avisa antes).
create unique index purchase_docs_applied_number on purchase_docs (pos_supplier_key(supplier_ruc, supplier_name), number)
  where status = 'aplicado' and number <> '';

create table purchase_doc_lines (
  doc_id uuid not null references purchase_docs (id) on delete cascade,
  position integer not null check (position between 1 and 200),
  product_id uuid not null references products (id),
  quantity numeric(12, 3) not null check (quantity > 0),
  -- Costo por unidad (o por kg) tal como viene, con o sin IGV según lines_include_igv.
  unit_cost_cents integer not null check (unit_cost_cents >= 0),
  -- Importe impreso de la línea, si se anotó: manda en la suma (el costo unitario puede traer más decimales).
  amount_cents integer check (amount_cents >= 0),
  primary key (doc_id, position)
);
create index on purchase_doc_lines (product_id);

-- Los ingresos que generó cada comprobante (para anularlo).
alter table stock_movements add column purchase_doc_id uuid references purchase_docs (id);
create index on stock_movements (purchase_doc_id) where purchase_doc_id is not null;

alter table purchase_docs enable row level security;
alter table purchase_doc_lines enable row level security;
create policy "compras lee comprobantes" on purchase_docs for select to authenticated using (pos_can_see_purchases());
create policy "compras lee líneas" on purchase_doc_lines for select to authenticated using (pos_can_see_purchases());
revoke all on purchase_docs, purchase_doc_lines from anon, authenticated;
grant select on purchase_docs, purchase_doc_lines to authenticated;

-- Importe de una línea: el impreso si se anotó; si no, cantidad × costo, redondeado al céntimo (lineAmount).
create or replace function pos_line_amount(l purchase_doc_lines) returns integer
language sql immutable as $$
  select coalesce(l.amount_cents, round(l.quantity * l.unit_cost_cents)::integer)
$$;

-- ───────────────────────── Guardar y descartar el borrador (bloque 124) ─────────────────────────

-- Céntimos de un campo JSON: nulo si no viene; 'error' si no es un entero de 0 o más.
create or replace function pos_json_cents(j jsonb) returns integer
language plpgsql immutable as $$
begin
  if j is null or jsonb_typeof(j) = 'null' then return null; end if;
  if jsonb_typeof(j) <> 'number' or (j::text)::numeric < 0 or (j::text)::numeric <> trunc((j::text)::numeric)
     or (j::text)::numeric > 2147483647 then
    raise exception 'pos_json_cents';
  end if;
  return (j::text)::integer;
end;
$$;

-- Fecha AAAA-MM-DD válida (isValidDay); nula si viene vacía.
create or replace function pos_json_day(p text, p_error text) returns date
language plpgsql immutable as $$
declare v date;
begin
  if nullif(btrim(coalesce(p, '')), '') is null then return null; end if;
  if btrim(p) !~ '^20\d{2}-\d{2}-\d{2}$' then raise exception '%', p_error; end if;
  begin
    v := btrim(p)::date;
  exception when others then
    raise exception '%', p_error;
  end;
  if to_char(v, 'YYYY-MM-DD') <> btrim(p) then raise exception '%', p_error; end if;
  return v;
end;
$$;

-- Crea (sin "id") o edita (con "id") un borrador. Campos como PurchaseDocInput, en snake_case:
-- {id, type, supplier_ruc, supplier_name, supplier_id, number, issued_on, condition, due_on, base_cents, igv_cents,
--  total_cents, lines_include_igv, lines: [{product_id, quantity, unit_cost_cents, amount_cents}], note}.
-- Solo revisa la forma (cleanPurchaseDoc): lo que falta queda vacío, un borrador se guarda a medias. Las líneas
-- se reemplazan todas. Un comprobante aplicado o anulado ya no se edita.
create or replace function save_purchase_draft(p_doc jsonb) returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
  v_id uuid;
  v_type text := p_doc->>'type';
  v_ruc text := regexp_replace(coalesce(p_doc->>'supplier_ruc', ''), '\s+', '', 'g');
  v_name text := btrim(regexp_replace(coalesce(p_doc->>'supplier_name', ''), '\s+', ' ', 'g'));
  v_supplier uuid;
  v_number text := btrim(regexp_replace(coalesce(p_doc->>'number', ''), '\s+', ' ', 'g'));
  v_issued date;
  v_condition text := coalesce(nullif(p_doc->>'condition', ''), 'contado');
  v_due date;
  v_base integer;
  v_igv integer;
  v_total integer;
  v_incl boolean;
  v_note text := nullif(btrim(coalesce(p_doc->>'note', '')), '');
  v_lines jsonb := coalesce(p_doc->'lines', '[]');
  l jsonb;
  v_pos integer := 0;
  v_product uuid;
  v_qty numeric;
  v_unit integer;
  v_amount integer;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'Comprobante inválido'; end if;
  if v_type is null or v_type not in ('factura', 'boleta', 'nota_venta', 'guia') then raise exception 'Tipo de comprobante desconocido'; end if;
  if v_ruc <> '' and v_ruc !~ '^\d{11}$' then raise exception 'El RUC tiene 11 dígitos'; end if;
  if char_length(v_name) > 100 then raise exception 'La razón social puede tener hasta 100 caracteres'; end if;
  if v_number <> '' and v_type <> 'nota_venta' then v_number := coalesce(pos_normalize_doc_number(v_number), upper(v_number)); end if;
  if char_length(v_number) > 20 then raise exception 'El número puede tener hasta 20 caracteres'; end if;
  v_issued := pos_json_day(p_doc->>'issued_on', 'Fecha de emisión inválida');
  if v_condition not in ('contado', 'credito') then raise exception 'Condición de pago desconocida'; end if;
  if v_condition = 'credito' then v_due := pos_json_day(p_doc->>'due_on', 'Fecha de vencimiento inválida'); end if;
  begin
    v_base := coalesce(pos_json_cents(p_doc->'base_cents'), 0);
    v_igv := coalesce(pos_json_cents(p_doc->'igv_cents'), 0);
    v_total := coalesce(pos_json_cents(p_doc->'total_cents'), 0);
  exception when others then
    raise exception 'Los montos deben ser cero o más, en céntimos';
  end;
  v_incl := case when jsonb_typeof(p_doc->'lines_include_igv') = 'boolean' then (p_doc->>'lines_include_igv')::boolean
                 else v_type <> 'factura' end;
  if jsonb_typeof(v_lines) <> 'array' then raise exception 'Las líneas deben ser una lista'; end if;
  if jsonb_array_length(v_lines) > 200 then raise exception 'Un comprobante puede tener hasta 200 líneas'; end if;
  if char_length(v_note) > 200 then raise exception 'La nota puede tener hasta 200 caracteres'; end if;
  if nullif(btrim(coalesce(p_doc->>'supplier_id', '')), '') is not null then
    begin
      v_supplier := btrim(p_doc->>'supplier_id')::uuid;
    exception when others then
      raise exception 'Proveedor no encontrado';
    end;
    if not exists (select 1 from suppliers where id = v_supplier) then raise exception 'Proveedor no encontrado'; end if;
  end if;

  if p_doc ? 'id' and jsonb_typeof(p_doc->'id') = 'string' then
    begin
      v_id := (p_doc->>'id')::uuid;
    exception when others then
      raise exception 'Comprobante no encontrado';
    end;
    select * into d from purchase_docs where id = v_id for update;
    if not found then raise exception 'Comprobante no encontrado'; end if;
    if d.status <> 'borrador' then raise exception 'El comprobante ya está %: no se puede editar', d.status; end if;
    update purchase_docs set type = v_type, supplier_ruc = v_ruc, supplier_name = v_name, supplier_id = v_supplier,
      number = v_number, issued_on = v_issued, condition = v_condition, due_on = v_due, base_cents = v_base,
      igv_cents = v_igv, total_cents = v_total, lines_include_igv = v_incl, note = v_note, updated_at = now()
    where id = v_id returning * into d;
    delete from purchase_doc_lines where doc_id = v_id;
  else
    insert into purchase_docs (type, supplier_ruc, supplier_name, supplier_id, number, issued_on, condition, due_on,
                               base_cents, igv_cents, total_cents, lines_include_igv, note, created_by, created_by_name)
    values (v_type, v_ruc, v_name, v_supplier, v_number, v_issued, v_condition, v_due, v_base, v_igv, v_total, v_incl,
            v_note, auth.uid(), pos_my_name())
    returning * into d;
    perform pos_log('producto', 'Empezó el comprobante de compra ' || pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents));
  end if;

  for l in select e from jsonb_array_elements(v_lines) e loop
    v_pos := v_pos + 1;
    if jsonb_typeof(l) <> 'object' or coalesce(l->>'product_id', '') !~ '^[0-9a-fA-F-]{36}$' then
      raise exception 'Cada línea necesita un producto';
    end if;
    v_product := (l->>'product_id')::uuid;
    if not exists (select 1 from products where id = v_product) then raise exception 'Producto no encontrado'; end if;
    if coalesce(jsonb_typeof(l->'quantity'), '') <> 'number' then
      raise exception 'La cantidad de cada línea debe ser mayor que cero';
    end if;
    if round((l->>'quantity')::numeric, 3) <= 0 then raise exception 'La cantidad de cada línea debe ser mayor que cero'; end if;
    v_qty := round((l->>'quantity')::numeric, 3);
    begin
      v_unit := pos_json_cents(l->'unit_cost_cents');
    exception when others then
      raise exception 'El costo unitario debe ser cero o más, en céntimos';
    end;
    if v_unit is null then raise exception 'El costo unitario debe ser cero o más, en céntimos'; end if;
    begin
      v_amount := pos_json_cents(l->'amount_cents');
    exception when others then
      raise exception 'El importe de la línea debe ser cero o más, en céntimos';
    end;
    insert into purchase_doc_lines (doc_id, position, product_id, quantity, unit_cost_cents, amount_cents)
    values (d.id, v_pos, v_product, v_qty, v_unit, v_amount);
  end loop;
  return d;
end;
$$;

-- Descarta un borrador (nunca movió stock). La app borra después su foto del bucket. Lo aplicado se anula.
create or replace function delete_purchase_draft(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare d purchase_docs;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.status <> 'borrador' then raise exception 'Solo se descarta un borrador; un comprobante aplicado se anula'; end if;
  delete from purchase_docs where id = p_id;
  perform pos_log('producto', 'Descartó el borrador ' || pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents));
end;
$$;

-- ───────────────────────── Foto del comprobante (bucket purchase-docs) ─────────────────────────

-- Privado: es un documento del negocio. Más grande que la foto de un producto: hay que leer letras pequeñas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('purchase-docs', 'purchase-docs', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- <id del comprobante>/<archivo>, de un comprobante que existe.
create or replace function pos_purchase_photo_name_ok(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(p_name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$', false)
     and exists (select 1 from purchase_docs where id::text = split_part(p_name, '/', 1))
$$;

-- La foto de un comprobante aplicado o anulado es su respaldo: no se cambia ni se borra.
create or replace function pos_purchase_photo_locked(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from purchase_docs where photo_path = p_name and status <> 'borrador')
$$;

create policy "compras ve fotos de comprobantes" on storage.objects for select to authenticated
  using (bucket_id = 'purchase-docs' and pos_can_see_purchases());
create policy "compras sube fotos de comprobantes" on storage.objects for insert to authenticated
  with check (bucket_id = 'purchase-docs' and has_permission('registrar_compras') and pos_purchase_photo_name_ok(name));
create policy "compras cambia fotos de comprobantes" on storage.objects for update to authenticated
  using (bucket_id = 'purchase-docs' and has_permission('registrar_compras') and not pos_purchase_photo_locked(name))
  with check (bucket_id = 'purchase-docs' and has_permission('registrar_compras') and pos_purchase_photo_name_ok(name)
              and not pos_purchase_photo_locked(name));
create policy "compras borra fotos de comprobantes" on storage.objects for delete to authenticated
  using (bucket_id = 'purchase-docs' and has_permission('registrar_compras') and not pos_purchase_photo_locked(name));

-- Pone (ruta ya subida al bucket) o quita (nulo) la foto. Se puede poner o cambiar aunque esté aplicado (con otro
-- nombre de archivo), pero no quitar.
create or replace function set_purchase_doc_photo(p_id uuid, p_path text) returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare d purchase_docs;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if p_path is null then
    if d.photo_path is null then return d; end if;
    if d.status <> 'borrador' then raise exception 'La foto de un comprobante aplicado es su respaldo: no se quita'; end if;
    update purchase_docs set photo_path = null, updated_at = now() where id = p_id returning * into d;
    return d;
  end if;
  if p_path !~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$' or split_part(p_path, '/', 1) <> p_id::text then
    raise exception 'Foto: ruta inválida';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'purchase-docs' and name = p_path) then
    raise exception 'Primero sube la foto';
  end if;
  if p_path is not distinct from d.photo_path then return d; end if;
  perform pos_log('producto', format('%s la foto de %s', case when d.photo_path is null then 'Puso' else 'Cambió' end,
                                     pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents)));
  update purchase_docs set photo_path = p_path, updated_at = now() where id = p_id returning * into d;
  return d;
end;
$$;

-- ───────────────────────── Revisar: chequeos (bloque 125) ─────────────────────────

-- Todos los chequeos, en el orden de la pantalla de revisión, con los textos de purchaseDocChecks. «error» impide
-- aplicar; «aviso» solo pide mirar. Los que no aplican a ese tipo de comprobante no aparecen.
create or replace function purchase_doc_checks(p_id uuid)
returns table (ord integer, check_id text, ok boolean, level text, message text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  d purchase_docs;
  v_today date := pos_lima_today();
  v_label text;
  v_first text;
  v_expected text;
  t purchase_docs;
  v_ok boolean;
  v_exp integer;
  v_count integer;
  v_combos text;
  v_half text;
  v_problems text[] := '{}';
  v_sum integer;
  v_target integer;
  v_what text;
  v_odd integer;
  v_text text;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  v_label := pos_purchase_type_label(d.type);
  ord := 0;

  -- Proveedor
  if d.supplier_ruc <> '' or d.type <> 'nota_venta' then
    v_ok := pos_valid_ruc(d.supplier_ruc);
    ord := ord + 1; check_id := 'ruc'; ok := v_ok; level := 'error';
    message := case when v_ok then format('RUC %s válido', d.supplier_ruc)
                    when d.supplier_ruc <> '' then format('RUC %s inválido (revisa los 11 dígitos)', d.supplier_ruc)
                    else 'Falta el RUC del proveedor' end;
    return next;
  end if;
  ord := ord + 1; check_id := 'proveedor'; ok := d.supplier_name <> ''; level := 'error';
  message := case when d.supplier_name <> '' then 'Proveedor: ' || d.supplier_name else 'Falta la razón social del proveedor' end;
  return next;

  -- Serie-número
  if d.number = '' then
    ord := ord + 1; check_id := 'numero'; ok := false; level := 'error';
    message := case when d.type = 'nota_venta' then 'Falta el número de la nota de venta' else 'Falta la serie y el número (ej. F001-123)' end;
    return next;
  elsif d.type <> 'nota_venta' and pos_normalize_doc_number(d.number) is null then
    ord := ord + 1; check_id := 'numero'; ok := false; level := 'error';
    message := format('«%s» no es una serie-número válida (ej. F001-123)', d.number);
    return next;
  else
    ord := ord + 1; check_id := 'numero'; ok := true; level := 'error'; message := 'Número ' || d.number;
    return next;
    v_first := left(d.number, 1);
    v_expected := case d.type when 'factura' then 'F' when 'boleta' then 'B' when 'guia' then 'T' end;
    -- Las series de papel empiezan con un número (0001-…): esas no se revisan.
    if v_expected is not null and v_first ~ '^[A-Z]$' then
      ord := ord + 1; check_id := 'serie'; ok := v_first = v_expected; level := 'aviso';
      message := case when v_first = v_expected then 'La serie corresponde a ' || lower(v_label)
                      else format('Una %s electrónica suele tener serie que empieza con %s: ¿es otro tipo de comprobante?', lower(v_label), v_expected) end;
      return next;
    end if;
  end if;
  if d.number <> '' then
    select x.* into t from purchase_docs x
    where x.id <> d.id and x.status <> 'anulado' and x.number = d.number
      and pos_supplier_key(x.supplier_ruc, x.supplier_name) = pos_supplier_key(d.supplier_ruc, d.supplier_name)
    order by x.created_at limit 1;
    ord := ord + 1; check_id := 'repetido'; ok := not found; level := 'error';
    message := case when found then format('Ya está registrado: %s %s de este proveedor (%s)', pos_purchase_type_label(t.type), t.number, t.status)
                    else 'No está registrado antes' end;
    return next;
  end if;

  -- Fechas
  ord := ord + 1; check_id := 'fecha'; level := 'error';
  if d.issued_on is null then ok := false; message := 'Falta la fecha de emisión';
  else
    ok := d.issued_on <= v_today;
    message := case when d.issued_on <= v_today then 'Emitido el ' || pos_day_label(d.issued_on)
                    else format('La fecha %s es posterior a hoy', pos_day_label(d.issued_on)) end;
  end if;
  return next;
  if d.condition = 'credito' then
    ord := ord + 1; check_id := 'vencimiento'; level := 'error';
    if d.due_on is null then ok := false; message := 'A crédito: falta la fecha de vencimiento';
    else
      ok := d.issued_on is null or d.due_on >= d.issued_on;
      message := case when ok then 'A crédito, vence el ' || pos_day_label(d.due_on) else 'El vencimiento es anterior a la emisión' end;
    end if;
    return next;
  end if;

  -- Montos (la guía no trae)
  if d.type <> 'guia' then
    ord := ord + 1; check_id := 'total'; ok := d.total_cents > 0; level := 'error';
    message := case when d.total_cents > 0 then 'Total ' || pos_pen(d.total_cents) else 'Falta el total' end;
    return next;
    ord := ord + 1; check_id := 'suma'; level := 'error';
    ok := abs(d.base_cents + d.igv_cents - d.total_cents) <= 1;
    message := case when ok then format('Base %s + IGV %s = total', pos_pen(d.base_cents), pos_pen(d.igv_cents))
                    else format('Base %s + IGV %s = %s, no %s', pos_pen(d.base_cents), pos_pen(d.igv_cents),
                                pos_pen(d.base_cents + d.igv_cents), pos_pen(d.total_cents)) end;
    return next;
    if d.igv_cents > 0 or d.type = 'factura' then
      v_exp := round(d.base_cents * 0.18)::integer;
      ord := ord + 1; check_id := 'igv'; level := 'aviso'; ok := abs(d.igv_cents - v_exp) <= 1;
      message := case when ok then 'El IGV es el 18 % de la base'
                      when d.igv_cents = 0 then 'Factura sin IGV: ¿productos exonerados?'
                      else format('El 18 %% de la base sería %s, no %s (¿hay productos exonerados?)', pos_pen(v_exp), pos_pen(d.igv_cents)) end;
      return next;
    end if;
  end if;

  -- Líneas
  select count(*)::integer,
         string_agg(p.name, ', ' order by l.position) filter (where pos_is_combo(p.id)),
         string_agg(p.name, ', ' order by l.position) filter (where p.unit = 'und' and l.quantity <> trunc(l.quantity)),
         coalesce(sum(pos_line_amount(l)), 0)::integer,
         count(*) filter (where l.amount_cents is not null
                          and abs(l.amount_cents - l.quantity * l.unit_cost_cents) > greatest(1, ceil(l.quantity / 2)))::integer
    into v_count, v_combos, v_half, v_sum, v_odd
  from purchase_doc_lines l join products p on p.id = l.product_id
  where l.doc_id = d.id;
  if v_count = 0 then
    ord := ord + 1; check_id := 'lineas'; ok := false; level := 'error'; message := 'Agrega al menos una línea (producto y cantidad)';
    return next;
  else
    if v_combos is not null then v_problems := v_problems || (v_combos || ': un combo no recibe stock (registra sus partes)'); end if;
    if v_half is not null then v_problems := v_problems || (v_half || ': se vende por unidad, la cantidad va sin decimales'); end if;
    ord := ord + 1; check_id := 'productos'; ok := cardinality(v_problems) = 0; level := 'error';
    if ok then
      message := format('%s %s con productos del catálogo', v_count, case when v_count = 1 then 'línea' else 'líneas' end);
    else
      v_text := array_to_string(v_problems, '; ');
      message := upper(left(v_text, 1)) || substr(v_text, 2);
    end if;
    return next;
    if d.type <> 'guia' then
      v_target := case when d.lines_include_igv then d.total_cents else d.base_cents end;
      v_what := case when d.lines_include_igv then 'el total' else 'la base (sin IGV)' end;
      ord := ord + 1; check_id := 'lineas'; level := 'error'; ok := abs(v_sum - v_target) <= 1;
      message := case when ok then format('Las líneas suman %s, igual que %s', pos_pen(v_sum), v_what)
                      else format('Las líneas suman %s y %s es %s (diferencia %s)', pos_pen(v_sum), v_what, pos_pen(v_target),
                                  pos_pen(abs(v_sum - v_target))) end;
      return next;
      if v_odd > 0 then
        ord := ord + 1; check_id := 'importes'; ok := false; level := 'aviso';
        message := format('%s: cantidad × costo unitario no da el importe anotado',
                          case when v_odd = 1 then 'Una línea' else v_odd || ' líneas' end);
        return next;
      end if;
    end if;
  end if;
end;
$$;

-- Costos que el comprobante ofrece actualizar (costUpdateOffers): uno por producto, con IGV, promedio ponderado si
-- viene en varias líneas. La guía no trae montos y las líneas a costo 0 (bonificaciones) no se ofrecen.
create or replace function purchase_cost_offers(p_id uuid)
returns table (product_id uuid, name text, current_cents integer, new_cents integer, changed boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare d purchase_docs;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.type = 'guia' then return; end if;
  return query
  with per_line as (
    select l.product_id, l.position, l.quantity,
           round(case when d.lines_include_igv then u.unit else u.unit * 1.18 end) as with_igv
    from purchase_doc_lines l
    cross join lateral (select case when l.amount_cents is not null then l.amount_cents::numeric / l.quantity
                                    else l.unit_cost_cents::numeric end as unit) u
    where l.doc_id = d.id and not (l.unit_cost_cents = 0 and coalesce(l.amount_cents, 0) = 0)
  ), acc as (
    select pl.product_id, min(pl.position) as first_pos, round(sum(pl.with_igv * pl.quantity) / sum(pl.quantity))::integer as new_cents
    from per_line pl group by pl.product_id
  )
  select a.product_id, p.name, p.cost_cents, a.new_cents, p.cost_cents is distinct from a.new_cents
  from acc a join products p on p.id = a.product_id
  order by a.first_pos;
end;
$$;

-- «Costo de Arroz: S/ 3.50 → S/ 3.80» (costChangeText).
create or replace function pos_cost_change_text(p_name text, p_current integer, p_new integer) returns text
language sql immutable as $$
  select format('Costo de %s: %s → %s', p_name, coalesce(pos_pen(p_current), 'sin costo'), pos_pen(p_new))
$$;

-- ───────────────────────── Aplicar y anular (bloque 125) ─────────────────────────

-- Aplica el comprobante: exige que pasen todos los chequeos de nivel «error», registra la recepción (un ingreso por
-- línea, con proveedor y documento «Factura F001-7», como register_receipt), pone el costo con IGV a los productos
-- de p_update_costs que cambian y lo deja aplicado. Todo en una transacción. No se aplica dos veces.
create or replace function apply_purchase_doc(p_id uuid, p_update_costs uuid[] default '{}')
returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
  v_problem text;
  v_receipt uuid := gen_random_uuid();
  v_ref text;
  v_note text;
  v_count integer;
  l purchase_doc_lines;
  o record;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  -- Uno a la vez: el chequeo de repetidos mira los demás comprobantes.
  perform pg_advisory_xact_lock(hashtext('pos.purchase_docs'));
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.status = 'aplicado' then raise exception 'Este comprobante ya está aplicado: no se aplica dos veces'; end if;
  if d.status = 'anulado' then raise exception 'Este comprobante está anulado: regístralo de nuevo si corresponde'; end if;
  select c.message into v_problem from purchase_doc_checks(p_id) c where not c.ok and c.level = 'error' order by c.ord limit 1;
  if v_problem is not null then raise exception 'No se puede aplicar: %', v_problem; end if;

  v_ref := pos_purchase_doc_reference(d.type, d.number);
  v_note := concat_ws(' · ', 'Recepción', nullif(d.supplier_name, ''), 'doc. ' || v_ref);
  select count(*) into v_count from purchase_doc_lines where doc_id = p_id;
  for l in select * from purchase_doc_lines where doc_id = p_id order by position loop
    perform 1 from products where id = l.product_id for update;
    perform pos_move_stock(l.product_id, 'purchase', l.quantity, null, v_note);
    update stock_movements set receipt_id = v_receipt, supplier = nullif(d.supplier_name, ''), document = v_ref, purchase_doc_id = d.id
    where id = (select id from stock_movements where product_id = l.product_id and receipt_id is null
                order by created_at desc, id desc limit 1);
  end loop;
  perform pos_log('producto', format('Aplicó %s: ingresaron %s %s', pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents),
                                     v_count, case when v_count = 1 then 'producto' else 'productos' end));

  for o in select * from purchase_cost_offers(p_id) c where c.changed and c.product_id = any (coalesce(p_update_costs, '{}')) loop
    update products set cost_cents = o.new_cents where id = o.product_id;
    perform pos_log('producto', format('%s (%s)', pos_cost_change_text(o.name, o.current_cents, o.new_cents), v_ref));
  end loop;

  update purchase_docs set status = 'aplicado', applied_at = now(), applied_by = auth.uid(), applied_by_name = pos_my_name(),
         receipt_id = v_receipt, updated_at = now()
  where id = p_id returning * into d;
  return d;
end;
$$;

-- Anula un comprobante aplicado: por cada ingreso que generó deja un ajuste que lo revierte (el kardex no se borra)
-- con la nota «Anulación de Factura F001-7 · motivo». Los costos actualizados no se tocan; los pagos quedan como
-- registro pero ya no cuentan en ningún saldo.
create or replace function void_purchase_doc(p_id uuid, p_reason text) returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_note text;
  m stock_movements;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.status = 'borrador' then raise exception 'Un borrador no se anula: se descarta'; end if;
  if d.status = 'anulado' then raise exception 'Este comprobante ya está anulado'; end if;
  if v_reason = '' then raise exception 'Indica el motivo de la anulación'; end if;
  if char_length(v_reason) > 200 then raise exception 'El motivo puede tener hasta 200 caracteres'; end if;
  v_note := format('Anulación de %s · %s', pos_purchase_doc_reference(d.type, d.number), v_reason);
  for m in select * from stock_movements where purchase_doc_id = p_id and type = 'purchase' order by created_at, id loop
    perform 1 from products where id = m.product_id for update;
    perform pos_move_stock(m.product_id, 'adjustment', -m.quantity, null, v_note);
  end loop;
  update purchase_docs set status = 'anulado', voided_at = now(), voided_by = auth.uid(), voided_by_name = pos_my_name(),
         void_reason = v_reason, updated_at = now()
  where id = p_id returning * into d;
  perform pos_log('producto', format('Anuló %s: %s', pos_purchase_doc_text(d.type, d.number, d.supplier_name, d.total_cents), v_reason));
  return d;
end;
$$;

-- ───────────────────────── Cuentas por pagar (bloque 127) ─────────────────────────

create table supplier_payments (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references purchase_docs (id),
  created_at timestamptz not null default now(),
  amount_cents integer not null check (amount_cents > 0),
  method payment_method not null check (method::text <> 'fiado'),
  reference text check (reference is null or char_length(reference) between 1 and 60),
  note text check (note is null or char_length(note) between 1 and 200),
  user_id uuid references profiles (id),
  user_name text,
  -- Solo en efectivo: la salida de caja que dejó en el turno.
  cash_move_id uuid references cash_moves (id)
);
create index on supplier_payments (doc_id, created_at);
alter table supplier_payments enable row level security;
create policy "compras lee pagos a proveedores" on supplier_payments for select to authenticated using (pos_can_see_purchases());
revoke all on supplier_payments from anon, authenticated;
grant select on supplier_payments to authenticated;

-- La salida de caja de un pago en efectivo no es un gasto del día: la compra ya se contó al aplicar el comprobante.
alter table cash_moves add column supplier_payment_id uuid references supplier_payments (id) deferrable initially deferred;

-- Lo pagado de un comprobante.
create or replace function pos_purchase_paid(p_doc uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(amount_cents), 0)::integer from supplier_payments where doc_id = p_doc
$$;

-- ¿Es una deuda con el proveedor? Aplicado, a crédito y con montos (isPayable).
create or replace function pos_is_payable(d purchase_docs) returns boolean
language sql immutable as $$
  select d.status = 'aplicado' and d.condition = 'credito' and d.type <> 'guia' and d.total_cents > 0
$$;

create or replace function pos_pay_method_label(p text) returns text
language sql immutable as $$
  select case p when 'efectivo' then 'Efectivo' when 'tarjeta' then 'Tarjeta' when 'yape' then 'Yape' when 'plin' then 'Plin'
                when 'transferencia' then 'Transferencia' else p end
$$;

-- Pago parcial o total de un comprobante aplicado a crédito, sin pasar el saldo (supplierPaymentProblem). En
-- efectivo exige un turno abierto con suficiente y deja la salida en ese turno. Pago, salida y bitácora juntos.
create or replace function register_supplier_payment(p_doc_id uuid, p_amount_cents integer, p_method text,
                                                     p_reference text default null, p_note text default null)
returns supplier_payments
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
  v_balance integer;
  v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_shift cash_shifts;
  e record;
  v_id uuid := gen_random_uuid();
  v_move uuid;
  v_reason text;
  p supplier_payments;
  v_left integer;
begin
  if not (has_permission('registrar_compras') or has_permission('registrar_finanzas')) then
    raise exception 'No tienes permiso para pagar a proveedores';
  end if;
  select * into d from purchase_docs where id = p_doc_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if not pos_is_payable(d) then
    if d.status = 'borrador' then raise exception 'Primero aplica el comprobante: un borrador todavía no es deuda'; end if;
    if d.status = 'anulado' then raise exception 'El comprobante está anulado: no hay nada que pagar'; end if;
    if d.condition <> 'credito' then raise exception 'El comprobante es al contado: se pagó al recibirlo'; end if;
    raise exception 'Este comprobante no tiene montos que pagar';
  end if;
  if p_method is null or p_method not in ('efectivo', 'tarjeta', 'yape', 'plin', 'transferencia') then
    raise exception 'Elige el medio de pago';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'Monto inválido'; end if;
  v_balance := greatest(0, d.total_cents - pos_purchase_paid(d.id));
  if v_balance <= 0 then raise exception 'Este comprobante ya está pagado'; end if;
  if p_amount_cents > v_balance then raise exception 'El saldo es %: no se puede pagar más', pos_pen(v_balance); end if;
  if char_length(v_reference) > 60 then raise exception 'La referencia es muy larga (máx. 60 caracteres)'; end if;
  if char_length(v_note) > 200 then raise exception 'La nota es muy larga (máx. 200 caracteres)'; end if;
  if p_method = 'efectivo' then
    select * into v_shift from cash_shifts where closed_at is null for update;
    if not found then raise exception 'En efectivo el dinero sale de la caja: abre un turno o elige otro medio'; end if;
    e := pos_shift_expected(v_shift, clock_timestamp());
    if p_amount_cents > e.expected_cents then
      raise exception 'En la caja debería haber %: no alcanza para ese pago', pos_pen(greatest(0, e.expected_cents));
    end if;
    -- Motivo de la salida (máx. 120, como cualquier salida): «Pago a proveedor: Factura F001-7 · Distribuidora SAC».
    v_reason := 'Pago a proveedor: ' || pos_purchase_doc_reference(d.type, d.number) || coalesce(' · ' || nullif(d.supplier_name, ''), '');
    if char_length(v_reason) > 120 then v_reason := left(v_reason, 119) || '…'; end if;
    insert into cash_moves (shift_id, direction, amount_cents, reason, user_id, user_name, supplier_payment_id)
    values (v_shift.id, 'out', p_amount_cents, v_reason, auth.uid(), pos_my_name(), v_id)
    returning id into v_move;
  end if;
  insert into supplier_payments (id, doc_id, amount_cents, method, reference, note, user_id, user_name, cash_move_id)
  values (v_id, d.id, p_amount_cents, p_method::payment_method, v_reference, v_note, auth.uid(), pos_my_name(), v_move)
  returning * into p;
  v_left := v_balance - p_amount_cents;
  -- «Pagó S/ 50.00 (Yape 123) de Factura F001-7 de Distribuidora SAC; queda S/ 68.00» (supplierPaymentText).
  perform pos_log('producto', format('Pagó %s (%s%s) de %s%s; %s', pos_pen(p_amount_cents), pos_pay_method_label(p_method),
    coalesce(' ' || v_reference, ''), pos_purchase_doc_reference(d.type, d.number), coalesce(' de ' || nullif(d.supplier_name, ''), ''),
    case when v_left > 0 then 'queda ' || pos_pen(v_left) else 'quedó pagado' end));
  return p;
end;
$$;

-- «vence hoy», «vence en 3 días», «venció hace 2 días» (whenText).
create or replace function pos_when_text(p_days integer) returns text
language sql immutable as $$
  select case when p_days = 0 then 'vence hoy' when p_days = 1 then 'vence mañana' when p_days > 1 then format('vence en %s días', p_days)
              when p_days = -1 then 'venció ayer' else format('venció hace %s días', -p_days) end
$$;

-- Cada comprobante por pagar con lo pagado, el saldo y su estado (payableDocs, por vencer = dentro de 7 días).
-- alert: el texto del aviso para los vencidos y por vencer (payableAlertText). Ordenar por (status = 'pagado'),
-- due_on, issued_on como la app.
create view payables with (security_invoker = true) as
with b as (
  select d.*, pos_purchase_paid(d.id) as paid, d.due_on - pos_lima_today() as days
  from purchase_docs d
  where d.status = 'aplicado' and d.condition = 'credito' and d.type <> 'guia' and d.total_cents > 0
), s as (
  select b.*, greatest(0, b.total_cents - b.paid) as balance,
         case when greatest(0, b.total_cents - b.paid) <= 0 then 'pagado'
              when b.due_on is null then 'sin_vencimiento'
              when b.days < 0 then 'vencido'
              when b.days < 7 then 'por_vencer'
              else 'al_dia' end as st
  from b
)
select s.id as doc_id, s.type, s.number, s.supplier_ruc, s.supplier_name,
       pos_supplier_key(s.supplier_ruc, s.supplier_name) as supplier_key,
       s.issued_on, s.due_on, s.total_cents, s.paid as paid_cents, s.balance as balance_cents, s.days as days_left, s.st as status,
       case when s.st in ('vencido', 'por_vencer') then
         format('%s%s: debes %s%s', pos_purchase_doc_reference(s.type, s.number), coalesce(' de ' || nullif(s.supplier_name, ''), ''),
                pos_pen(s.balance), case when s.due_on is null then '' else format(', %s (%s)', pos_when_text(s.days), pos_day_label(s.due_on)) end)
       end as alert
from s
where pos_can_see_purchases();

-- Saldo por proveedor, solo los que deben algo (supplierBalances). Ordenar por overdue_cents desc, balance_cents desc.
create view payables_by_supplier with (security_invoker = true) as
select p.supplier_key,
       coalesce(nullif((array_agg(p.supplier_name order by p.due_on nulls last, p.issued_on))[1], ''), '(sin nombre)') as name,
       (array_agg(p.supplier_ruc order by p.due_on nulls last, p.issued_on))[1] as ruc,
       count(*)::integer as doc_count,
       sum(p.total_cents)::integer as total_cents,
       sum(p.paid_cents)::integer as paid_cents,
       sum(p.balance_cents)::integer as balance_cents,
       coalesce(sum(p.balance_cents) filter (where p.status = 'vencido'), 0)::integer as overdue_cents,
       coalesce(sum(p.balance_cents) filter (where p.status = 'por_vencer'), 0)::integer as due_soon_cents,
       min(p.due_on) as next_due_on
from payables p
where p.balance_cents > 0
group by p.supplier_key;

grant select on payables, payables_by_supplier to authenticated;
revoke all on payables, payables_by_supplier from anon;

-- ───────────────────────── Lista de comprobantes (bloque 128) ─────────────────────────

-- Buscar por proveedor (razón social o RUC) o serie-número (varias palabras, todas; «f001-00000123» se compara
-- normalizado), por fecha de emisión (un borrador sin fecha solo sale sin filtro de fechas), estado y tipo.
-- Del más nuevo al más viejo (filterPurchaseDocs).
create or replace function search_purchase_docs(p_text text default '', p_from date default null, p_to date default null,
                                                p_status text default 'todos', p_type text default 'todos')
returns setof purchase_docs
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  q text := btrim(coalesce(p_text, ''));
  v_number text := pos_normalize_doc_number(q);
  v_words text[] := array_remove(regexp_split_to_array(pos_fold(q), '\s+'), '');
begin
  if not pos_can_see_purchases() then raise exception 'No tienes permiso para ver los comprobantes'; end if;
  if p_from is not null and p_to is not null and p_from > p_to then raise exception 'La fecha «desde» es posterior a «hasta».'; end if;
  if coalesce(p_status, 'todos') not in ('todos', 'borrador', 'aplicado', 'anulado') then raise exception 'Estado desconocido'; end if;
  if coalesce(p_type, 'todos') not in ('todos', 'factura', 'boleta', 'nota_venta', 'guia') then raise exception 'Tipo de comprobante desconocido'; end if;
  if char_length(q) > 60 then raise exception 'La búsqueda es muy larga'; end if;
  return query
  select d.* from purchase_docs d
  where (coalesce(p_status, 'todos') = 'todos' or d.status = p_status)
    and (coalesce(p_type, 'todos') = 'todos' or d.type = p_type)
    and (p_from is null or d.issued_on >= p_from)
    and (p_to is null or d.issued_on <= p_to)
    and (q = '' or (v_number is not null and upper(d.number) = v_number)
         or not exists (select 1 from unnest(v_words) w(word)
                        where strpos(pos_fold(concat_ws(' ', d.number, d.supplier_name, d.supplier_ruc, pos_purchase_type_label(d.type))), w.word) = 0))
  order by coalesce(d.issued_on, (d.updated_at at time zone 'UTC')::date) desc, d.created_at desc;
end;
$$;

-- Totales de la lista (purchaseListTotals): lo comprado = aplicados con montos (una guía cuenta pero no suma); los
-- borradores aparte («por aplicar») y los anulados; credit_cents = aplicados a crédito.
create or replace function purchase_list_totals(p_text text default '', p_from date default null, p_to date default null,
                                                p_status text default 'todos', p_type text default 'todos')
returns table (doc_count integer,
               applied_count integer, applied_base_cents integer, applied_igv_cents integer, applied_total_cents integer,
               draft_count integer, draft_base_cents integer, draft_igv_cents integer, draft_total_cents integer,
               voided_count integer, voided_base_cents integer, voided_igv_cents integer, voided_total_cents integer,
               credit_cents integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::integer,
         count(*) filter (where status = 'aplicado')::integer,
         coalesce(sum(base_cents) filter (where status = 'aplicado' and type <> 'guia'), 0)::integer,
         coalesce(sum(igv_cents) filter (where status = 'aplicado' and type <> 'guia'), 0)::integer,
         coalesce(sum(total_cents) filter (where status = 'aplicado' and type <> 'guia'), 0)::integer,
         count(*) filter (where status = 'borrador')::integer,
         coalesce(sum(base_cents) filter (where status = 'borrador' and type <> 'guia'), 0)::integer,
         coalesce(sum(igv_cents) filter (where status = 'borrador' and type <> 'guia'), 0)::integer,
         coalesce(sum(total_cents) filter (where status = 'borrador' and type <> 'guia'), 0)::integer,
         count(*) filter (where status = 'anulado')::integer,
         coalesce(sum(base_cents) filter (where status = 'anulado' and type <> 'guia'), 0)::integer,
         coalesce(sum(igv_cents) filter (where status = 'anulado' and type <> 'guia'), 0)::integer,
         coalesce(sum(total_cents) filter (where status = 'anulado' and type <> 'guia'), 0)::integer,
         coalesce(sum(total_cents) filter (where status = 'aplicado' and type <> 'guia' and condition = 'credito'), 0)::integer
  from search_purchase_docs(p_text, p_from, p_to, p_status, p_type)
$$;

-- Las columnas del CSV para el contador (PURCHASE_CSV_HEADER): montos en soles, vacíos en una guía; días de Lima.
-- Filtrar por fecha_emision; tipo_sunat según la tabla 10 (la nota de venta no es comprobante de SUNAT).
create view purchase_docs_export with (security_invoker = true) as
select d.id, d.issued_on as fecha_emision, pos_purchase_type_label(d.type) as tipo,
       case d.type when 'factura' then '01' when 'boleta' then '03' when 'guia' then '09' else '' end as tipo_sunat,
       case when m is not null then m[1] else '' end as serie,
       case when m is not null then m[2] else d.number end as numero,
       d.supplier_ruc as ruc_proveedor, d.supplier_name as proveedor,
       case when d.condition = 'credito' then 'crédito' else 'contado' end as condicion,
       case when d.condition = 'credito' then d.due_on end as vencimiento,
       case when d.type <> 'guia' then round(d.base_cents / 100.0, 2) end as base,
       case when d.type <> 'guia' then round(d.igv_cents / 100.0, 2) end as igv,
       case when d.type <> 'guia' then round(d.total_cents / 100.0, 2) end as total,
       d.status as estado,
       (d.applied_at at time zone 'America/Lima')::date as aplicado_el,
       (d.voided_at at time zone 'America/Lima')::date as anulado_el,
       d.void_reason as motivo_anulacion, d.note as nota
from purchase_docs d
cross join lateral (select case when d.type <> 'nota_venta' then regexp_match(d.number, '^([A-Z0-9]{4})-(\d+)$') end as m) x
where pos_can_see_purchases();

grant select on purchase_docs_export to authenticated;
revoke all on purchase_docs_export from anon;

-- ───────────────────────── Permisos de ejecución ─────────────────────────

revoke execute on function pos_purchase_type_label(text), pos_normalize_doc_number(text), pos_supplier_key(text, text),
  pos_fold(text), pos_day_label(date), pos_purchase_doc_reference(text, text), pos_purchase_doc_text(text, text, text, integer),
  pos_can_see_purchases(), pos_my_name(), pos_line_amount(purchase_doc_lines), pos_json_cents(jsonb), pos_json_day(text, text),
  save_purchase_draft(jsonb), delete_purchase_draft(uuid), pos_purchase_photo_name_ok(text), pos_purchase_photo_locked(text),
  set_purchase_doc_photo(uuid, text), purchase_doc_checks(uuid), purchase_cost_offers(uuid), pos_cost_change_text(text, integer, integer),
  apply_purchase_doc(uuid, uuid[]), void_purchase_doc(uuid, text), pos_purchase_paid(uuid), pos_is_payable(purchase_docs),
  pos_pay_method_label(text), register_supplier_payment(uuid, integer, text, text, text), pos_when_text(integer),
  search_purchase_docs(text, date, date, text, text), purchase_list_totals(text, date, date, text, text) from public, anon;
-- Las vistas (security_invoker) y las políticas de storage corren con el rol de quien llama: sus ayudantes quedan
-- abiertos al personal. Los demás ayudantes son internos.
grant execute on function pos_purchase_type_label(text), pos_normalize_doc_number(text), pos_supplier_key(text, text),
  pos_day_label(date), pos_purchase_doc_reference(text, text), pos_can_see_purchases(), pos_purchase_photo_name_ok(text),
  pos_purchase_photo_locked(text), pos_purchase_paid(uuid), pos_when_text(integer),
  save_purchase_draft(jsonb), delete_purchase_draft(uuid), set_purchase_doc_photo(uuid, text), purchase_doc_checks(uuid),
  purchase_cost_offers(uuid), apply_purchase_doc(uuid, uuid[]), void_purchase_doc(uuid, text),
  register_supplier_payment(uuid, integer, text, text, text), search_purchase_docs(text, date, date, text, text),
  purchase_list_totals(text, date, date, text, text) to authenticated;
