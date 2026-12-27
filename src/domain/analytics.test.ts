import { describe, expect, it } from 'vitest';
import { businessAnalytics, changeLabel, hourRange } from './analytics';
import type { VisitLogItem } from './liveCart';
import type { Product, Sale } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
const line = (productId: string, name: string, unit: number, qty: number, cost?: number) => ({
  productId, barcode: productId, name, unitPriceCents: unit, quantity: qty, lineTotalCents: unit * qty, ...(cost ? { unitCostCents: cost } : {}),
});
let n = 0;
const sale = (at: string, lines: Sale['lines'], pay: Sale['payments'], extra: Partial<Sale> = {}): Sale => ({
  id: `s${++n}`, number: n, createdAt: at, cashier: 'Ana', customer: null, status: 'completed', lines, subtotalCents: 0, taxCents: 0,
  totalCents: lines.reduce((a, l) => a + l.lineTotalCents, 0), payments: pay, ...extra,
});
const day = (iso: string) => iso.slice(0, 10);
const hour = (iso: string) => Number(iso.slice(11, 13));

describe('bloque 261: análisis de datos del negocio', () => {
  const products = [
    prod('cerveza', 'Cerveza Pilsen 630 ml', { costCents: 500, stock: 40 }),
    prod('pan', 'Pan', { costCents: 15, stock: 0 }),
    prod('vino', 'Vino Tabernero', { costCents: 1800, stock: 6 }),
    prod('atun', 'Atún Florida', { stock: 10 }),
    prod('viejo', 'Producto apagado', { stock: 5, active: false }),
  ];
  const sales: Sale[] = [
    // Periodo anterior (30 días antes): 1 venta de 10 soles.
    sale('2026-11-20T19:10:00Z', [line('cerveza', 'Cerveza', 1000, 1, 500)], [{ method: 'efectivo', amountCents: 1000 }]),
    // Periodo actual (2026-11-28 … 2026-12-27).
    sale('2026-12-20T19:10:00Z', [line('cerveza', 'Cerveza', 700, 3, 500), line('pan', 'Pan', 20, 10, 15)], [{ method: 'yape', amountCents: 2300 }]),
    sale('2026-12-26T19:40:00Z', [line('cerveza', 'Cerveza', 700, 2, 500)], [{ method: 'efectivo', amountCents: 1000, receivedCents: 2000, changeCents: 600 }, { method: 'yape', amountCents: 400 }]),
    sale('2026-12-27T08:05:00Z', [line('pan', 'Pan', 20, 5, 15)], [{ method: 'efectivo', amountCents: 100 }]),
    sale('2026-12-27T08:30:00Z', [line('cerveza', 'Cerveza', 700, 9, 500)], [{ method: 'efectivo', amountCents: 6300 }], { status: 'voided' }),
  ];
  const visits: VisitLogItem[] = [
    { cartId: 'c1', device: 'd1', brand: 'Samsung', model: 'SM-A155M', os: 'Android 13', browser: 'Chrome', firstAt: Date.parse('2026-12-26T19:35:00Z'), lastAt: Date.parse('2026-12-26T19:36:00Z'), count: 2 },
    { cartId: 'c1', device: 'd2', brand: '¿?', model: '¿?', os: 'Android 10', browser: 'Chrome', firstAt: Date.parse('2026-12-26T19:35:00Z'), lastAt: Date.parse('2026-12-26T19:35:00Z'), count: 1 },
    { cartId: 'c0', device: 'd1', brand: 'Samsung', model: 'SM-A155M', os: 'Android 13', browser: 'Chrome', firstAt: 0, lastAt: Date.parse('2026-10-01T10:00:00Z'), count: 1 },
  ];
  const a = businessAnalytics({ sales, products, visits, today: '2026-12-27', dayOf: day, hourOf: hour, now: new Date('2026-12-27T20:00:00Z') });

  it('ventas, número de ventas y ticket promedio contra los 30 días anteriores', () => {
    expect([a.from, a.to]).toEqual(['2026-11-28', '2026-12-27']);
    expect(a.sales).toEqual({ value: 3800, previous: 1000, changePct: 280 });
    expect(a.count).toMatchObject({ value: 3, previous: 1 });
    expect(a.ticket.value).toBe(1267);
    expect(a.perDay).toHaveLength(30);
    expect(a.perDay.filter((d) => d.count).map((d) => [d.day, d.netCents, d.count])).toEqual([
      ['2026-12-20', 2300, 1],
      ['2026-12-26', 1400, 1],
      ['2026-12-27', 100, 1],
    ]);
    expect(changeLabel(a.sales)).toBe('sube 280 % vs. los 30 días anteriores');
    expect(changeLabel({ value: 5, previous: 0, changePct: null })).toBe('sin datos del periodo anterior');
  });

  it('ganancia bruta y los productos que más dejan', () => {
    // Cerveza: 5 × (700 − 500) = 1000; pan: 15 × (20 − 15) = 75.
    expect(a.margin).toMatchObject({ cents: 1075, previousCents: 500, coveragePct: 100, withoutCost: 0 });
    expect(a.topProfit.map((p) => [p.name, p.marginCents])).toEqual([['Cerveza Pilsen 630 ml', 1000], ['Pan', 75]]);
  });

  it('horas pico, productos parados, medios de pago y compras vistas en vivo', () => {
    expect(a.topHours[0]).toMatchObject({ hour: 19, count: 2, netCents: 3700 });
    expect(a.peak).toMatchObject({ hour: 19 });
    expect(hourRange(19)).toBe('de 19:00 a 20:00');
    // Vino y atún tienen stock y no se vendieron; el apagado no cuenta. El atún no tiene costo.
    expect(a.stalled.map((s) => [s.productId, s.valueCents])).toEqual([['vino', 10800], ['atun', null]]);
    expect(a.stalledValueCents).toBe(10800);
    // Sin `now`: cuenta hasta el final de hoy (una venta de esta tarde no deja el producto «parado»).
    const late = businessAnalytics({ sales: [sale('2026-12-27T22:30:00Z', [line('vino', 'Vino', 2500, 1, 1800)], [{ method: 'efectivo', amountCents: 2500 }])], products, today: '2026-12-27', dayOf: day, hourOf: hour });
    expect(late.stalled.map((s) => s.productId)).toEqual(['cerveza', 'atun']);
    // Lo anulado no cuenta; el vuelto tampoco (el efectivo cuenta lo aplicado a la venta).
    expect(a.payments.map((p) => [p.method, p.cents, p.sharePct])).toEqual([['yape', 2700, 71.1], ['efectivo', 1100, 28.9]]);
    expect(a.live).toEqual({ carts: 1, devices: 2, brands: [{ brand: 'Otro', count: 1 }, { brand: 'Samsung', count: 1 }], viewedPct: 33.3 });
  });

  it('sin ventas no rompe', () => {
    const empty = businessAnalytics({ sales: [], products: [], today: '2026-12-27', dayOf: day, hourOf: hour });
    expect(empty.sales).toEqual({ value: 0, previous: 0, changePct: null });
    expect(empty.ticket.value).toBe(0);
    expect(empty.peak).toBeNull();
    expect(empty.live.viewedPct).toBeNull();
    expect(changeLabel(empty.sales)).toBe('sin ventas');
  });
});
