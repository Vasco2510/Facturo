import { describe, expect, it } from 'vitest';
import { withComboStock } from './combos';
import { formatPEN } from './money';
import { priceCard } from './priceCheck';
import type { Promotion } from './promotions';
import type { Product } from './types';

const p = (id: string, extra: Partial<Product> = {}): Product => ({ id, barcode: `775${id}`, name: id, priceCents: 300, unit: 'und', stock: 10, active: true, minStock: 0, ...extra });
const promo = (id: string, extra: Partial<Promotion>): Promotion => ({ id, productId: 'a', kind: 'nxm', n: 3, m: 2, active: true, createdBy: 'Admin', createdAt: '2026-12-01T00:00:00Z', ...extra });
const DAY = '2026-12-16';

describe('ficha de consultar precio (bloque 118)', () => {
  it('muestra nombre, código, precio por unidad, foto y stock', () => {
    const c = priceCard(p('a', { name: 'Gaseosa 500 ml', category: 'Bebidas', stock: 12 }), { day: DAY, photo: 'data:image/jpeg;base64,AAAA' });
    expect(c).toMatchObject({ productId: 'a', name: 'Gaseosa 500 ml', barcode: '775a', category: 'Bebidas', photo: 'data:image/jpeg;base64,AAAA', priceCents: 300, stock: 12, stockLevel: 'ok' });
    expect(c.priceText).toBe(`${formatPEN(300)} c/u`);
    expect(c.stockText).toBe('Stock: 12 und');
    expect(c.wholesale).toEqual([]);
    expect(c.promotions).toEqual([]);
    expect(c.comboText).toBeUndefined();
    expect(priceCard(p('a'), { day: DAY }).photo).toBeNull();
  });

  it('granel: precio por kg, stock con decimales y sin promociones por cantidad', () => {
    const c = priceCard(p('q', { unit: 'kg', priceCents: 600, stock: 1.2500001, wholesale: [{ minQty: 5, priceCents: 550 }] }), { day: DAY, promotions: [promo('x', { productId: 'q' })] });
    expect(c.priceText).toBe(`${formatPEN(600)} el kg`);
    expect(c.stockText).toBe('Stock: 1.25 kg');
    expect(c.wholesale).toEqual([`desde 5 kg a ${formatPEN(550)} el kg`]);
    expect(c.promotions).toEqual([]);
  });

  it('precios por mayor en orden, sin escalones que no bajan el precio', () => {
    const c = priceCard(p('a', { wholesale: [{ minQty: 12, priceCents: 280 }, { minQty: 24, priceCents: 260 }, { minQty: 50, priceCents: 300 }] }), { day: DAY });
    expect(c.wholesale).toEqual([`desde 12 a ${formatPEN(280)} c/u`, `desde 24 a ${formatPEN(260)} c/u`]);
  });

  it('solo promociones vigentes de este producto, de la que más ahorra por unidad a la que menos', () => {
    const promos = [
      promo('3x2', { to: '2026-12-31' }), // ahorra 300 en 3 → 100 c/u
      promo('2por5', { kind: 'nforx', n: 2, m: undefined, priceCents: 500 }), // ahorra 100 en 2 → 50 c/u
      promo('futura', { from: '2026-12-20' }),
      promo('vencida', { to: '2026-12-15' }),
      promo('apagada', { active: false }),
      promo('otra', { productId: 'b' }),
    ];
    const c = priceCard(p('a'), { day: DAY, promotions: promos });
    expect(c.promotions).toEqual([
      { id: '3x2', label: 'Lleva 3, paga 2', detail: `3 por ${formatPEN(600)} (ahorra ${formatPEN(300)})`, until: 'hasta el 31/12' },
      { id: '2por5', label: `2 por ${formatPEN(500)}`, detail: `2 por ${formatPEN(500)} (ahorra ${formatPEN(100)})` },
    ]);
  });

  it('stock bajo, agotado y negativo', () => {
    expect(priceCard(p('a', { stock: 3, minStock: 5 }), { day: DAY })).toMatchObject({ stockLevel: 'bajo', stockText: 'Stock: 3 und, mínimo 5: reponer' });
    expect(priceCard(p('a', { stock: 0, minStock: 5 }), { day: DAY })).toMatchObject({ stockLevel: 'agotado', stockText: 'Sin stock' });
    expect(priceCard(p('a', { stock: -2 }), { day: DAY })).toMatchObject({ stockLevel: 'agotado', stockText: 'Sin stock (registrado: -2 und)' });
  });

  it('combo: stock de lo que alcanza con sus partes y sus partes por nombre', () => {
    const products = withComboStock([
      p('g', { name: 'Gaseosa', stock: 7 }),
      p('k', { name: 'Galleta', stock: 4 }),
      p('c', { name: 'Combo lonchera', stock: 0, combo: [{ productId: 'g', quantity: 1 }, { productId: 'k', quantity: 2 }] }),
    ]);
    const combo = products.find((x) => x.id === 'c')!;
    const c = priceCard(combo, { day: DAY, products });
    expect(c.stock).toBe(2);
    expect(c.stockText).toBe('Alcanzan 2 (por el stock de sus partes)');
    expect(c.comboText).toBe('1 × Gaseosa + 2 × Galleta');
    const empty = withComboStock([p('g', { stock: 0 }), { ...combo }]).find((x) => x.id === 'c')!;
    expect(priceCard(empty, { day: DAY })).toMatchObject({ stockLevel: 'agotado', stockText: 'Sin stock: falta alguna parte del combo' });
  });
});
