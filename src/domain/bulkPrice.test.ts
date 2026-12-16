import { describe, expect, it } from 'vitest';
import { bulkPricePlan, bulkPriceProblem, round10 } from './bulkPrice';
import type { Product } from './types';

const p = (id: string, priceCents: number, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: id, name: id, priceCents, unit: 'und', stock: 0, active: true, minStock: 0, ...extra }) as Product;

describe('cambio de precios en lote', () => {
  it('redondea a 10 céntimos', () => {
    expect(round10(484)).toBe(480);
    expect(round10(485)).toBe(490);
    expect(round10(1199.9)).toBe(1200);
  });

  it('calcula por porcentaje y por monto, solo en el alcance', () => {
    const products = [p('a', 450, { category: 'Bebidas' }), p('b', 1000, { category: 'bebidas' }), p('c', 300, { category: 'Abarrotes' }), p('d', 500, { category: 'Bebidas', active: false })];
    const up = bulkPricePlan(products, { scope: { kind: 'category', category: 'Bebidas' }, mode: 'percent', value: 10 });
    expect(up.apply.map((r) => [r.productId, r.newCents])).toEqual([['a', 500], ['b', 1100]]); // 495 → 500
    const down = bulkPricePlan(products, { scope: { kind: 'all' }, mode: 'amount', value: -50 });
    expect(down.apply.map((r) => r.newCents)).toEqual([400, 950, 250]);
    const tiny = bulkPricePlan(products, { scope: { kind: 'all' }, mode: 'percent', value: 0.5 });
    expect(tiny.unchanged).toBe(2); // 450→452 y 300→301.5 se redondean al mismo precio
  });

  it('avisa del precio por mayor y del precio en cero, y valida la entrada', () => {
    const products = [p('a', 1000, { wholesale: [{ minQty: 6, priceCents: 900 }] }), p('b', 40)];
    const plan = bulkPricePlan(products, { scope: { kind: 'all' }, mode: 'percent', value: -15 });
    expect(plan.blocked.map((r) => r.productId)).toEqual(['a']);
    expect(plan.blocked[0].problem).toMatch(/por mayor desde 6/);
    expect(bulkPricePlan(products, { scope: { kind: 'all' }, mode: 'amount', value: -40 }).blocked.map((r) => r.productId)).toContain('b');
    expect(bulkPriceProblem({ scope: { kind: 'all' }, mode: 'percent', value: 0 })).toBeTruthy();
    expect(bulkPriceProblem({ scope: { kind: 'all' }, mode: 'percent', value: 95 })).toBeTruthy();
    expect(bulkPriceProblem({ scope: { kind: 'category', category: ' ' }, mode: 'percent', value: 5 })).toBeTruthy();
    expect(bulkPriceProblem({ scope: { kind: 'all' }, mode: 'amount', value: 10.5 })).toBeTruthy();
    expect(bulkPriceProblem({ scope: { kind: 'all' }, mode: 'percent', value: 12.5 })).toBeNull();
  });
});
