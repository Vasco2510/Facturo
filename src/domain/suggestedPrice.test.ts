import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICING, normalizePricing, parseEndings, pricingProblem, roundToEnding, suggestedPlan, suggestedPrice, suggestedPriceText, type SuggestedPriceInput } from './suggestedPrice';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem } from './settings';
import type { Product } from './types';

const prod = (over: Partial<Product>): Product => ({ id: 'p', barcode: '1', name: 'Producto', priceCents: 0, stock: 0, minStock: 0, unit: 'und', active: false, ...over });
const input = (over: Partial<SuggestedPriceInput> = {}): SuggestedPriceInput => ({ scope: { kind: 'all' }, only: 'ambos', config: DEFAULT_PRICING, minMarginPct: null, ...over });

describe('redondeo a terminaciones', () => {
  it('sube al siguiente .10, .50 o .90 sin bajar nunca', () => {
    const e = [10, 50, 90];
    expect(roundToEnding(193, e)).toBe(210);
    expect(roundToEnding(210, e)).toBe(210);
    expect(roundToEnding(211, e)).toBe(250);
    expect(roundToEnding(251, e)).toBe(290);
    expect(roundToEnding(291, e)).toBe(310);
    expect(roundToEnding(100, e)).toBe(110);
    expect(roundToEnding(5, e)).toBe(10);
    expect(roundToEnding(391, [0])).toBe(400);
    expect(roundToEnding(400, [0])).toBe(400);
    expect(roundToEnding(1, [50])).toBe(50);
    expect(roundToEnding(51, [50])).toBe(150);
  });

  it('precio sugerido = costo × (1 + margen) redondeado hacia arriba', () => {
    expect(suggestedPrice(120, 25, [10, 50, 90])).toBe(150);
    expect(suggestedPrice(300, 30, [10, 50, 90])).toBe(390); // 390 ya termina en .90
    expect(suggestedPrice(310, 30, [10, 50, 90])).toBe(410); // 403
    expect(suggestedPrice(1000, 12.5, [0])).toBe(1200); // 1125 → S/ 12
    expect(suggestedPrice(null, 25, [10])).toBeNull();
    expect(suggestedPrice(0, 25, [10])).toBeNull();
  });

  it('lee y escribe las terminaciones', () => {
    expect(parseEndings('.10 .50 .90')).toEqual([10, 50, 90]);
    expect(parseEndings('90, 10, 10, .5')).toEqual([10, 50, 90]);
    expect(parseEndings('0')).toEqual([0]);
    expect(parseEndings('abc')).toBeNull();
    expect(parseEndings('150')).toBeNull();
    expect(parseEndings('')).toBeNull();
  });
});

describe('configuración de márgenes', () => {
  it('lo de antes recibe los valores por defecto y lo inválido se descarta', () => {
    expect(normalizeSettings({}).pricing).toEqual(DEFAULT_PRICING);
    expect(normalizePricing({ defaultPct: -3, byCategory: { ' Bebidas ': 40, Mal: 0, '': 5 }, endings: [] })).toEqual({ defaultPct: 25, byCategory: { bebidas: 40 }, endings: [10, 50, 90] });
    expect(normalizePricing({ defaultPct: 30, endings: [90, 10, 10] }).endings).toEqual([10, 90]);
  });
  it('se valida al guardar la configuración', () => {
    expect(pricingProblem({ ...DEFAULT_PRICING, defaultPct: 0 })).toMatch(/margen general/);
    expect(pricingProblem({ ...DEFAULT_PRICING, byCategory: { a: 600 } })).toMatch(/a debe estar/);
    expect(pricingProblem({ ...DEFAULT_PRICING, endings: [] })).toMatch(/terminaciones/i);
    expect(pricingProblem({ ...DEFAULT_PRICING, endings: [10, 10] })).toMatch(/terminaciones/i);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, pricing: { ...DEFAULT_PRICING, defaultPct: 900 } })).toMatch(/margen general/);
    expect(settingsProblem(DEFAULT_SETTINGS)).toBeNull();
  });
});

describe('lote de precios sugeridos', () => {
  const list = [
    prod({ id: 'a', name: 'Arroz', category: 'Abarrotes', costCents: 300 }), // inactivo, sin precio, con costo
    prod({ id: 'b', name: 'Aceite', category: 'Aceites', costCents: 1000 }),
    prod({ id: 'c', name: 'Sal' }), // inactivo, sin precio, sin costo
    prod({ id: 'd', name: 'Gaseosa', active: true, priceCents: 220, costCents: 200 }), // margen bajo
    prod({ id: 'e', name: 'Pan', active: true, priceCents: 500, costCents: 200 }), // bien
    prod({ id: 'f', name: 'Agua', active: true, priceCents: 0 }), // activo sin precio ni costo
  ];

  it('pone precio a los inactivos con costo, usa el margen de la categoría y lista los que no tienen costo', () => {
    const plan = suggestedPlan(list, input({ config: { ...DEFAULT_PRICING, byCategory: { aceites: 50 } }, minMarginPct: 20 }));
    const by = Object.fromEntries(plan.rows.map((r) => [r.productId, r]));
    expect(by.a).toMatchObject({ oldCents: 0, newCents: 390, pct: 25, reason: 'sin-precio', active: false, marginBefore: null }); // 375 → 3.90
    expect(by.b).toMatchObject({ newCents: 1510, pct: 50 }); // 1500 → 15.10
    expect(by.d).toMatchObject({ oldCents: 220, newCents: 250, reason: 'margen-bajo', marginBefore: 9.1 });
    expect(by.e).toBeUndefined();
    expect(plan.apply).toHaveLength(3);
    expect(plan.noCost.map((n) => n.name).sort()).toEqual(['Agua', 'Sal']);
    expect(plan.ok).toBe(1);
  });

  it('«solo sin precio» deja quieto el margen bajo; «margen bajo» no toca los inactivos', () => {
    const cfg = { minMarginPct: 20 };
    expect(suggestedPlan(list, input({ ...cfg, only: 'sin-precio' })).rows.map((r) => r.productId).sort()).toEqual(['a', 'b']);
    const bajo = suggestedPlan(list, input({ ...cfg, only: 'margen-bajo' }));
    expect(bajo.rows.map((r) => r.productId)).toEqual(['d']);
    expect(bajo.noCost).toEqual([]);
  });

  it('nunca baja un precio y respeta el alcance', () => {
    const p = [prod({ id: 'x', active: true, priceCents: 300, costCents: 310, category: 'Uno' }), prod({ id: 'y', category: 'Dos', costCents: 100 })];
    expect(suggestedPlan(p, input({ scope: { kind: 'category', category: 'dos' } })).rows.map((r) => r.productId)).toEqual(['y']);
    const alto = suggestedPlan([prod({ id: 'z', active: true, priceCents: 150, costCents: 100 })], input({ minMarginPct: 40, config: { ...DEFAULT_PRICING, defaultPct: 5 } }));
    // Margen 33 % < 40 % pero lo sugerido con 5 % (1.10) no sube el precio: se queda.
    expect(alto.rows).toEqual([]);
    expect(alto.ok).toBe(1);
  });

  it('avisa del precio por mayor que dejaría de ser menor', () => {
    const plan = suggestedPlan([prod({ id: 'w', costCents: 100, wholesale: [{ minQty: 6, priceCents: 200 }] })], input());
    expect(plan.blocked).toHaveLength(1);
    expect(plan.apply).toHaveLength(0);
    expect(plan.blocked[0].problem).toMatch(/precio por mayor/);
  });

  it('un combo usa el costo de sus partes', () => {
    const parts = [prod({ id: 'p1', costCents: 100 }), prod({ id: 'p2', costCents: 200 })];
    const combo = prod({ id: 'c', combo: [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }] });
    const row = suggestedPlan([...parts, combo], input()).rows.find((r) => r.productId === 'c');
    expect(row?.costCents).toBe(300);
  });

  it('el texto de la bitácora dice qué se hizo', () => {
    expect(suggestedPriceText(input(), 3, 'todos los productos')).toBe('Precio sugerido desde el costo (todos los productos, sin precio o con margen bajo, margen 25 %, terminaciones .10, .50, .90): 3 productos');
  });
});
