import { describe, expect, it } from 'vitest';
import { bestPromotion, isPromotionOn, promotionCents, promotionLabel, promotionProblem, withPromotions, type Promotion } from './promotions';
import { formatPEN } from './money';
import type { Product } from './types';

const prod: Product = { id: 'p', barcode: '1', name: 'Gaseosa', priceCents: 300, stock: 10, unit: 'und', active: true, minStock: 0 };
const promo = (x: Partial<Promotion>): Promotion => ({ id: 'x', productId: 'p', kind: 'nxm', n: 3, m: 2, active: true, createdBy: 'a', createdAt: '', ...x });

describe('promociones por cantidad', () => {
  it('3x2 se repite por grupo completo', () => {
    const p = promo({});
    expect(promotionCents(p, 2, 300)).toBe(0);
    expect(promotionCents(p, 3, 300)).toBe(300);
    expect(promotionCents(p, 7, 300)).toBe(600);
    expect(promotionCents(p, 3.5, 300)).toBe(0); // cantidad no entera
  });

  it('N por S/ X', () => {
    const p = promo({ kind: 'nforx', n: 2, m: undefined, priceCents: 500 });
    expect(promotionLabel(p)).toBe(`2 por ${formatPEN(500)}`);
    expect(promotionCents(p, 1, 300)).toBe(0);
    expect(promotionCents(p, 5, 300)).toBe(200); // 2 grupos × (600 − 500)
  });

  it('vigencia por día y elección de la mejor', () => {
    const a = promo({ id: 'a', from: '2026-12-10', to: '2026-12-20' });
    const b = promo({ id: 'b', kind: 'nforx', n: 2, m: undefined, priceCents: 400 });
    expect(isPromotionOn(a, '2026-12-09')).toBe(false);
    expect(isPromotionOn(a, '2026-12-20')).toBe(true);
    expect(isPromotionOn({ ...a, active: false }, '2026-12-15')).toBe(false);
    expect(bestPromotion([a, b], 'p', 6, 300, '2026-12-15')).toMatchObject({ cents: 600 }); // a: 600, b: 3 × 200 = 600; queda la primera
    expect(bestPromotion([a, b], 'p', 4, 300, '2026-12-15')!.promo.id).toBe('b'); // a: 300, b: 400
    expect(bestPromotion([a], 'p', 6, 300, '2026-12-25')).toBeNull();
    expect(bestPromotion([a], 'otro', 6, 300, '2026-12-15')).toBeNull();
  });

  it('no se suma a un descuento manual y no toca el granel', () => {
    const lines = [
      { productId: 'p', unitPriceCents: 300, quantity: 3 },
      { productId: 'p', unitPriceCents: 300, quantity: 3, discount: { kind: 'percent' as const, value: 10, reason: 'manual' } },
      { productId: 'p', unitPriceCents: 300, quantity: 3, unit: 'kg' },
    ];
    const out = withPromotions(lines, [promo({})], '2026-12-15');
    expect(out[0].discount).toMatchObject({ kind: 'amount', value: 300, reason: 'Promo: Lleva 3, paga 2', promotionId: 'x' });
    expect(out[1].discount!.reason).toBe('manual');
    expect(out[2].discount).toBeUndefined();
  });

  it('valida la regla', () => {
    const base = { productId: 'p', kind: 'nxm' as const, n: 3, m: 2, active: true };
    expect(promotionProblem(base, prod)).toBeNull();
    expect(promotionProblem(base, undefined)).toMatch(/producto/);
    expect(promotionProblem(base, { ...prod, unit: 'kg' })).toMatch(/por unidad/);
    expect(promotionProblem({ ...base, m: 3 }, prod)).toMatch(/menor/);
    expect(promotionProblem({ ...base, n: 1 }, prod)).toMatch(/2 a 100/);
    expect(promotionProblem({ ...base, kind: 'nforx', priceCents: 900 }, prod)).toMatch(/menor que comprar/);
    expect(promotionProblem({ ...base, from: '2026-12-20', to: '2026-12-10' }, prod)).toMatch(/posterior/);
  });
});
