-- Bloque 254 (pedido de V45C0, 2026-12-26): el módulo Almacén (el ERP del dueño y el admin) se suma a la cabecera:
-- Caja · Vitrina · Almacén · Cuentas · Finanzas · Equipo. Los textos de Apariencia permiten renombrarlo, así que
-- pos_texts_problem (de 0020) conoce el sexto módulo, igual que textsProblem en domain/texts.ts. Solo redefine la
-- función: no toca datos. La pantalla Almacén › Pedidos usa las tablas de comprobantes que ya existen (0016).

create or replace function pos_texts_problem(j jsonb) returns text
language plpgsql immutable as $$
declare
  f record;
  k text;
  v_names jsonb;
  v_ids text[] := array['caja', 'vitrina', 'almacen', 'cuentas', 'finanzas', 'equipo'];
  v_defaults text[] := array['Caja', 'Vitrina', 'Almacén', 'Cuentas', 'Finanzas', 'Equipo'];
  v_eff text[] := '{}';
  v_name text;
  i integer;
  m integer;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return 'Textos: debe ser un objeto'; end if;
  for k in select jsonb_object_keys(j) loop
    if k <> all (array['headerName', 'cashGreeting', 'ticketHeader', 'ticketSocial', 'ticketNote', 'moduleNames']) then
      return 'Textos: campo desconocido ' || k;
    end if;
  end loop;
  for f in select * from (values
      ('headerName', 'Nombre en la cabecera', 40, 1),
      ('cashGreeting', 'Saludo de la Caja', 80, 2),
      ('ticketHeader', 'Encabezado del ticket', 80, 3),
      ('ticketSocial', 'Redes o WhatsApp en el ticket', 60, 4),
      ('ticketNote', 'Pie del ticket', 120, 5)
    ) as x(key, label, max, ord) order by ord loop
    if j ? f.key then
      if jsonb_typeof(j -> f.key) <> 'string' then return f.label || ': debe ser texto'; end if;
      if char_length(trim(j ->> f.key)) > f.max then return f.label || ': hasta ' || f.max || ' caracteres'; end if;
    end if;
  end loop;
  v_names := coalesce(j -> 'moduleNames', '{}');
  if jsonb_typeof(v_names) <> 'object' then return 'Textos: los nombres de los módulos deben ser un objeto'; end if;
  for k in select jsonb_object_keys(v_names) loop
    if k <> all (v_ids) then return 'Módulo desconocido: ' || k; end if;
    if jsonb_typeof(v_names -> k) <> 'string' then return 'Nombre del módulo ' || k || ': debe ser texto'; end if;
  end loop;
  for i in 1 .. array_length(v_ids, 1) loop
    v_name := coalesce(nullif(trim(v_names ->> v_ids[i]), ''), v_defaults[i]);
    if char_length(v_name) > 16 then return 'Nombre del módulo ' || v_defaults[i] || ': hasta 16 caracteres'; end if;
    m := array_position(v_eff, lower(v_name));
    if m is not null then return 'Los módulos ' || v_defaults[m] || ' y ' || v_defaults[i] || ' no pueden llamarse igual'; end if;
    v_eff := v_eff || lower(v_name);
  end loop;
  return null;
end;
$$;

revoke execute on function pos_texts_problem(jsonb) from public, anon;
