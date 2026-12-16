import { describe, expect, it } from 'vitest';
import { goalHistory } from './goalHistory';
import type { Sale } from './types';

let n = 0;
const s = (day: string, cents: number, extra: Partial<Sale> = {}): Sale => ({
  id: 'g' + ++n, number: n, createdAt: `${day}T15:00:00Z`, cashier: 'Caja', customer: null, lines: [], subtotalCents: 0, taxCents: 0, totalCents: cents,
  payments: [{ method: 'efectivo', amountCents: cents }], status: 'completed', ...extra,
});
const dayOf = (iso: string) => iso.slice(0, 10);

describe('historial de la meta diaria', () => {
  const sales = [
    s('2026-12-10', 12000),
    s('2026-12-11', 6000),
    s('2026-12-11', 4000),
    // el 12 no hubo ventas
    s('2026-12-13', 15000),
    s('2026-12-14', 9000, { status: 'voided' }),
    s('2026-12-14', 10000),
    s('2026-12-15', 9999),
  ];
  it('compara cada día con la meta y cuenta rachas', () => {
    const h = goalHistory(sales, '2026-12-10', '2026-12-14', 10000, dayOf)!;
    expect(h.days.map((d) => `${d.day}:${d.netCents}:${d.pct}:${d.reached ? 'si' : 'no'}`)).toEqual([
      '2026-12-14:10000:100:si',
      '2026-12-13:15000:150:si',
      '2026-12-12:0:0:no',
      '2026-12-11:10000:100:si',
      '2026-12-10:12000:120:si',
    ]);
    expect(h.reachedCount).toBe(4);
    expect(h.bestStreak).toBe(2);
    expect(h.currentStreak).toBe(2);
  });
  it('la racha actual se corta si el último día no llegó', () => {
    const h = goalHistory(sales, '2026-12-13', '2026-12-15', 10000, dayOf)!;
    expect([h.reachedCount, h.bestStreak, h.currentStreak]).toEqual([2, 2, 0]);
  });
  it('sin meta o con fechas al revés no hay historial', () => {
    expect(goalHistory(sales, '2026-12-10', '2026-12-14', null, dayOf)).toBeNull();
    expect(goalHistory(sales, '2026-12-14', '2026-12-10', 10000, dayOf)).toBeNull();
  });
});
