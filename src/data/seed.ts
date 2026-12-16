import { internalEAN13 } from '../domain/barcode';
import type { Product } from '../domain/types';

/** Productos de ejemplo con códigos EAN-13 de uso interno (prefijo 200), para probar la caja. */
const items: [string, number, number, number?][] = [
  ['Arroz extra 1 kg', 480, 40, 10],
  ['Azúcar rubia 1 kg', 420, 35],
  ['Aceite vegetal 1 L', 990, 20],
  ['Leche evaporada 400 g', 390, 60],
  ['Fideos spaghetti 500 g', 350, 50],
  ['Atún en conserva 170 g', 650, 30],
  ['Agua mineral 625 ml', 150, 100],
  ['Galletas de soda x6', 280, 45],
  ['Detergente 900 g', 1290, 15, 5],
  ['Papel higiénico x4', 790, 25],
];

export const SEED_PRODUCTS: Product[] = items.map(([name, priceCents, stock, minStock = 0], i) => ({
  id: `p${i + 1}`,
  barcode: internalEAN13(i + 1),
  name,
  priceCents,
  stock,
  unit: 'und',
  active: true,
  minStock,
}));

// Un producto a granel de ejemplo: se vende por kg y su PLU sirve para etiquetas de balanza.
SEED_PRODUCTS.push({ id: 'p11', barcode: internalEAN13(11), name: 'Plátano de seda (kg)', priceCents: 450, stock: 30, unit: 'kg', plu: '00011', active: true, minStock: 0 });
