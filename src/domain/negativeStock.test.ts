import { describe, expect, it } from 'vitest';
import { negativeStock } from './negativeStock';
import type { Product, StockMovement } from './types';

const prod = (id: string, stock: number, extra: Partial<Product> = {}): Product => ({
  id, barcode: 'B' + id, name: 'P' + id, priceCents: 100, stock, unit: 'und', active: true, minStock: 0, ...extra,
});
let n = 0;
const mov = (productId: string, at: string, quantity: number, stockAfter: number): StockMovement => ({
  id: 'm' + ++n, productId, type: quantity < 0 ? 'sale' : 'purchase', quantity, stockAfter, user: 'Caja', createdAt: at,
});

describe('stock negativo', () => {
  const products = [
    prod('a', -3),
    prod('b', -0.25, { unit: 'kg' }),
    prod('c', 4),
    prod('d', -1, { active: false }),
    prod('e', -2, { combo: [{ productId: 'a', quantity: 1 }] }),
    prod('f', -1),
  ];
  const movements = [
    mov('a', '2026-12-10T10:00:00Z', 2, 2),
    mov('a', '2026-12-11T10:00:00Z', -3, -1), // aquí queda bajo cero
    mov('a', '2026-12-12T10:00:00Z', 1, 0), // vuelve a cero…
    mov('a', '2026-12-13T10:00:00Z', -2, -2), // …y otra vez bajo cero: cuenta desde aquí
    mov('a', '2026-12-14T10:00:00Z', -1, -3),
    mov('b', '2026-12-09T10:00:00Z', -0.25, -0.25),
  ];
  const rows = negativeStock(products, movements);
  it('lista solo activos que no son combos, del más antiguo al más nuevo', () => {
    expect(rows.map((r) => [r.product.id, r.missing, r.since, r.movementsSince])).toEqual([
      ['b', 0.25, '2026-12-09T10:00:00Z', 1],
      ['a', 3, '2026-12-13T10:00:00Z', 2],
      ['f', 1, null, 0],
    ]);
  });
  it('sin negativos no devuelve nada', () => {
    expect(negativeStock([prod('c', 0)], movements)).toEqual([]);
  });
});
