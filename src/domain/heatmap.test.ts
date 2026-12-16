import { describe, expect, it } from 'vitest';
import { heatmap } from './heatmap';
import type { Sale, SaleLine } from './types';

const line = (cents: number): SaleLine => ({ productId: 'p', barcode: 'p', name: 'P', unitPriceCents: cents, quantity: 1, lineTotalCents: cents });
let n = 0;
// La hora se lee del texto (hora "local" de la prueba) para no depender de la zona de la máquina.
const s = (at: string, cents: number, extra: Partial<Sale> = {}): Sale => ({
  id: 'h' + ++n, number: n, createdAt: at, cashier: 'Caja', customer: null, lines: [line(cents)], subtotalCents: 0, taxCents: 0, totalCents: cents, payments: [], status: 'completed', ...extra,
});
const dayOf = (iso: string) => iso.slice(0, 10);
const hourOf = (iso: string) => Number(iso.slice(11, 13));

describe('mapa de calor por día y hora', () => {
  // 2026-12-14 es lunes; 2026-12-19 es sábado.
  const sales = [
    s('2026-12-14T09:10:00', 1000),
    s('2026-12-14T09:40:00', 500),
    s('2026-12-19T18:05:00', 4000),
    s('2026-12-19T11:00:00', 800, { returns: [{ id: 'r', at: '2026-12-19T12:00:00', user: 'a', reason: 'x', lines: [{ productId: 'p', name: 'P', quantity: 1, amountCents: 800 }], refundCents: 800, refundMethod: 'efectivo' }] }),
    s('2026-12-15T07:00:00', 9000, { status: 'voided' }),
    s('2026-12-21T10:00:00', 7000),
  ];
  const m = heatmap(sales, '2026-12-14', '2026-12-20', dayOf, hourOf);

  it('cruza día de la semana y hora, sin anuladas ni fuera del período', () => {
    expect(m.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    const lunes = m.rows[0].cells;
    expect(lunes.find((c) => c.hour === 9)).toEqual({ hour: 9, count: 2, netCents: 1500, level: 2 });
    expect(m.rows[5].cells.find((c) => c.hour === 18)).toEqual({ hour: 18, count: 1, netCents: 4000, level: 4 });
    // Venta devuelta por completo: hubo venta (nivel 1) pero el neto es 0.
    expect(m.rows[5].cells.find((c) => c.hour === 11)).toEqual({ hour: 11, count: 1, netCents: 0, level: 1 });
    expect(m.rows[1].cells.every((c) => c.count === 0 && c.level === 0)).toBe(true);
  });

  it('marca la casilla de mayor venta', () => {
    expect(m.peak).toEqual({ weekday: 6, label: 'Sábado', hour: 18, netCents: 4000 });
    expect(m.maxCents).toBe(4000);
  });

  it('sin ventas no hay columnas ni pico', () => {
    const e = heatmap([], '2026-12-14', '2026-12-20', dayOf, hourOf);
    expect(e.hours).toEqual([]);
    expect(e.peak).toBeNull();
  });
});
