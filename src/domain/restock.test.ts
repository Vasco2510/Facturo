import { describe, expect, it } from 'vitest';
import { lowStockAfterSale, needsRestock, restockList } from './restock';
import type { Product } from './types';

const p = (id: string, stock: number, minStock: number, active = true): Product => ({ id, barcode: id, name: `P${id}`, priceCents: 1, stock, minStock, unit: 'und', active });

describe('stock mínimo', () => {
  it('avisa en el mínimo o debajo, nunca con mínimo 0 ni inactivos', () => {
    expect(needsRestock(p('a', 5, 5))).toBe(true);
    expect(needsRestock(p('a', 6, 5))).toBe(false);
    expect(needsRestock(p('a', -2, 0))).toBe(false);
    expect(needsRestock(p('a', 0, 5, false))).toBe(false);
  });
  it('ordena por urgencia y sugiere llegar al doble del mínimo', () => {
    const list = restockList([p('a', 4, 5), p('b', -1, 3), p('c', 9, 3)]);
    expect(list.map((x) => x.product.id)).toEqual(['b', 'a']);
    expect(list[0]).toMatchObject({ missing: 4, suggested: 7 });
  });
});

describe('aviso de stock bajo en caja', () => {
  const products: Product[] = [
    p('pan', 10, 4),
    p('leche', 3, 0),
    { ...p('queso', 1.2, 1), unit: 'kg' },
    p('cafe', 6, 5),
    p('vela', 2, 5, false),
    { ...p('combo', 0, 0), combo: [{ productId: 'pan', quantity: 2 }, { productId: 'cafe', quantity: 1 }] },
  ];
  it('avisa lo que quedará en el mínimo o debajo, por kg con 3 decimales', () => {
    const r = lowStockAfterSale([{ productId: 'pan', quantity: 5 }, { productId: 'queso', quantity: 0.25 }, { productId: 'leche', quantity: 5 }], products);
    expect(r.get('pan')).toBeUndefined();
    expect(r.get('queso')).toEqual([{ productId: 'queso', name: 'Pqueso', remaining: 0.95, minStock: 1 }]);
    expect(r.has('leche')).toBe(false); // mínimo 0 no avisa
  });
  it('suma lo que piden un combo y una línea suelta del mismo producto', () => {
    const r = lowStockAfterSale([{ productId: 'combo', quantity: 2 }, { productId: 'pan', quantity: 2 }], products);
    expect(r.get('combo')).toEqual([
      { productId: 'pan', name: 'Ppan', remaining: 4, minStock: 4 },
      { productId: 'cafe', name: 'Pcafe', remaining: 4, minStock: 5 },
    ]);
    expect(r.get('pan')).toEqual([{ productId: 'pan', name: 'Ppan', remaining: 4, minStock: 4 }]);
  });
  it('no avisa inactivos ni productos fuera del catálogo', () => {
    expect(lowStockAfterSale([{ productId: 'vela', quantity: 1 }, { productId: 'x', quantity: 1 }], products).size).toBe(0);
  });
});
