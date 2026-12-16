import type { Product } from '../domain/types';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * supabase/seed.sql a partir de los mismos productos de ejemplo de la app (seed.ts).
 * El stock inicial entra como movimiento "purchase" para respetar la regla de stock por movimientos.
 */
export function seedSql(products: Product[]): string {
  const rows = products.map((p) => `  (${[q(p.barcode), q(p.name), p.priceCents, q(p.unit), p.minStock, p.plu ? q(p.plu) : 'null'].join(', ')}, ${p.stock})`);
  return `-- Productos de ejemplo (los mismos de src/data/seed.ts). Generado por src/data/seedSql.test.ts; no editar a mano.
-- Se carga con \`supabase db reset\` en un proyecto local. No usar en la tienda real.
begin;
select set_config('pos.via_movement', 'on', true);
with data (barcode, name, price_cents, unit, min_stock, plu, stock) as (values
${rows.join(',\n')}
), ins as (
  insert into products (barcode, name, price_cents, unit, min_stock, plu, stock)
  select barcode, name, price_cents, unit, min_stock, plu, stock from data
  returning id, stock
)
insert into stock_movements (product_id, type, quantity, stock_after, note, user_id)
select id, 'purchase', stock, stock, 'Carga inicial de ejemplo', null from ins where stock <> 0;
commit;
`;
}
