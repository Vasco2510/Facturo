import { describe, expect, it } from 'vitest';
import { overstockList, storeOffers } from './overstock';
import type { Projections } from './projection';
import type { Promotion } from './promotions';
import type { Product } from './types';

const prod = (id: string, stock: number, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name: id, priceCents: 300, costCents: 100, stock, unit: 'und', active: true, minStock: 0, ...extra });
const proj = (perDay: Record<string, number>) => ({ byProduct: new Map(Object.entries(perDay).map(([id, v]) => [id, { perDay: v }])) }) as unknown as Projections;
const promo = (productId: string, extra: Partial<Promotion> = {}): Promotion => ({ id: 'pr-' + productId, productId, kind: 'nxm', n: 3, m: 2, active: true, createdBy: 'A', createdAt: '2026-12-01T00:00:00Z', ...extra });

describe('sobrestock y ofertas', () => {
  const products = [prod('lento', 100), prod('rapido', 10), prod('quieto', 20), prod('caro', 70, { costCents: 1000 }), prod('vacio', 0), prod('off', 500, { active: false })];
  const p = proj({ lento: 1, rapido: 5, caro: 1 });

  it('lista lo que dura más de N días o no se vende, con su valor a costo', () => {
    const rows = overstockList(products, p, [promo('lento')], '2026-12-28', 60);
    expect(rows.map((r) => [r.name, r.coverDays, r.valueCents, r.onOffer])).toEqual([
      ['caro', 70, 70000, false],
      ['lento', 100, 10000, true],
      ['quieto', null, 2000, false],
    ]);
    expect(overstockList(products, p, [], '2026-12-28', 90).map((r) => r.name)).toEqual(['lento', 'quieto']);
  });

  it('ofertas vigentes hoy', () => {
    const promos = [promo('lento', { to: '2026-12-31' }), promo('rapido', { kind: 'nforx', n: 2, m: undefined, priceCents: 500 }), promo('caro', { from: '2027-01-05' }), promo('quieto', { active: false })];
    // formatPEN usa espacio duro después de «S/».
    expect(storeOffers(promos, products, '2026-12-28').map((o) => ({ ...o, label: o.label.replace(/\u00a0/g, ' ') }))).toEqual([
      { id: 'pr-lento', productId: 'lento', name: 'lento', label: 'Lleva 3, paga 2', to: '2026-12-31' },
      { id: 'pr-rapido', productId: 'rapido', name: 'rapido', label: '2 por S/ 5.00' },
    ]);
  });
});
