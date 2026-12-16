import { describe, expect, it } from 'vitest';
import { reasonKey, reasonsReport, reasonsToCsv } from './reasons';
import type { Sale, SaleReturn } from './types';

let n = 0;
const s = (extra: Partial<Sale>): Sale => ({
  id: 'r' + ++n, number: n, createdAt: '2026-12-10T10:00:00Z', cashier: 'Caja', customer: null, lines: [], subtotalCents: 0, taxCents: 0, totalCents: 1000, payments: [], status: 'completed', ...extra,
});
const ret = (at: string, reason: string, refund: number, lines: [string, string, number, number][]): SaleReturn => ({
  id: 'x' + ++n, at, user: 'a', reason, refundCents: refund, refundMethod: 'efectivo',
  lines: lines.map(([productId, name, quantity, amountCents]) => ({ productId, name, quantity, amountCents })),
});
const dayOf = (iso: string) => iso.slice(0, 10);

describe('devoluciones y anulaciones por motivo', () => {
  const sales = [
    s({ returns: [ret('2026-12-10T12:00:00Z', 'No le gustó', 300, [['pan', 'Pan', 2, 300]]), ret('2026-12-11T09:00:00Z', '  no le GUSTO ', 150, [['pan', 'Pan', 1, 150]])] }),
    s({ returns: [ret('2026-12-12T09:00:00Z', 'Vencido', 500, [['lec', 'Leche', 1, 400], ['pan', 'Pan', 0.5, 100]])] }),
    s({ returns: [ret('2026-11-30T09:00:00Z', 'Vencido', 999, [['lec', 'Leche', 9, 999]])] }),
    s({ status: 'voided', totalCents: 2000, voided: { reason: 'Cobro repetido', user: 'a', at: '2026-12-11T10:00:00Z' } }),
    s({ status: 'voided', totalCents: 700, voided: { reason: 'cobro  repetido', user: 'a', at: '2026-12-12T10:00:00Z' } }),
    s({ status: 'voided', totalCents: 100, voided: { reason: '', user: 'a', at: '2026-12-20T10:00:00Z' } }),
  ];
  const r = reasonsReport(sales, '2026-12-10', '2026-12-12', dayOf);

  it('agrupa motivos sin separar por mayúsculas, tildes ni espacios', () => {
    expect(reasonKey('  No  le GUSTÓ ')).toBe('no le gusto');
    expect(r.reasons).toEqual([
      { kind: 'anulacion', reason: 'cobro repetido', count: 2, amountCents: 2700 },
      { kind: 'devolucion', reason: 'no le GUSTO', count: 2, amountCents: 450 },
      { kind: 'devolucion', reason: 'Vencido', count: 1, amountCents: 500 },
    ]);
    expect(r.returns).toEqual({ count: 3, amountCents: 950 });
    expect(r.voids).toEqual({ count: 2, amountCents: 2700 });
  });

  it('lista los productos más devueltos', () => {
    expect(r.products).toEqual([
      { productId: 'pan', name: 'Pan', quantity: 3.5, times: 3, amountCents: 550 },
      { productId: 'lec', name: 'Leche', quantity: 1, times: 1, amountCents: 400 },
    ]);
  });

  it('exporta a CSV y pone "Sin motivo" a lo vacío', () => {
    expect(reasonsToCsv(r).replace(/^﻿/, '').split('\r\n')[1]).toBe('Anulación;cobro repetido;2;27.00');
    expect(reasonsReport(sales, '2026-12-20', '2026-12-20', dayOf).reasons[0].reason).toBe('Sin motivo');
  });
});
