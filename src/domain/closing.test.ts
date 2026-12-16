import { describe, expect, it } from 'vitest';
import { dailySummary } from './closing';
import type { Sale } from './types';

const day = (iso: string) => iso.slice(0, 10);
const sale = (over: Partial<Sale>): Sale => ({
  id: 's', number: 1, createdAt: '2026-12-16T10:00:00Z', cashier: 'Ana', customer: null, lines: [],
  subtotalCents: 0, taxCents: 0, totalCents: 1000, payments: [{ method: 'efectivo', amountCents: 1000, receivedCents: 2000, changeCents: 1000 }], status: 'completed', ...over,
});

describe('cierre de caja', () => {
  const sales: Sale[] = [
    sale({ id: 'a' }),
    sale({ id: 'b', cashier: 'Luis', totalCents: 3000, payments: [{ method: 'efectivo', amountCents: 1000 }, { method: 'yape', amountCents: 2000 }] }),
    sale({ id: 'c', totalCents: 500, status: 'voided', payments: [{ method: 'tarjeta', amountCents: 500 }] }),
    sale({ id: 'd', createdAt: '2026-12-15T23:00:00Z', totalCents: 9999 }),
    sale({
      id: 'e', createdAt: '2026-12-15T12:00:00Z', totalCents: 800,
      returns: [{ id: 'r', at: '2026-12-16T09:00:00Z', user: 'Admin', reason: 'x', lines: [], refundCents: 300, refundMethod: 'efectivo' }],
    }),
  ];
  const r = dailySummary(sales, '2026-12-16', day);

  it('cuenta solo las vigentes del día y deja las anuladas aparte', () => {
    expect(r.count).toBe(2);
    expect(r.grossCents).toBe(4000);
    expect(r.voided).toEqual({ count: 1, totalCents: 500 });
  });
  it('efectivo esperado: monto aplicado (sin vuelto) menos reembolsos en efectivo del día', () => {
    expect(r.expectedCashCents).toBe(1000 + 1000 - 300);
    expect(r.refundsCents).toBe(300);
    expect(r.netCents).toBe(3700);
  });
  it('totales por medio y por cajero', () => {
    expect(r.byMethod).toEqual([
      { method: 'efectivo', inCents: 2000, refundCents: 300, netCents: 1700 },
      { method: 'yape', inCents: 2000, refundCents: 0, netCents: 2000 },
    ]);
    expect(r.byCashier).toEqual([{ cashier: 'Luis', count: 1, totalCents: 3000 }, { cashier: 'Ana', count: 1, totalCents: 1000 }]);
  });
  it('día sin ventas', () => {
    expect(dailySummary([], '2026-12-16', day)).toMatchObject({ count: 0, grossCents: 0, expectedCashCents: 0, byMethod: [] });
  });
});

describe('cierre con fiado (bloque 60)', () => {
  const day2 = (iso: string) => iso.slice(0, 10);
  const ana = { docType: 'DNI' as const, docNumber: '12345678', name: 'Ana' };
  const sales: Sale[] = [
    sale({ id: 'f1', customer: ana, totalCents: 2000, payments: [{ method: 'efectivo', amountCents: 500 }, { method: 'fiado', amountCents: 1500 }],
      returns: [{ id: 'r', at: '2026-12-16T11:00:00Z', user: 'Admin', reason: 'x', lines: [], refundCents: 400, refundMethod: 'fiado' }] }),
  ];
  const pay = (id: string, at: string, method: 'efectivo' | 'yape', amountCents: number) => ({ id, docType: 'DNI' as const, docNumber: '12345678', at, amountCents, method, user: 'Ana' });
  const payments = [pay('p1', '2026-12-16T12:00:00Z', 'efectivo', 300), pay('p2', '2026-12-16T13:00:00Z', 'yape', 200), pay('p3', '2026-12-15T13:00:00Z', 'efectivo', 999)];
  const r = dailySummary(sales, '2026-12-16', day2, payments);

  it('separa lo fiado de lo cobrado y suma los abonos del día', () => {
    expect(r.credit).toEqual({ soldCents: 1100, paidCents: 500, paidCount: 2, paidByMethod: [{ method: 'efectivo', cents: 300 }, { method: 'yape', cents: 200 }] });
    // Efectivo de la venta + abono en efectivo de ese día (el del 15 no cuenta).
    expect(r.expectedCashCents).toBe(800);
    expect(r.byMethod.find((m) => m.method === 'fiado')).toMatchObject({ inCents: 1500, refundCents: 400, netCents: 1100 });
  });

  it('sin fiado ni abonos queda en cero', () => {
    expect(dailySummary([], '2026-12-16', day2).credit).toEqual({ soldCents: 0, paidCents: 0, paidCount: 0, paidByMethod: [] });
  });
});

describe('entradas y salidas de efectivo en el cierre (bloque 65)', () => {
  const day2 = (iso: string) => iso.slice(0, 10);
  const mv = (id: string, at: string, direction: 'in' | 'out', amountCents: number) => ({ id, at, shiftId: 's', direction, amountCents, reason: 'x', user: 'Ana' });
  it('suma las entradas y resta las salidas del día', () => {
    const sales: Sale[] = [sale({ id: 'a', totalCents: 2000, payments: [{ method: 'efectivo', amountCents: 2000 }] })];
    const r = dailySummary(sales, '2026-12-16', day2, [], [mv('m1', '2026-12-16T12:00:00Z', 'out', 500), mv('m2', '2026-12-16T13:00:00Z', 'in', 100), mv('m3', '2026-12-15T13:00:00Z', 'out', 999)]);
    expect(r.cashMoves).toEqual({ inCents: 100, outCents: 500, count: 2 });
    expect(r.expectedCashCents).toBe(1600);
  });
});
