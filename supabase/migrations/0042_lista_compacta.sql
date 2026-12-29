-- Bloque 265 (pedido de V45C0 el 2026-12-27): lista de la venta compacta. El Estilo de Apariencia gana la opción
-- «Lista de la venta» (`cartList`: auto = compacta desde 4 productos, normal, compacta), como `CART_LIST_OPTIONS`
-- de src/domain/cartCompact.ts. Solo se reemplaza la validación; los datos guardados no cambian (sin `cartList`
-- la app usa «auto»).
create or replace function pos_style_problem(j jsonb) returns text
language sql immutable as $$
  select pos_options_problem(j, 'Estilo', '{
    "corners": ["rectas", "suaves", "redondas"],
    "density": ["compacta", "normal", "amplia"],
    "cashButtons": ["normal", "grande", "enorme"],
    "cartList": ["auto", "normal", "compacta"]
  }'::jsonb)
$$;

revoke execute on function pos_style_problem(jsonb) from public, anon;
