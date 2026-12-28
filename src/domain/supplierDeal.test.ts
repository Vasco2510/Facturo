import { describe, expect, it } from 'vitest';
import { bestDealAmount, dealLabel, dealProblem, evaluateDeal, type DealProduct, type SupplierDeal } from './supplierDeal';

const gaseosa: DealProduct = { unitCostCents: 100, priceCents: 150, stock: 0, perDay: 12, caseUnits: 12 };
const tresPorDos: SupplierDeal = { kind: 'gratis', buy: 3, pay: 2 };

describe('¿conviene la promoción del proveedor?', () => {
  it('Conviene: se vende rápido y el ahorro es limpio', () => {
    const r = evaluateDeal(tresPorDos, gaseosa, 1);
    expect(r).toMatchObject({ units: 36, payCents: 2400, normalCents: 3600, savingCents: 1200, daysToSell: 3, unitsAtRisk: 0, holdingCents: 0, netCents: 1200, extraProfitCents: 1200, verdict: 'conviene' });
  });

  it('Con cuidado: ahorra, pero toma más de 30 días venderlo', () => {
    const r = evaluateDeal(tresPorDos, { ...gaseosa, perDay: 1 }, 1);
    // 36 días; la plata parada 29 días de más: 2400 × 29 / 2 / 30 × 2 % = 23.
    expect(r).toMatchObject({ daysToSell: 36, holdingCents: 23, netCents: 1177, verdict: 'cuidado' });
    expect(r.reasons).toEqual(['Toma 36 días venderlo (más de 30).']);
  });

  it('Con cuidado: algo vencería, aunque el ahorro todavía gana', () => {
    // Vida de 25 días a 1.2 por día: caben 30 de 36 → 6 en riesgo (S/ 4.00); el ahorro neto sigue positivo.
    const r = evaluateDeal(tresPorDos, { ...gaseosa, perDay: 1.2, shelfLifeDays: 25 }, 1);
    expect(r.unitsAtRisk).toBe(6);
    expect(r.verdict).toBe('cuidado');
    expect(r.reasons[0]).toBe('Podrían vencer 6 unidades.');
  });

  it('No conviene: vencería más de lo que se ahorra', () => {
    const r = evaluateDeal(tresPorDos, { ...gaseosa, perDay: 1, shelfLifeDays: 10 }, 1);
    expect(r).toMatchObject({ unitsAtRisk: 26, verdict: 'no-conviene' });
    expect(r.netCents).toBeLessThan(0);
    expect(r.reasons).toEqual(['Vencerían 26 unidades: se pierde más de lo que se ahorra.']);
  });

  it('No conviene: no se vende', () => {
    expect(evaluateDeal(tresPorDos, { ...gaseosa, perDay: 0 }, 1)).toMatchObject({ daysToSell: null, verdict: 'no-conviene', reasons: ['No se vende: la plata queda parada.'] });
  });

  it('descuento por volumen: 10 % comprando 20 cajas', () => {
    const deal: SupplierDeal = { kind: 'descuento', pct: 10, minCases: 20 };
    const r = evaluateDeal(deal, { ...gaseosa, perDay: 24 }, 20);
    expect(r).toMatchObject({ units: 240, payCents: 21600, savingCents: 2400, daysToSell: 10, holdingCents: 22, netCents: 2378, verdict: 'conviene' });
    // A 2 por día, 240 unidades son 120 días: todavía ahorra más de lo que cuesta la plata parada, pero con cuidado.
    expect(evaluateDeal(deal, { ...gaseosa, perDay: 2 }, 20).verdict).toBe('cuidado');
  });

  it('la cantidad que sí conviene', () => {
    // A 4 por día: 1 vez = 9 días, 2 = 18, 3 = 27 (conviene, más ahorro), 4 = 36 (pasa de 30).
    expect(bestDealAmount(tresPorDos, { ...gaseosa, perDay: 4 })).toMatchObject({ amount: 3, units: 108, verdict: 'conviene' });
    expect(bestDealAmount(tresPorDos, { ...gaseosa, perDay: 1, shelfLifeDays: 10 })).toBeNull();
    // Descuento: desde las cajas mínimas.
    expect(bestDealAmount({ kind: 'descuento', pct: 10, minCases: 2 }, { ...gaseosa, perDay: 12 })).toMatchObject({ amount: 30, daysToSell: 30 });
  });

  it('valida y describe la promoción', () => {
    expect(dealProblem({ kind: 'gratis', buy: 3, pay: 3 })).toBe('Las cajas que se pagan deben ser menos que las que se llevan');
    expect(dealProblem({ kind: 'descuento', pct: 0, minCases: 5 })).toBe('El descuento va de 1 % a 90 %');
    expect(dealProblem(tresPorDos)).toBeNull();
    expect(dealLabel(tresPorDos)).toBe('3 cajas al precio de 2');
    expect(dealLabel({ kind: 'descuento', pct: 10, minCases: 20 })).toBe('10 % comprando 20 cajas');
  });
});
