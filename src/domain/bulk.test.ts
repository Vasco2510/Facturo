import { describe, expect, it } from 'vitest';
import { DEFAULT_BULK, bulkOf, cleanBulk, gramsForAmount, sellByAmount, sellByPortion, sellByWeight, stockIsEstimated, stockToDeduct, type BulkSelling } from './bulk';
import { resolveProductSave } from './productSave';
import type { Product } from './types';

const apio: BulkSelling = {
  byWeight: true, byAmount: true, stockControl: 'approx', minAmountCents: 50,
  portions: [{ id: 'p1', name: 'Atado chico', priceCents: 50, grams: 100, pieces: 3 }, { id: 'p2', name: 'Ramita', priceCents: 20, grams: 30 }],
};
const plain = (x: unknown) => JSON.parse(JSON.stringify(x).replace(/ /g, ' '));
const prod = (over: Partial<Product> = {}): Product => ({ id: 'a', barcode: 'K1', name: 'Apio', priceCents: 600, stock: 10, unit: 'kg', active: true, minStock: 0, bulk: apio, ...over });

describe('formas de vender a granel', () => {
  it('un kg sin formas se vende por peso con stock exacto; una unidad no es granel', () => {
    expect(bulkOf(prod({ bulk: undefined }))).toEqual(DEFAULT_BULK);
    expect(bulkOf(prod({ unit: 'und' }))).toBeNull();
  });

  it('por monto: gramos al gramo más cercano y se cobra el monto exacto', () => {
    expect(gramsForAmount(200, 1200)).toBe(167);
    const s = sellByAmount(prod({ name: 'Queso', priceCents: 1200 }), 200);
    expect(s).toMatchObject({ form: 'amount', quantity: 0.167, totalCents: 200, grams: 167 });
    expect(plain((s as { text: string }).text)).toBe('S/ 2.00 de Queso = 167 g');
    // 167 g a S/ 12.00 el kg valen S/ 2.004: se cobra el monto pedido, no el recalculado.
    expect(Math.round(1200 * 0.167)).toBe(200);
    // Un caso donde el recálculo difiere en un céntimo: S/ 0.50 a S/ 13.00 el kg = 38 g, que recalculado da S/ 0.49.
    const u = sellByAmount(prod({ priceCents: 1300 }), 50) as { quantity: number; totalCents: number; grams: number };
    expect(u.grams).toBe(38);
    expect(Math.round(1300 * u.quantity)).toBe(49);
    expect(u.totalCents).toBe(50);
  });

  it('respeta el monto mínimo y rechaza lo que no alcanza ni un gramo', () => {
    expect(plain(sellByAmount(prod(), 30))).toEqual({ error: 'El monto mínimo de venta es S/ 0.50' });
    expect(sellByAmount(prod({ bulk: { ...apio, minAmountCents: undefined }, priceCents: 90_000_000 }), 1)).toMatchObject({ error: expect.stringContaining('no alcanza') });
    expect(sellByAmount(prod({ bulk: { ...apio, byAmount: false } }), 100)).toEqual({ error: '"Apio" no se vende por monto' });
    expect(sellByAmount(prod(), 0)).toEqual({ error: 'El monto debe ser mayor que cero' });
  });

  it('por peso: redondea a gramos y calcula el total', () => {
    expect(sellByWeight(prod({ priceCents: 1000 }), 0.2504)).toMatchObject({ quantity: 0.25, grams: 250, totalCents: 250 });
    expect(sellByWeight(prod({ bulk: { ...apio, byWeight: false } }), 1)).toEqual({ error: '"Apio" no se vende por peso' });
    expect(sellByWeight(prod(), 0)).toEqual({ error: 'El peso debe ser mayor que cero' });
  });

  it('por porción: precio, gramos y unidades aproximadas por la cantidad de porciones', () => {
    const s = sellByPortion(prod(), 'p1', 2) as { totalCents: number; grams: number; quantity: number; text: string };
    expect(s).toMatchObject({ form: 'portion', totalCents: 100, grams: 200, quantity: 0.2 });
    expect(plain(s.text)).toBe('2 × Atado chico ≈ 6 unidades de Apio = S/ 1.00');
    expect(plain((sellByPortion(prod(), 'p2', 3) as { text: string }).text)).toBe('3 × Ramita de Apio = S/ 0.60');
    expect(sellByPortion(prod(), 'zz')).toEqual({ error: '"Apio" no tiene esa porción' });
    expect(sellByPortion(prod(), 'p1', 0)).toEqual({ error: 'La cantidad de porciones debe ser un entero desde 1' });
  });

  it('el monto mínimo también vale para porciones', () => {
    expect(plain(sellByPortion(prod(), 'p2'))).toEqual({ error: 'El monto mínimo de venta es S/ 0.50' });
    expect(sellByPortion(prod(), 'p2', 3)).toMatchObject({ totalCents: 60 });
  });

  it('descuento de stock: exacto y aproximado descuentan; sin control no', () => {
    const portion = sellByPortion(prod(), 'p1', 2) as { quantity: number };
    expect(stockToDeduct(prod(), portion)).toBe(0.2);
    expect(stockToDeduct(prod({ bulk: { ...apio, stockControl: 'exact' } }), { quantity: 0.333 })).toBe(0.333);
    expect(stockToDeduct(prod({ bulk: { ...apio, stockControl: 'none' } }), portion)).toBe(0);
    expect(stockToDeduct(prod({ unit: 'und', bulk: undefined }), { quantity: 2 })).toBe(0);
    // Solo es estimación lo que no se pesó, con control aproximado.
    expect(stockIsEstimated(prod(), 'portion')).toBe(true);
    expect(stockIsEstimated(prod(), 'weight')).toBe(false);
    expect(stockIsEstimated(prod({ bulk: { ...apio, stockControl: 'exact' } }), 'amount')).toBe(false);
  });

  it('cleanBulk valida porciones, nombres, formas y unidad', () => {
    expect(cleanBulk(apio, 'kg')).toEqual({ bulk: apio });
    expect(cleanBulk(apio, 'und')).toEqual({ error: 'Solo un producto en kg puede venderse a granel' });
    expect(cleanBulk({ ...apio, byWeight: false, byAmount: false, portions: [] }, 'kg')).toMatchObject({ error: expect.stringContaining('al menos una forma') });
    expect(cleanBulk({ ...apio, portions: [apio.portions[0], { ...apio.portions[1], name: 'atado CHICO' }] }, 'kg')).toMatchObject({ error: expect.stringContaining('dos porciones llamadas') });
    expect(cleanBulk({ ...apio, portions: [{ ...apio.portions[0], priceCents: 0 }] }, 'kg')).toMatchObject({ error: expect.stringContaining('mayor que cero') });
    expect(cleanBulk({ ...apio, portions: [{ ...apio.portions[0], grams: 1.5 }] }, 'kg')).toMatchObject({ error: expect.stringContaining('peso aproximado') });
    expect(cleanBulk({ ...apio, minAmountCents: -5 }, 'kg')).toEqual({ error: 'El monto mínimo no puede ser negativo' });
    expect(cleanBulk({ ...apio, portions: Array.from({ length: 9 }, (_, i) => ({ id: `x${i}`, name: `P${i}`, priceCents: 10, grams: 10 })) }, 'kg')).toEqual({ error: 'Como máximo 8 porciones' });
  });

  it('el guardado del producto limpia las formas y rechaza las inválidas', () => {
    const ctx = { products: [] as Product[], suppliers: [] };
    const base = { barcode: 'K9', name: 'Apio', priceCents: 600, unit: 'kg' as const, active: true };
    const ok = resolveProductSave(ctx, { ...base, bulk: { ...apio, portions: [{ ...apio.portions[0], name: '  Atado chico ' }] } });
    expect(ok).toMatchObject({ kind: 'create', product: { bulk: { portions: [{ name: 'Atado chico' }] } } });
    expect(resolveProductSave(ctx, { ...base, unit: 'und', bulk: apio })).toEqual({ error: 'Solo un producto en kg puede venderse a granel' });
    // Pasar a unidad deja al producto sin formas de granel.
    const kg = (resolveProductSave(ctx, { ...base, bulk: apio }) as { product: Omit<Product, 'id'> }).product;
    const res = resolveProductSave({ products: [{ ...kg, id: 'a' }], suppliers: [] }, { ...base, id: 'a', unit: 'und' });
    expect(res).toMatchObject({ kind: 'update' });
    expect((res as { product: Product }).product.bulk).toBeUndefined();
  });
});
