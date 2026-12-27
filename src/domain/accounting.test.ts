import { describe, expect, it } from 'vitest';
import { ACCOUNTING_HEADER, accountingSummary, accountingToCsv, monthLabel, recentMonths, shiftMonth } from './accounting';
import { splitIGV } from './money';
import type { Payment, Sale } from './types';

const day = (iso: string) => iso.slice(0, 10);
const sale = (n: number, at: string, total: number, payments: Payment[], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: at, cashier: 'Ana', customer: null, status: 'completed', lines: [],
  totalCents: total, ...splitIGV(total), payments, ...extra,
});

describe('resumen para el contador', () => {
  const sales: Sale[] = [
    sale(1, '2026-11-30T20:00:00Z', 1000, [{ method: 'efectivo', amountCents: 1000 }], {
      // Devolución de una venta de noviembre hecha en diciembre: cuenta en diciembre.
      returns: [{ id: 'r1', at: '2026-12-02T10:00:00Z', user: 'Admin', reason: 'roto', refundMethod: 'efectivo', refundCents: 236, lines: [] }],
    }),
    sale(2, '2026-12-01T09:00:00Z', 1180, [{ method: 'efectivo', amountCents: 1180, receivedCents: 2000, changeCents: 820 }]),
    sale(3, '2026-12-01T10:00:00Z', 2500, [{ method: 'yape', amountCents: 1500, reference: '1' }, { method: 'tarjeta', amountCents: 1000 }]),
    sale(4, '2026-12-01T11:00:00Z', 999, [{ method: 'plin', amountCents: 999 }], { status: 'voided' }),
    sale(5, '2026-12-02T09:00:00Z', 333, [{ method: 'efectivo', amountCents: 333 }], {
      returns: [{ id: 'r2', at: '2026-12-02T12:00:00Z', user: 'Admin', reason: 'x', refundMethod: 'efectivo', refundCents: 100, lines: [] }],
    }),
    sale(6, '2027-01-01T09:00:00Z', 500, [{ method: 'efectivo', amountCents: 500 }]),
  ];
  const s = accountingSummary(sales, '2026-12', day);

  it('una fila por día con movimiento y base + IGV = total', () => {
    expect(s.days.map((d) => d.day)).toEqual(['2026-12-01', '2026-12-02']);
    for (const d of [...s.days, s.total]) expect(d.baseCents + d.igvCents).toBe(d.totalCents);
    const [d1, d2] = s.days;
    expect([d1.salesCount, d1.totalCents, d1.voidedCount, d1.voidedCents]).toEqual([2, 3680, 1, 999]);
    expect([d1.baseCents, d1.igvCents]).toEqual([1000 + 2119, 180 + 381]);
    expect(d1.byMethod).toEqual({ efectivo: 1180, tarjeta: 1000, yape: 1500, plin: 0, fiado: 0, transferencia: 0 });
    expect([d2.salesCount, d2.refundsCount, d2.refundsCents]).toEqual([1, 2, 336]);
  });

  it('las devoluciones restan, con su IGV, el día en que se hicieron', () => {
    const d2 = s.days[1];
    expect(d2.refundBaseCents + d2.refundIgvCents).toBe(336);
    expect([d2.refundBaseCents, d2.refundIgvCents]).toEqual([200 + 85, 36 + 15]);
    expect(d2.netCents).toBe(333 - 336);
    expect(s.total.netCents).toBe(3680 + 333 - 336);
    expect(s.total.salesCount).toBe(3);
    expect(s.total.byMethod.efectivo).toBe(1180 + 333);
  });

  it('una devolución de una venta anulada no cuenta y otro mes no se mezcla', () => {
    const voidedWithReturn = sale(7, '2026-12-03T09:00:00Z', 500, [], {
      status: 'voided',
      returns: [{ id: 'r3', at: '2026-12-03T10:00:00Z', user: 'Admin', reason: 'x', refundMethod: 'efectivo', refundCents: 500, lines: [] }],
    });
    const t = accountingSummary([voidedWithReturn], '2026-12', day).total;
    expect([t.voidedCount, t.refundsCount]).toEqual([1, 0]);
    expect(accountingSummary(sales, '2026-10', day).days).toEqual([]);
    expect(accountingSummary(sales, '2026-11', day).total.totalCents).toBe(1000);
  });

  it('exporta CSV con la fila TOTAL', () => {
    const csv = accountingToCsv(s).replace(/^﻿/, '').trim().split('\r\n');
    expect(csv[0]).toBe(ACCOUNTING_HEADER.join(';'));
    expect(csv).toHaveLength(4);
    expect(csv[1].startsWith('2026-12-01;2;31.19;5.61;36.80;1;9.99;0;0.00;0.00;0.00;36.80;11.80;10.00;15.00;0.00;0.00')).toBe(true);
    expect(csv[3].startsWith('TOTAL;3;')).toBe(true);
  });

  it('mueve meses', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('meses en español (bloque 212)', () => {
  it('nombra el mes sin depender del idioma del equipo', () => {
    expect(monthLabel('2026-12')).toBe('diciembre 2026');
    expect(monthLabel('2027-09')).toBe('setiembre 2027');
  });
  it('lista los últimos meses del más nuevo al más viejo, cruzando el año', () => {
    expect(recentMonths('2027-02', 4)).toEqual(['2027-02', '2027-01', '2026-12', '2026-11']);
    expect(recentMonths('2026-12')).toHaveLength(24);
  });
});
