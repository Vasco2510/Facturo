-- Productos de ejemplo (los mismos de src/data/seed.ts). Generado por src/data/seedSql.test.ts; no editar a mano.
-- Se carga con `supabase db reset` en un proyecto local. No usar en la tienda real.
begin;
select set_config('pos.via_movement', 'on', true);
with data (barcode, name, price_cents, unit, min_stock, plu, stock) as (values
  ('2000000000015', 'Arroz extra 1 kg', 480, 'und', 10, null, 40),
  ('2000000000022', 'Azúcar rubia 1 kg', 420, 'und', 0, null, 35),
  ('2000000000039', 'Aceite vegetal 1 L', 990, 'und', 0, null, 20),
  ('2000000000046', 'Leche evaporada 400 g', 390, 'und', 0, null, 60),
  ('2000000000053', 'Fideos spaghetti 500 g', 350, 'und', 0, null, 50),
  ('2000000000060', 'Atún en conserva 170 g', 650, 'und', 0, null, 30),
  ('2000000000077', 'Agua mineral 625 ml', 150, 'und', 0, null, 100),
  ('2000000000084', 'Galletas de soda x6', 280, 'und', 0, null, 45),
  ('2000000000091', 'Detergente 900 g', 1290, 'und', 5, null, 15),
  ('2000000000107', 'Papel higiénico x4', 790, 'und', 0, null, 25),
  ('2000000000114', 'Plátano de seda (kg)', 450, 'kg', 0, '00011', 30)
), ins as (
  insert into products (barcode, name, price_cents, unit, min_stock, plu, stock)
  select barcode, name, price_cents, unit, min_stock, plu, stock from data
  returning id, stock
)
insert into stock_movements (product_id, type, quantity, stock_after, note, user_id)
select id, 'purchase', stock, stock, 'Carga inicial de ejemplo', null from ins where stock <> 0;
commit;
