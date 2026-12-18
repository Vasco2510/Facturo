import { describe, expect, it } from 'vitest';
import type { BulkSelling } from './bulk';
import { bulkPreview } from './bulkCash';
import { buildGuides, cleanGuideAmounts, GUIDE_AMOUNTS, parseGuideAmounts, productGuide, weighUpToText } from './portionGuide';
import type { Product } from './types';

const bulk: BulkSelling = {
  byWeight: true,
  byAmount: true,
  stockControl: 'approx',
  minAmountCents: 50,
  portions: [{ id: 'p1', name: 'Atado chico', priceCents: 50, grams: 150, pieces: 3 }],
};
const apio: Product = { id: 'apio', barcode: 'A-1', name: 'Apio', priceCents: 600, unit: 'kg', stock: 10, minStock: 0, active: true, bulk };
const queso: Product = { id: 'queso', barcode: 'Q-1', name: 'Queso', priceCents: 1200, unit: 'kg', stock: 5, minStock: 0, active: true };
const gaseosa: Product = { id: 'gas', barcode: 'G-1', name: 'Gaseosa', priceCents: 350, unit: 'und', stock: 5, minStock: 0, active: true };

describe('Guía de porciones: tabla de equivalencias', () => {
  it('calcula gramos por monto con el precio por kg y unidades con la porción de referencia', () => {
    const g = productGuide(apio)!;
    expect(g.pricePerKg.replace(/ /g, ' ')).toBe('S/ 6.00 el kg');
    const by = Object.fromEntries(g.rows.filter((r) => r.kind === 'amount').map((r) => [r.amountCents, r]));
    expect(by[50].grams).toBe(83); // 0.50 / 6.00 kg
    expect(by[100].grams).toBe(167);
    expect(by[1000].grams).toBe(1667);
    expect(by[100].pieces).toBe(3); // 167 g / 150 g * 3 = 3.3
    expect(by[200].text).toBe('333 g ≈ 7 unidades');
    expect(g.minText?.replace(/ /g, ' ')).toBe('Monto mínimo S/ 0.50');
  });

  it('agrega las porciones fijas con su precio y peso; sin unidades de referencia no inventa unidades', () => {
    const g = productGuide(apio)!;
    const porcion = g.rows.find((r) => r.kind === 'portion')!;
    expect(porcion).toMatchObject({ label: 'Atado chico', amountCents: 50, grams: 150, pieces: 3, text: '150 g ≈ 3 unidades' });
    const q = productGuide(queso)!;
    expect(q.rows.every((r) => r.pieces === undefined)).toBe(true);
    expect(q.rows.find((r) => r.amountCents === 100)!.text).toBe('83 g');
    expect(q.rows.find((r) => r.amountCents === 1000)!.text).toBe('833 g');
  });

  it('respeta el monto mínimo y muestra kg desde 1000 g', () => {
    const barato: Product = { ...queso, priceCents: 300, bulk: { byWeight: true, byAmount: true, portions: [], stockControl: 'exact', minAmountCents: 100 } };
    const g = productGuide(barato, [50, 100, 500, 1000])!;
    expect(g.rows.map((r) => r.amountCents)).toEqual([100, 500, 1000]);
    expect(g.rows[2].text).toBe('3.333 kg');
  });

  it('un producto por unidad o sin precio no tiene guía; la tabla trae solo los de kg activos, por nombre', () => {
    expect(productGuide(gaseosa)).toBeNull();
    expect(productGuide({ ...queso, priceCents: 0 })).toBeNull();
    const guias = buildGuides([queso, gaseosa, apio, { ...queso, id: 'off', name: 'Carne', active: false }]);
    expect(guias.map((x) => x.name)).toEqual(['Apio', 'Queso']);
    expect(buildGuides([queso, apio], new Set(['queso'])).map((x) => x.name)).toEqual(['Queso']);
  });

  it('una forma solo por porciones imprime solo las porciones', () => {
    const soloPorcion: Product = { ...apio, bulk: { byWeight: false, byAmount: false, stockControl: 'none', portions: bulk.portions } };
    expect(productGuide(soloPorcion)!.rows.map((r) => r.kind)).toEqual(['portion']);
  });

  it('los montos de la tabla se leen del texto y se limpian', () => {
    expect(parseGuideAmounts('0.50, 1, 2')).toEqual([50, 100, 200]);
    expect(parseGuideAmounts('2 1 0,50 1')).toEqual([50, 100, 200]);
    expect(parseGuideAmounts('abc')).toBeNull();
    expect(parseGuideAmounts('')).toBeNull();
    expect(parseGuideAmounts('0')).toBeNull();
    expect(cleanGuideAmounts([200, 50, 50, -1, 1.5])).toEqual([50, 200]);
    expect(GUIDE_AMOUNTS).toEqual([50, 100, 200, 500, 1000]);
  });
});

describe('Guía de porciones: la Caja con balanza', () => {
  it('por monto con balanza dice hasta cuántos gramos pesar; sin balanza o en otras formas no', () => {
    const conBalanza = bulkPreview(apio, { form: 'amount' }, '1', { enabled: true });
    expect(conBalanza.weighHint).toBe('Pesa hasta 167 g');
    expect(weighUpToText(1250)).toBe('Pesa hasta 1.25 kg');
    expect(bulkPreview(apio, { form: 'amount' }, '1').weighHint).toBeUndefined();
    expect(bulkPreview(apio, { form: 'amount' }, '1', { enabled: false }).weighHint).toBeUndefined();
    expect(bulkPreview(apio, { form: 'weight' }, '0.5', { enabled: true }).weighHint).toBeUndefined();
    expect(bulkPreview(apio, { form: 'amount' }, '0.10', { enabled: true }).weighHint).toBeUndefined(); // bajo el mínimo
  });
});
