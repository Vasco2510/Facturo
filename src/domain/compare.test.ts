import { describe, expect, it } from 'vitest';
import { changePct, changeText, periodComparison, periodDays, previousPeriod } from './compare';
import type { SalesReport } from './reports';

const rep = (salesCount: number, netCents: number, margin: number | null): SalesReport =>
  ({
    salesCount,
    netCents,
    margin: { marginCents: margin ?? 0, netWithCostCents: netCents, pct: margin == null ? null : 10, withoutCost: 0, withoutCostNetCents: 0 },
  }) as SalesReport;

describe('comparar con el período anterior', () => {
  it('toma el período del mismo largo que termina el día antes', () => {
    expect(previousPeriod('2026-12-16', '2026-12-16')).toEqual({ from: '2026-12-15', to: '2026-12-15' });
    expect(previousPeriod('2026-12-10', '2026-12-16')).toEqual({ from: '2026-12-03', to: '2026-12-09' });
    expect(previousPeriod('2026-03-01', '2026-03-31')).toEqual({ from: '2026-01-29', to: '2026-02-28' });
    expect(previousPeriod('2027-01-01', '2027-01-02')).toEqual({ from: '2026-12-30', to: '2026-12-31' });
    expect(periodDays('2026-12-10', '2026-12-16')).toBe(7);
  });

  it('calcula el % de cambio de venta, tickets, ticket promedio y ganancia', () => {
    const rows = periodComparison(rep(12, 60000, 9000), rep(10, 40000, null));
    expect(rows.map((r) => [r.key, r.current, r.previous, r.changePct])).toEqual([
      ['ventas', 12, 10, 20],
      ['neto', 60000, 40000, 50],
      ['ticket', 5000, 4000, 25],
      ['ganancia', 9000, null, null],
    ]);
    expect(changePct(5, 0)).toBeNull();
    expect(changePct(1, 3)).toBe(-66.7);
    expect(changePct(-50, -100)).toBe(50);
    expect(periodComparison(rep(0, 0, null), rep(3, 900, 100))[2]).toMatchObject({ current: null, changePct: null });
    expect(changeText(12.5)).toBe('+12.5 %');
    expect(changeText(-3)).toBe('−3 %');
    expect(changeText(0)).toBe('igual');
    expect(changeText(null)).toBe('sin base');
  });
});
