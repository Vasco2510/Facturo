import { describe, expect, it } from 'vitest';
import { DEFAULT_OFFERS, candidateReasons, minEffectivePrice, offerProblem, planOffers, type PlanOffersInput } from './offerPlanner';
import { promotionProblem } from './promotions';
import { cleanTiers } from './wholesale';
import { rotations } from './rotation';
import type { Product, Sale, SaleLine } from './types';

const NOW = new Date('2026-12-25T15:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const prod = (id: string, extra: Partial<Product> = {}): Product => ({
  id, barcode: `20000000000${id}`, name: `Producto ${id}`, priceCents: 300, stock: 100, unit: 'und', active: true, minStock: 0, costCents: 200, category: 'Abarrotes', ...extra,
});

let n = 0;
const sale = (lines: [string, number][], d: number): Sale => ({
  id: `s${++n}`, number: n, createdAt: daysAgo(d), cashier: 'c', customer: null,
  lines: lines.map(([productId, quantity]): SaleLine => ({ productId, barcode: '', name: productId, unitPriceCents: 100, quantity, lineTotalCents: 100 * quantity })),
  subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [], status: 'completed',
});

// slow: 100 en stock, vende 1 cada 10 días (3 en 30) → 1000 días. fast: 20 en stock, 30 en 30 días → 20 días.
const slow = prod('1', { name: 'Atún Florida', priceCents: 600, costCents: 400, stock: 100 });
const fast = prod('2', { name: 'Arroz Costeño', priceCents: 450, costCents: 380, stock: 20 });
const dead = prod('3', { name: 'Mermelada', priceCents: 500, costCents: 300, stock: 12 });
const tight = prod('4', { name: 'Leche', priceCents: 360, costCents: 340, stock: 80 });
const nocost = prod('5', { costCents: undefined, stock: 40 });
const sales: Sale[] = [
  ...Array.from({ length: 3 }, (_, i) => sale([['1', 1], ['2', 1]], 2 + i * 9)),
  ...Array.from({ length: 27 }, (_, i) => sale([['2', 1], ['4', 1]], 1 + (i % 28))),
];
const products = [slow, fast, dead, tight, nocost];
const input = (over: Partial<PlanOffersInput> = {}): PlanOffersInput => ({ sales, rotations: rotations(products, sales, NOW), now: NOW, today: '2026-12-25', ...over });

describe('planOffers', () => {
  const plan = planOffers(products, input());

  it('elige candidatos: lentos, sin ventas y sin costo aparte', () => {
    expect(plan.candidates.map((c) => c.productId).sort()).toEqual(['1', '3', '4']);
    expect(plan.noCost.map((x) => x.productId)).toEqual(['5']);
    expect(plan.candidates.find((c) => c.productId === '2')).toBeUndefined();
    // El que más plata parada y más lento tiene va primero.
    expect(plan.candidates[0].productId).toBe('1');
    expect(plan.stockValueCents).toBe(100 * 400 + 12 * 300 + 80 * 340);
  });

  it('ninguna propuesta baja del margen que debe quedar', () => {
    for (const c of plan.candidates) {
      for (const o of c.proposals) {
        expect(o.marginAfter).toBeGreaterThanOrEqual(DEFAULT_OFFERS.keepMarginPct);
        expect(o.effectiveCents).toBeGreaterThanOrEqual(minEffectivePrice(c.costCents, DEFAULT_OFFERS.keepMarginPct) - 1);
        expect(o.why.length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('margen sin espacio: bloqueado con explicación', () => {
    const t = plan.candidates.find((c) => c.productId === '4')!;
    expect(t.proposals).toEqual([]);
    expect(t.blocked).toContain('Margen sin espacio');
  });

  it('el lento recibe combo con el que se lleva junto, por mayor, 2 por X y N×M si alcanza', () => {
    const c = plan.candidates[0];
    const kinds = c.proposals.map((o) => o.kind);
    expect(kinds).toEqual(['combo', 'mayor', 'nforx', 'nxm']);
    const combo = c.proposals[0];
    expect(combo.partnerId).toBe('2');
    expect(combo.why[1]).toContain('se llevó junto 3 veces');
    expect(combo.apply).toMatchObject({ type: 'combo', items: [{ productId: '1', quantity: 1 }, { productId: '2', quantity: 1 }] });
    // margen 33 % → solo 4×3 (25 %) cabe con 8 % que debe quedar.
    expect(c.proposals.find((o) => o.kind === 'nxm')!.title).toContain('4×3');
  });

  it('lo que se aplica pasa las validaciones de siempre', () => {
    for (const c of plan.candidates) {
      const p = products.find((x) => x.id === c.productId)!;
      for (const o of c.proposals) {
        if (o.apply.type === 'mayor') expect('tiers' in cleanTiers([o.apply.tier], p.priceCents, p.unit)).toBe(true);
        if (o.apply.type === 'promocion') expect(promotionProblem(o.apply.input, p)).toBeNull();
        if (o.apply.type === 'combo') expect(o.apply.priceCents).toBeLessThan(p.priceCents + fast.priceCents);
      }
    }
    const nf = plan.candidates[0].proposals.find((o) => o.kind === 'nforx')!;
    expect(nf.apply).toMatchObject({ type: 'promocion', input: { from: '2026-12-25', to: '2027-01-07' } });
  });

  it('efecto estimado y texto sin ventas', () => {
    const o = plan.candidates[0].proposals.find((x) => x.kind === 'mayor')!;
    expect(o.effect.perDayAfter).toBeGreaterThan(o.effect.perDayBefore);
    expect(o.effect.coverAfter!).toBeLessThan(o.effect.coverBefore!);
    const d = plan.candidates.find((c) => c.productId === '3')!;
    expect(d.reasons[0]).toContain('sin ventas');
    expect(d.proposals[0].why.at(-1)).toContain('no se puede estimar');
    // sin pares, el combo usa al que más se vende
    expect(d.proposals.find((x) => x.kind === 'combo')!.why[1]).toContain('lo arrastra');
  });

  it('no propone otra promoción si ya hay una vigente; respeta caseUnits', () => {
    const p2 = planOffers(products.map((p) => (p.id === '1' ? { ...p, caseUnits: 6 } : p)), input({ withPromotion: new Set(['1']) }));
    const kinds = p2.candidates[0].proposals.map((o) => o.kind);
    expect(kinds).not.toContain('nforx');
    expect(kinds).not.toContain('nxm');
    expect(p2.candidates[0].proposals.find((o) => o.kind === 'mayor')!.title).toContain('Lleva 6');
  });
});

describe('candidatos y config', () => {
  const r = rotations([prod('9', { stock: 10, maxStock: 5 })], [], NOW).get('9')!;
  it('stock máximo y perecibles', () => {
    expect(candidateReasons(prod('9', { stock: 10, maxStock: 5 }), r, DEFAULT_OFFERS)).toContain('pasa su stock máximo (10 de 5)');
    expect(candidateReasons(prod('9', { stock: 0 }), r, DEFAULT_OFFERS)).toBeNull();
    expect(candidateReasons(prod('9', { active: false }), r, DEFAULT_OFFERS)).toBeNull();
    const pr = { ...r, speed: 'normal' as const, coverDays: 20, perDay: 1 };
    expect(candidateReasons(prod('9', { perishable: true, shelfLifeDays: 10 }), pr, DEFAULT_OFFERS)![0]).toContain('perecible');
  });
  it('offerProblem', () => {
    expect(offerProblem(DEFAULT_OFFERS)).toBeNull();
    expect(offerProblem({ ...DEFAULT_OFFERS, maxDiscountPct: 80 })).toContain('descuento');
  });
});
