import { describe, expect, it } from 'vitest';
import { lowMarginProducts, marginAlert, marginPct, minMarginProblem, normalizeMinMargin, priceForMargin } from './margin';
import { normalizeSettings, settingsProblem, DEFAULT_SETTINGS } from './settings';
import type { Product } from './types';

const prod = (id: string, priceCents: number, costCents?: number, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: id, name: id, priceCents, costCents, stock: 10, minStock: 0, active: true, unit: 'und', ...extra }) as Product;

describe('margen bajo', () => {
  it('calcula el margen sobre el precio con un decimal', () => {
    expect(marginPct(1000, 800)).toBe(20);
    expect(marginPct(300, 250)).toBe(16.7);
    expect(marginPct(0, 0)).toBe(0);
  });

  it('marca pérdida, sin ganancia y bajo el mínimo en sus cortes', () => {
    expect(marginAlert(999, 1000, null)).toBe('perdida');
    expect(marginAlert(1000, 1000, null)).toBe('sin-ganancia');
    expect(marginAlert(1001, 1000, null)).toBeNull();
    expect(marginAlert(1000, 850, 15)).toBeNull(); // justo 15 %
    expect(marginAlert(1000, 851, 15)).toBe('bajo'); // 14.9 %
    expect(marginAlert(1000, 900, 9.9)).toBeNull();
  });

  it('lista solo productos activos con costo, de menor a mayor margen', () => {
    const products = [
      prod('a', 1000, 950),
      prod('b', 1000, 1100),
      prod('c', 1000), // sin costo
      prod('d', 1000, 500),
      prod('e', 1000, 1000, { active: false }),
      prod('f', 1000, 1000),
    ];
    expect(lowMarginProducts(products, null).map((r) => [r.productId, r.alert])).toEqual([['b', 'perdida'], ['f', 'sin-ganancia']]);
    expect(lowMarginProducts(products, 10).map((r) => r.productId)).toEqual(['b', 'f', 'a']);
  });

  it('usa el costo de las partes para un combo', () => {
    const parts = [prod('p1', 500, 400), prod('p2', 500, 300)];
    const combo = prod('k', 650, undefined, { combo: [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }] });
    const rows = lowMarginProducts([...parts, combo], 20);
    expect(rows.find((r) => r.productId === 'k')).toMatchObject({ costCents: 700, alert: 'perdida' });
  });

  it('sugiere el precio para llegar al mínimo, redondeado a 10 céntimos', () => {
    expect(priceForMargin(850, 15)).toBe(1000);
    expect(priceForMargin(851, 15)).toBe(1010);
    expect(marginAlert(priceForMargin(851, 15), 851, 15)).toBeNull();
  });

  it('valida el mínimo en Configuración', () => {
    expect(minMarginProblem(null)).toBeNull();
    expect(minMarginProblem(12.5)).toBeNull();
    expect(minMarginProblem(0)).toMatch(/entre 0 y 100/);
    expect(minMarginProblem(100)).toMatch(/entre 0 y 100/);
    expect(minMarginProblem(12.55)).toMatch(/un decimal/);
    expect(normalizeMinMargin('15')).toBeNull();
    expect(normalizeSettings({ minMarginPct: 15 }).minMarginPct).toBe(15);
    expect(normalizeSettings({ minMarginPct: 150 }).minMarginPct).toBeNull();
    expect(settingsProblem({ ...DEFAULT_SETTINGS, minMarginPct: -3 })).toMatch(/margen mínimo/);
  });
});
