-- Bloque 262 (Fase 3, pedido de V45C0 el 2026-12-27): almacén de facturas. Cada factura escaneada se guarda al momento
-- como borrador con su foto y con lo que leyó la IA; el dueño la procesa después producto a producto. La lectura y lo
-- ya procesado viven en purchase_docs.intake (jsonb, igual que PurchaseIntake en domain/invoiceInbox.ts, que la revisa
-- con detalle al leerla). save_purchase_draft (0021) no la toca: la guarda set_purchase_intake, solo en un borrador.
-- Solo agrega una columna nullable y una función: no cambia datos existentes.

alter table purchase_docs add column if not exists intake jsonb;

create or replace function set_purchase_intake(p_id uuid, p_intake jsonb) returns purchase_docs
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d purchase_docs;
begin
  if not has_permission('registrar_compras') then raise exception 'No tienes permiso para registrar compras'; end if;
  select * into d from purchase_docs where id = p_id for update;
  if not found then raise exception 'Comprobante no encontrado'; end if;
  if d.status <> 'borrador' then raise exception 'El comprobante ya está %: no se puede editar', d.status; end if;
  if p_intake is null or jsonb_typeof(p_intake) <> 'object' or jsonb_typeof(p_intake->'read') is distinct from 'object'
     or jsonb_typeof(p_intake->'read'->'lines') is distinct from 'array'
     or jsonb_typeof(coalesce(p_intake->'done', '[]'::jsonb)) <> 'array' then
    raise exception 'Lectura de factura inválida';
  end if;
  if jsonb_array_length(p_intake->'read'->'lines') > 120 then raise exception 'La lectura puede tener hasta 120 líneas'; end if;
  if jsonb_array_length(coalesce(p_intake->'done', '[]'::jsonb)) > jsonb_array_length(p_intake->'read'->'lines') then
    raise exception 'Lectura de factura inválida';
  end if;
  if octet_length(p_intake::text) > 200000 then raise exception 'La lectura de la factura es demasiado grande'; end if;
  update purchase_docs set intake = p_intake, updated_at = now() where id = p_id returning * into d;
  return d;
end $$;

revoke execute on function set_purchase_intake(uuid, jsonb) from public, anon;
grant execute on function set_purchase_intake(uuid, jsonb) to authenticated;
