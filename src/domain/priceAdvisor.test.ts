import { describe, expect, it } from 'vitest';
import { DEFAULT_ADVISOR, ROLE_REVIEW_DAYS, adviceLogText, itemRole, lastPriceChanges, topSellerThreshold, advisePrices, adviseProduct, advisorProblem, marketRef, type AdviseInput } from './priceAdvisor';
import type { MarketPrice } from './marketPrices';
import { basketPairs, pairKey, rotationText, rotations, unitsByProduct, windowSales } from './rotation';
import { DEFAULT_PRICING } from './suggestedPrice';
import type { Product, Sale, SaleLine } from './types';

const NOW = new Date('2026-12-25T15:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const prod = (id: string, extra: Partial<Product> = {}): Product => ({
  id,
  barcode: `77500000000${id.padStart(2, '0')}`,
  name: `Producto ${id}`,
  priceCents: 300,
  stock: 30,
  unit: 'und',
  active: true,
  minStock: 0,
  costCents: 200,
  category: 'Bebidas',
  ...extra,
});

let n = 0;
const sale = (lines: [string, number][], at: string, extra: Partial<Sale> = {}): Sale => ({
  id: `s${++n}`,
  number: n,
  createdAt: at,
  cashier: 'c',
  customer: null,
  lines: lines.map(([productId, quantity]): SaleLine => ({ productId, barcode: '', name: productId, unitPriceCents: 100, quantity, lineTotalCents: 100 * quantity })),
  subtotalCents: 0,
  taxCents: 0,
  totalCents: 0,
  payments: [],
  status: 'completed',
  ...extra,
});

const mp = (store: MarketPrice['store'], barcode: string, cents: number, at = daysAgo(2), regular = cents): MarketPrice => ({
  store, barcode, name: 'x', priceCents: cents, regularCents: regular, offer: regular > cents, available: true, url: '', at, match: 'codigo',
});

describe('rotation', () => {
  const sales = [
    sale([['1', 3], ['2', 1]], daysAgo(1)),
    sale([['1', 2], ['2', 1]], daysAgo(5)),
    sale([['1', 10]], daysAgo(40)), // fuera de la ventana
    sale([['1', 5]], daysAgo(3), { status: 'voided' }),
    sale([['3', 1]], daysAgo(2), { returns: [{ id: 'r', at: daysAgo(2), user: 'u', reason: 'x', refundCents: 100, refundMethod: 'efectivo', lines: [{ productId: '3', name: '3', quantity: 1, amountCents: 100 }] }] }),
  ];
  it('ventana, anuladas y devoluciones', () => {
    expect(windowSales(sales, NOW)).toHaveLength(3);
    const u = unitsByProduct(windowSales(sales, NOW));
    expect(u.units.get('1')).toBe(5);
    expect(u.units.get('3')).toBe(0);
    expect(u.tickets.get('2')).toBe(2);
  });
  it('velocidad, días de stock y velocidad', () => {
    const r = rotations([prod('1', { stock: 300 }), prod('2', { stock: 0 }), prod('4')], sales, NOW);
    expect(r.get('1')).toMatchObject({ units: 5, perDay: 0.167, speed: 'lenta' });
    expect(r.get('1')!.coverDays).toBe(1796);
    expect(r.get('2')!.speed).toBe('rapida');
    expect(r.get('4')).toMatchObject({ speed: 'sin-ventas', coverDays: null });
    expect(rotationText(r.get('4')!)).toBe('Sin ventas en 30 días');
    expect(rotationText(r.get('2')!)).toContain('und/día');
  });
  it('combos cuentan para sus partes', () => {
    const s = sale([['c', 2]], daysAgo(1));
    s.lines[0].combo = [{ productId: '1', quantity: 3 }];
    expect(unitsByProduct([s]).units.get('1')).toBe(6);
  });
  it('pares que se llevan juntos', () => {
    const p = basketPairs(windowSales(sales, NOW));
    expect(p.get(pairKey('2', '1'))).toBe(2);
  });
});

const base = (over: Partial<AdviseInput> = {}): AdviseInput => ({
  pricing: DEFAULT_PRICING,
  minMarginPct: 15,
  market: [],
  rotations: new Map(),
  now: NOW,
  // Las pruebas de antes del bloque 247 miden la mezcla sola: sin el extra de conveniencia.
  config: { ...DEFAULT_ADVISOR, convenienceBonusPct: 0 },
  ...over,
});

describe('adviseProduct', () => {
  it('sin costo no sugiere', () => {
    expect(adviseProduct(prod('1', { costCents: undefined }), [], base())).toBeNull();
  });

  it('solo costo + precio actual: mezcla 0.45/0.15 y trae 4 líneas de justificación', () => {
    // costo 200 → objetivo 25 % = 250; actual 300. (0.45·250 + 0.15·300) / 0.6 = 262.5 → 263 → .50 → 2.90? no: 263 → 2.90 es la
    // siguiente terminación ≥ 2.63 entre .10 .50 .90.
    const p = prod('1');
    const a = adviseProduct(p, [p], base())!;
    expect(a.rawCents).toBe(263);
    expect(a.suggestedCents).toBe(290);
    expect(a.action).toBe('bajar');
    expect(a.why.length).toBeGreaterThanOrEqual(3);
    expect(a.why[0]).toMatch(/^Costo unitario S\/\s2\.00/);
    expect(a.why[1]).toContain('Sin precios de mercado');
    expect(a.confidence).toBe('baja');
  });

  it('con mercado: pesa la mediana con el recargo de bodega y cita las tiendas', () => {
    const p = prod('1', { priceCents: 350 });
    const market = [mp('plazavea', p.barcode, 320), mp('tottus', p.barcode, 340), mp('metro', p.barcode, 300, daysAgo(60))];
    const ref = marketRef(p.barcode, market, NOW, 30)!;
    expect(ref).toMatchObject({ count: 2, medianCents: 330, minCents: 320 });
    const a = adviseProduct(p, [p], base({ market }))!;
    // (0.45·250 + 0.4·round(330·1.05)=347 + 0.15·350) / 1 = 112.5 + 138.8 + 52.5 = 303.8 → 304
    expect(a.rawCents).toBe(304);
    expect(a.suggestedCents).toBe(310);
    expect(a.why[1]).toMatch(/Mercado: mediana S\/\s3\.30 en 2 tiendas \(Plaza Vea, Tottus/);
    expect(a.confidence).toBe('media');
  });

  it('una oferta del supermercado no baja la referencia (usa el precio normal)', () => {
    const ref = marketRef('1', [mp('wong', '1', 200, daysAgo(1), 300)], NOW, 30)!;
    expect(ref.medianCents).toBe(300);
  });

  it('piso: un producto a pérdida sube de una vez al margen mínimo, sin tope por vez', () => {
    const p = prod('1', { priceCents: 180, costCents: 250 });
    const a = adviseProduct(p, [p], base())!;
    expect(a.floorCents).toBe(300); // 250 / 0.85 = 294.1 → 300
    expect(a.suggestedCents).toBeGreaterThanOrEqual(300);
    expect(a.action).toBe('subir');
    expect(a.marginAfter).toBeGreaterThanOrEqual(15);
  });

  it('tope por vez: no sube más de 15 %', () => {
    const p = prod('1', { priceCents: 300, costCents: 290 });
    const a = adviseProduct(p, [p], base({ minMarginPct: 1 }))!;
    expect(a.limits.join()).toContain('tope por vez');
    expect(a.suggestedCents).toBeLessThanOrEqual(roundUp(345));
  });

  it('tope de mercado y aviso de que no se puede competir', () => {
    const p = prod('1', { priceCents: 0, costCents: 400 });
    const a = adviseProduct(p, [p], base({ market: [mp('plazavea', p.barcode, 300)] }))!;
    expect(a.action).toBe('poner');
    expect(a.suggestedCents).toBeGreaterThanOrEqual(a.floorCents);
    expect(a.why.some((w) => w.includes('no se puede competir'))).toBe(true);
  });

  it('rotación: lento baja 4 %, rápido sube 3 %, y lo dice', () => {
    const slow = prod('1', { stock: 500 });
    const fast = prod('2', { stock: 1 });
    const sales = [sale([['1', 3], ['2', 6]], daysAgo(1))];
    const rot = rotations([slow, fast], sales, NOW);
    const a = adviseProduct(slow, [slow], base({ rotations: rot }))!;
    const b = adviseProduct(fast, [fast], base({ rotations: rot }))!;
    expect(a.rawCents).toBe(Math.round(262.5 * 0.96));
    expect(b.rawCents).toBe(Math.round(262.5 * 1.03));
    expect(a.why[2]).toContain('rota lento');
    expect(b.why[2]).toContain('rota rápido');
  });

  it('cambios menores al 2 % se mantienen', () => {
    const p = prod('1', { priceCents: 290 });
    const a = adviseProduct(p, [p], base())!;
    expect(a.action).toBe('mantener');
    expect(a.suggestedCents).toBe(290);
    expect(a.why.at(-1)).toContain('se mantiene');
  });

  it('confianza alta con 2 tiendas y ventas', () => {
    const p = prod('1');
    const a = adviseProduct(p, [p], base({ market: [mp('plazavea', p.barcode, 300), mp('metro', p.barcode, 310)], rotations: rotations([p], [sale([['1', 10]], daysAgo(2))], NOW) }))!;
    expect(a.confidence).toBe('alta');
  });

  it('margen por categoría', () => {
    const p = prod('1', { priceCents: 0, category: 'Licores' });
    const a = adviseProduct(p, [p], base({ pricing: { ...DEFAULT_PRICING, byCategory: { licores: 40 } } }))!;
    expect(a.targetPct).toBe(40);
    expect(a.suggestedCents).toBe(290); // 200 × 1.4 = 280 → 2.90
  });
});

const roundUp = (c: number) => Math.ceil(c / 10) * 10 + 40;

describe('advisePrices', () => {
  const products = [
    prod('1', { priceCents: 180, costCents: 250 }), // pérdida
    prod('2', { priceCents: 0 }), // sin precio (inactivo de plantilla)
    prod('3', { priceCents: 290 }), // mantener
    prod('4', { costCents: undefined }), // sin costo
    prod('5', { priceCents: 0, active: false }),
    prod('6', { active: false, priceCents: 500 }), // inactivo con precio: fuera
  ];
  it('ordena lo urgente primero y cuenta', () => {
    const plan = advisePrices(products, base());
    expect(plan.rows[0].productId).toBe('1');
    expect(plan.rows[1].action).toBe('poner');
    expect(plan.rows.find((r) => r.productId === '3')).toBeUndefined();
    expect(plan.noCost.map((x) => x.productId)).toEqual(['4']);
    expect(plan.summary).toMatchObject({ total: 4, perdida: 1, mantener: 1, poner: 2 });
  });
  it('filtros', () => {
    expect(advisePrices(products, base(), 'todos').rows).toHaveLength(4);
    expect(advisePrices(products, base(), 'perdida').rows.map((r) => r.productId)).toEqual(['1']);
    expect(advisePrices(products, base(), 'sin-precio').rows).toHaveLength(2);
  });
  it('config y bitácora', () => {
    expect(advisorProblem(DEFAULT_ADVISOR)).toBeNull();
    expect(advisorProblem({ ...DEFAULT_ADVISOR, weights: { cost: 0, market: 1, current: 0 } })).toContain('costo');
    expect(adviceLogText(1)).toContain('1 producto');
  });
});

import { normalizeAdvisor } from './priceAdvisor';
import { DEFAULT_OFFERS as DO, normalizeOffers } from './offerPlanner';

describe('configuración guardada en el equipo', () => {
  it('asesor: completa y descarta lo inválido', () => {
    expect(normalizeAdvisor(null)).toEqual(DEFAULT_ADVISOR);
    const c = normalizeAdvisor({ weights: { cost: 0.6, market: 'x' }, maxStepPct: 500, marketPremiumPct: 8 });
    expect(c.weights).toEqual({ cost: 0.6, market: DEFAULT_ADVISOR.weights.market, current: DEFAULT_ADVISOR.weights.current });
    expect(c.maxStepPct).toBe(DEFAULT_ADVISOR.maxStepPct);
    expect(c.marketPremiumPct).toBe(8);
  });
  it('ofertas: completa y descarta lo inválido', () => {
    expect(normalizeOffers(undefined)).toEqual(DO);
    expect(normalizeOffers({ keepMarginPct: 12, promoDays: 7 })).toMatchObject({ keepMarginPct: 12, promoDays: 7 });
    expect(normalizeOffers({ maxDiscountPct: 90 })).toEqual(DO);
  });
});

describe('roles por producto (bloque 247: lo que hacen las cadenas)', () => {
  const cfg = DEFAULT_ADVISOR;
  // Diez productos vendidos; el 1 es el que más se vende (clave si tiene mercado).
  const ps = Array.from({ length: 10 }, (_, i) => prod(String(i + 1), { stock: 40 }));
  const sales = [sale(ps.map((p, i) => [p.id, i === 0 ? 30 : i === 1 ? 10 : 1] as [string, number]), daysAgo(1))];
  const rot = rotations(ps, sales, NOW);
  const top = topSellerThreshold(rot, cfg.kviTopShare);

  it('clave = de los más vendidos y comparable; conveniencia = nadie lo compara y no es top; base = el resto', () => {
    const market = marketRef(ps[0].barcode, [mp('plazavea', ps[0].barcode, 280), mp('metro', ps[0].barcode, 300)], NOW, 30);
    expect(itemRole(rot.get('1')!, market, top)).toBe('clave');
    expect(itemRole(rot.get('1')!, null, top)).toBe('base');
    expect(itemRole(rot.get('5')!, market, top)).toBe('base');
    expect(itemRole(rot.get('5')!, null, top)).toBe('conveniencia');
    expect(itemRole(null, null, top)).toBe('conveniencia');
    expect(topSellerThreshold(new Map(), 0.2)).toBe(Infinity);
  });

  it('clave: se pega al mercado (recargo 1 %, tope +3 %) y se revisa cada semana', () => {
    const p = { ...ps[0], costCents: 200, priceCents: 330 };
    const market = [mp('plazavea', p.barcode, 290), mp('metro', p.barcode, 310)];
    const a = adviseProduct(p, ps, { pricing: DEFAULT_PRICING, minMarginPct: 10, market, rotations: rot, now: NOW })!;
    expect(a.role).toBe('clave');
    expect(a.reviewDays).toBe(ROLE_REVIEW_DAYS.clave);
    // Mediana 300 → tope 309 → terminación .10/.50/.90 hacia arriba = 3.10.
    expect(a.suggestedCents).toBeLessThanOrEqual(310);
    expect(a.why[1]).toContain('+1 %');
    expect(a.why.some((w) => w.startsWith('Rol: clave'))).toBe(true);
  });

  it('conveniencia: +5 puntos sobre el margen de la categoría', () => {
    const p = prod('99', { priceCents: 0 });
    const a = adviseProduct(p, [p], { pricing: DEFAULT_PRICING, minMarginPct: 10, market: [], rotations: new Map(), now: NOW })!;
    expect(a.role).toBe('conveniencia');
    expect(a.targetPct).toBe(DEFAULT_PRICING.defaultPct + 5);
    expect(a.why[0]).toContain('+ 5 por conveniencia');
  });

  it('una etiqueta cambiada hace menos de 14 días no se vuelve a mover, salvo pérdida', () => {
    const p = prod('1', { priceCents: 400, costCents: 200 });
    const input = { pricing: DEFAULT_PRICING, minMarginPct: 10, market: [], rotations: new Map(), now: NOW, lastPriceChangeAt: new Map([['1', daysAgo(3)]]) };
    const a = adviseProduct(p, [p], input)!;
    expect(a.action).toBe('mantener');
    expect(a.suggestedCents).toBe(400);
    expect(a.why.join(' ')).toContain('cambió hace 3 días');
    const loss = prod('1', { priceCents: 150, costCents: 200 });
    expect(adviseProduct(loss, [loss], input)!.action).toBe('subir');
    const old = adviseProduct(p, [p], { ...input, lastPriceChangeAt: new Map([['1', daysAgo(20)]]) })!;
    expect(old.action).not.toBe('mantener');
  });
});

describe('lastPriceChanges', () => {
  it('el cambio más nuevo de cada producto', () => {
    const m = lastPriceChanges([
      { productId: 'a', createdAt: daysAgo(10) },
      { productId: 'a', createdAt: daysAgo(2) },
      { productId: 'b', createdAt: daysAgo(5) },
      { productId: 'a', createdAt: daysAgo(7) },
    ]);
    expect(m.get('a')).toBe(daysAgo(2));
    expect(m.get('b')).toBe(daysAgo(5));
    expect(m.size).toBe(2);
  });
});
