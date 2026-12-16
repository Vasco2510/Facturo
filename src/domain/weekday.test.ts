import { describe, expect, it } from 'vitest';
import { salesReport } from './reports';
import { weekdayCounts, weekdayOf, weekdayReport } from './weekday';
import type { Sale } from './types';

const sale = (n: number, day: string, cents: number, extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: `${day}T12:00:00Z`, cashier: 'Ana', customer: null, status: 'completed',
  lines: [{ productId: 'a', barcode: 'a', name: 'a', unitPriceCents: cents, quantity: 1, lineTotalCents: cents }],
  subtotalCents: 0, taxCents: 0, totalCents: cents, payments: [], ...extra,
});
const day = (iso: string) => iso.slice(0, 10);

describe('ventas por día de la semana', () => {
  it('sabe qué día es y cuántos hay en el período', () => {
    expect(weekdayOf('2026-12-14')).toBe(1); // lunes
    expect(weekdayOf('2026-12-20')).toBe(7); // domingo
    expect(weekdayCounts('2026-12-14', '2026-12-20')).toEqual([1, 1, 1, 1, 1, 1, 1]);
    // Del miércoles 2 al martes 15 de diciembre (14 días) y uno más: el miércoles sale 3 veces.
    expect(weekdayCounts('2026-12-02', '2026-12-16')).toEqual([2, 2, 3, 2, 2, 2, 2]);
    expect(weekdayCounts('2026-12-16', '2026-12-16')).toEqual([0, 0, 1, 0, 0, 0, 0]);
  });

  const sales = [
    sale(1, '2026-12-14', 1000), // lunes
    sale(2, '2026-12-14', 500, { returns: [{ id: 'r', at: '2026-12-15T10:00:00Z', reason: 'x', refundMethod: 'efectivo', refundCents: 200, user: 'Ana', lines: [{ productId: 'a', name: 'a', quantity: 1, amountCents: 200 }] }] }),
    sale(3, '2026-12-19', 3000), // sábado
    sale(4, '2026-12-19', 900, { status: 'voided' }),
    sale(5, '2026-12-21', 700), // lunes de la semana siguiente
    sale(6, '2026-12-13', 9999), // domingo fuera del rango
  ];

  it('suma por día en orden de lunes a domingo y cuadra con el reporte', () => {
    const r = weekdayReport(sales, '2026-12-14', '2026-12-21', day);
    expect(r.map((x) => x.label)).toEqual(['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']);
    expect(r[0]).toMatchObject({ days: 2, salesCount: 3, netCents: 2000, averageTicketCents: 667, perDayCents: 1000, best: false });
    expect(r[5]).toMatchObject({ days: 1, salesCount: 1, netCents: 3000, perDayCents: 3000, best: true });
    expect(r[1]).toMatchObject({ salesCount: 0, netCents: 0, averageTicketCents: null, perDayCents: 0 });
    const total = salesReport(sales, [], '2026-12-14', '2026-12-21', day, () => 0);
    expect(r.reduce((a, x) => a + x.netCents, 0)).toBe(total.netCents);
    expect(r.reduce((a, x) => a + x.salesCount, 0)).toBe(total.salesCount);
  });

  it('el mejor día va por promedio por día, y sin ventas no hay mejor día', () => {
    // Lunes: 2 días con 2000 en total = 1000 por día; jueves: 1 día con 1500 → gana el jueves aunque vendió menos en total.
    const r = weekdayReport([...sales.slice(0, 2), sale(7, '2026-12-17', 1500), sale(8, '2026-12-21', 700)], '2026-12-14', '2026-12-21', day);
    expect(r.filter((x) => x.best).map((x) => x.label)).toEqual(['Jueves']);
    expect(weekdayReport([], '2026-12-14', '2026-12-21', day).some((x) => x.best)).toBe(false);
  });
});
