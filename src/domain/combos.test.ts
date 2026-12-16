import { describe, expect, it } from 'vitest';
import { cleanCombo, comboUnitCost, expandQty } from './combos';
import type { Product } from './types';

const p = (id: string, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name: id, priceCents: 100, unit: 'und', stock: 10, active: true, minStock: 0, ...extra });

describe('reglas de combos (bloque 68)', () => {
  const products = [p('a', { costCents: 50 }), p('q', { unit: 'kg', costCents: 1000 }), p('c', { combo: [{ productId: 'a', quantity: 1 }] }), ...'defghi'.split('').map((x) => p(x))];
  it('junta partes repetidas y valida unidades, anidados y el máximo', () => {
    expect(cleanCombo([{ productId: 'a', quantity: 1 }, { productId: 'a', quantity: 2 }, { productId: 'q', quantity: 0.25 }], { unit: 'und' }, products)).toEqual({ combo: [{ productId: 'a', quantity: 3 }, { productId: 'q', quantity: 0.25 }] });
    expect(cleanCombo([{ productId: 'a', quantity: 1.5 }], { unit: 'und' }, products)).toHaveProperty('error');
    expect(cleanCombo([{ productId: 'c', quantity: 1 }], { unit: 'und' }, products)).toHaveProperty('error');
    expect(cleanCombo([{ productId: 'a', quantity: 1 }], { id: 'a', unit: 'und' }, products)).toHaveProperty('error');
    expect(cleanCombo([{ productId: 'a', quantity: 1 }], { unit: 'kg' }, products)).toHaveProperty('error');
    expect(cleanCombo('adefghi'.split('').map((x) => ({ productId: x, quantity: 1 })), { unit: 'und' }, products)).toHaveProperty('error');
    expect(cleanCombo([], { unit: 'kg' }, products)).toEqual({ combo: [] });
  });
  it('abre los combos en sus partes y suma su costo solo si todas tienen costo', () => {
    const m = expandQty([{ productId: 'x', quantity: 2, combo: [{ productId: 'a', quantity: 1 }, { productId: 'q', quantity: 0.25 }] }, { productId: 'a', quantity: 1 }]);
    expect([...m]).toEqual([['a', 3], ['q', 0.5]]);
    expect(comboUnitCost([{ productId: 'a', quantity: 2 }, { productId: 'q', quantity: 0.25 }], products)).toBe(350);
    expect(comboUnitCost([{ productId: 'a', quantity: 1 }, { productId: 'd', quantity: 1 }], products)).toBeUndefined();
  });
});
