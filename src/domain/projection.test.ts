import { describe, expect, it } from 'vitest';
import { projectSales, runningOut, weekdayFactors } from './projection';
import type { Product, Sale } from './types';
import { addDays } from './velocity';

const prod = (id: string, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name: id, priceCents: 300, costCents: 200, stock: 10, unit: 'und', active: true, minStock: 0, ...extra });
let n = 0;
const sale = (day: string, lines: [string, number][], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + ++n, number: n, createdAt: `${day}T15:00:00Z`, cashier: 'Ana', customer: null, status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [],
  lines: lines.map(([productId, quantity]) => ({ productId, barcode: productId, name: productId, unitPriceCents: 300, quantity, lineTotalCents: 300 * quantity })),
  ...extra,
});
const day = (iso: string) => iso.slice(0, 10);
const TODAY = '2026-12-28'; // lunes
/** Una venta por día de `from` a `to` (incluidos) con las líneas que dé `lines(día)`. */
function daily(from: string, to: string, lines: (d: string) => [string, number][]): Sale[] {
  const out: Sale[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const l = lines(d).filter(([, q]) => q > 0);
    if (l.length) out.push(sale(d, l));
  }
  return out;
}

describe('proyecciones', () => {
  it('venta pareja de 4 semanas: 2 por día, semana 14, mes 60, stock para 5 días, confianza alta', () => {
    const sales = daily(addDays(TODAY, -28), addDays(TODAY, -1), () => [['leche', 2]]);
    const p = projectSales({ sales, products: [prod('leche')], today: TODAY, dayOf: day });
    expect(p.weeks).toBe(4);
    expect(p.weekdayFactor).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(p.byProduct.get('leche')).toMatchObject({
      perDay: 2, today: 2, week: 14, month: 60, daysToStockout: 5, stockoutOn: '2027-01-02', confidence: 'alta',
      profit: { day: 200, week: 1400, month: 6000 },
    });
  });

  it('lo reciente pesa más: semana pasada 14, la anterior 0 → (14×2 + 0×1) / 3 / 7', () => {
    const sales = [...daily(addDays(TODAY, -7), addDays(TODAY, -1), () => [['pan', 2]]), sale(addDays(TODAY, -14), [['otro', 1]])];
    const p = projectSales({ sales, products: [prod('pan')], today: TODAY, dayOf: day });
    expect(p.weeks).toBe(2);
    expect(p.confidence).toBe('media');
    expect(p.byProduct.get('pan')?.perDay).toBe(1.333);
    // Al revés (vendía antes y ya no) la proyección baja a la mitad.
    const old = [...daily(addDays(TODAY, -14), addDays(TODAY, -8), () => [['pan', 2]]), sale(addDays(TODAY, -1), [['otro', 1]])];
    expect(projectSales({ sales: old, products: [prod('pan')], today: TODAY, dayOf: day }).byProduct.get('pan')?.perDay).toBe(0.667);
  });

  it('ajusta por día de la semana con el índice de la tienda', () => {
    // Los sábados se vende el triple: el sábado queda en el tope 1.5 y la semana sigue sumando 7.
    const sales = daily(addDays(TODAY, -28), addDays(TODAY, -1), (d) => [['gaseosa', new Date(`${d}T00:00:00Z`).getUTCDay() === 6 ? 6 : 2]]);
    const p = projectSales({ sales, products: [prod('gaseosa', { stock: 100 })], today: '2027-01-02', dayOf: day }); // sábado
    const f = p.weekdayFactor;
    expect(f[6]).toBeGreaterThan(1.3);
    expect(f[1]).toBeLessThan(1);
    expect(Math.round(f.reduce((a, b) => a + b, 0) * 100) / 100).toBe(7);
    const g = p.byProduct.get('gaseosa')!;
    expect(g.today).toBeGreaterThan(g.perDay);
    expect(weekdayFactors(new Map([['2026-12-28', 5]]))).toEqual([1, 1, 1, 1, 1, 1, 1]); // faltan días: sin ajuste
  });

  it('poco historial: con 3 días usa el promedio simple y lo marca', () => {
    const sales = daily(addDays(TODAY, -3), addDays(TODAY, -1), () => [['yogurt', 3]]);
    const p = projectSales({ sales, products: [prod('yogurt')], today: TODAY, dayOf: day });
    expect([p.weeks, p.confidence]).toEqual([0, 'poco-historial']);
    expect(p.byProduct.get('yogurt')).toMatchObject({ perDay: 3, week: 21, confidence: 'poco-historial' });
    expect(projectSales({ sales: [], products: [prod('yogurt')], today: TODAY, dayOf: day }).byProduct.get('yogurt')).toMatchObject({ perDay: 0, daysToStockout: null });
  });

  it('anuladas fuera, devoluciones restadas, combos a sus partes; ganancia solo con costo', () => {
    const from = addDays(TODAY, -7);
    const sales = [
      ...daily(from, addDays(TODAY, -1), () => [['arroz', 1]]),
      sale(addDays(TODAY, -2), [['arroz', 50]], { status: 'voided' }),
      sale(addDays(TODAY, -2), [['arroz', 7]], { returns: [{ id: 'r', at: `${addDays(TODAY, -2)}T16:00:00Z`, reason: 'x', refundMethod: 'efectivo', refundCents: 0, user: 'A', lines: [{ productId: 'arroz', name: 'arroz', quantity: 7, amountCents: 0 }] }] }),
      { ...sale(addDays(TODAY, -3), [['pack', 7]]), lines: [{ productId: 'pack', barcode: 'pack', name: 'pack', unitPriceCents: 500, quantity: 7, lineTotalCents: 3500, combo: [{ productId: 'arroz', quantity: 1 }] }] } as Sale,
    ];
    const p = projectSales({ sales, products: [prod('arroz', { stock: 0 }), prod('sincosto', { costCents: undefined })], today: TODAY, dayOf: day });
    expect(p.byProduct.get('arroz')).toMatchObject({ perDay: 2, daysToStockout: 0, stockoutOn: TODAY });
    expect(p.byProduct.get('sincosto')?.profit).toBeNull();
    expect(p.profit.week).toBe(1400);
  });

  it('lista lo que se acaba primero', () => {
    const sales = daily(addDays(TODAY, -14), addDays(TODAY, -1), () => [['a', 1], ['b', 4], ['c', 1]]);
    const p = projectSales({ sales, products: [prod('a', { stock: 100 }), prod('b', { stock: 8 }), prod('c', { stock: 3 }), prod('d')], today: TODAY, dayOf: day });
    expect(runningOut(p, 14).map((x) => [x.productId, x.daysToStockout])).toEqual([['b', 2], ['c', 3]]);
  });
});
