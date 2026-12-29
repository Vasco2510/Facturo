import { describe, expect, it } from 'vitest';
import { creditAccounts, creditStatement, creditToCsv, debtAgeDays, oldestUnpaid, type CreditPayment } from './credit';
import type { Sale } from './types';

const ana = { docType: 'DNI' as const, docNumber: '12345678', name: 'Ana' };
const sale = (id: string, createdAt: string, fiado: number, over: Partial<Sale> = {}): Sale => ({
  id, number: 1, createdAt, cashier: 'c', customer: ana, lines: [], subtotalCents: 0, taxCents: 0, totalCents: fiado,
  payments: [{ method: 'fiado', amountCents: fiado }], status: 'completed', ...over,
});
const pay = (at: string, amountCents: number): CreditPayment => ({ id: at, docType: 'DNI', docNumber: '12345678', at, amountCents, method: 'efectivo', user: 'c' });
const day = (iso: string) => iso.slice(0, 10);

describe('antigüedad de lo fiado (bloque 61)', () => {
  const sales = [sale('a', '2026-10-01T10:00:00Z', 1000), sale('b', '2026-11-01T10:00:00Z', 500), sale('c', '2026-12-01T10:00:00Z', 700)];

  it('los abonos pagan primero lo más antiguo', () => {
    expect(oldestUnpaid(sales, []).get('DNI:12345678')).toBe('2026-10-01T10:00:00Z');
    expect(oldestUnpaid(sales, [pay('2026-12-02T00:00:00Z', 999)]).get('DNI:12345678')).toBe('2026-10-01T10:00:00Z');
    expect(oldestUnpaid(sales, [pay('2026-12-02T00:00:00Z', 1000)]).get('DNI:12345678')).toBe('2026-11-01T10:00:00Z');
    expect(oldestUnpaid(sales, [pay('2026-12-02T00:00:00Z', 1200), pay('2026-12-03T00:00:00Z', 300)]).get('DNI:12345678')).toBe('2026-12-01T10:00:00Z');
    expect(oldestUnpaid(sales, [pay('2026-12-02T00:00:00Z', 2200)]).has('DNI:12345678')).toBe(false);
  });

  it('anuladas y lo devuelto a fiado no cuentan', () => {
    const s = [
      sale('a', '2026-10-01T10:00:00Z', 1000, { status: 'voided' }),
      sale('b', '2026-11-01T10:00:00Z', 500, { returns: [{ id: 'r', at: '2026-11-02T00:00:00Z', user: 'x', reason: 'x', lines: [], refundCents: 500, refundMethod: 'fiado' }] }),
      sale('c', '2026-12-01T10:00:00Z', 700),
    ];
    expect(oldestUnpaid(s, []).get('DNI:12345678')).toBe('2026-12-01T10:00:00Z');
  });

  it('días y CSV con la antigüedad', () => {
    const [acc] = creditAccounts(sales, [pay('2026-12-02T00:00:00Z', 1000)], []);
    expect(acc.oldestUnpaidAt).toBe('2026-11-01T10:00:00Z');
    expect(debtAgeDays(acc, '2026-12-16', day)).toBe(45);
    expect(creditToCsv([acc], '2026-12-16').split('\r\n')[1].split(';').at(-1)).toBe('45');
    const [paidUp] = creditAccounts(sales, [pay('2026-12-02T00:00:00Z', 2200)], []);
    expect([paidUp.balanceCents, paidUp.oldestUnpaidAt, debtAgeDays(paidUp, '2026-12-16', day)]).toEqual([0, undefined, null]);
  });
});

describe('estado de cuenta con marcas de tiempo iguales (bloque 178)', () => {
  it('en el mismo instante: primero la venta, luego el abono y al final la devolución, en cualquier orden de entrada', () => {
    const at = '2026-12-01T10:00:00.000Z';
    const s = sale('a', at, 2000, { returns: [{ id: 'r', at, user: 'x', reason: 'x', lines: [], refundCents: 1000, refundMethod: 'fiado' }] });
    const ab = pay(at, 500);
    const st = creditStatement([s], [ab], { docType: 'DNI', docNumber: '12345678' });
    expect(st.map((e) => [e.kind, e.balanceCents])).toEqual([['venta', 2000], ['abono', 1500], ['devolucion', 500]]);
  });
});
