import { describe, expect, it } from 'vitest';
import type { CustomerSummary } from './customers';
import { lapsedCustomers, lapsedDaysProblem, lapsedToCsv } from './lapsedCustomers';

const row = (doc: string, salesCount: number, spentCents: number, lastAt: string | null, name?: string): CustomerSummary => ({
  customer: { docType: 'DNI', docNumber: doc, ...(name ? { name } : {}) }, salesCount, voidedCount: 0, spentCents, lastAt,
});
const dayOf = (iso: string) => iso.slice(0, 10);

describe('clientes que dejaron de venir', () => {
  const rows = [
    row('11111111', 5, 9000, '2026-11-15T10:00:00Z', 'Ana'), // 31 días
    row('22222222', 3, 2000, '2026-11-16T10:00:00Z'), // 30 días: justo en el corte, no cuenta
    row('33333333', 1, 50000, '2026-01-01T10:00:00Z'), // una sola compra
    row('44444444', 2, 9000, '2026-10-01T10:00:00Z', '=Raro'), // 76 días
    row('55555555', 4, 100, '2026-12-15T10:00:00Z'),
    row('66666666', 0, 0, null),
  ];
  it('lista quienes vinieron 2 o más veces y no vuelven hace más de N días, por gasto', () => {
    const r = lapsedCustomers(rows, '2026-12-16', 30, dayOf);
    expect(r.map((x) => [x.customer.docNumber, x.daysAway])).toEqual([
      ['11111111', 31],
      ['44444444', 76],
    ]);
    expect(lapsedCustomers(rows, '2026-12-16', 29, dayOf).map((x) => x.customer.docNumber)).toContain('22222222');
  });
  it('valida los días', () => {
    expect(lapsedDaysProblem(30)).toBeNull();
    expect(lapsedDaysProblem(3)).toMatch(/7 y 365/);
    expect(lapsedDaysProblem(1.5)).toMatch(/7 y 365/);
  });
  it('exporta a CSV', () => {
    const csv = lapsedToCsv(lapsedCustomers(rows, '2026-12-16', 30, dayOf), dayOf);
    expect(csv.replace(/^﻿/, '').trimEnd().split('\r\n')).toEqual([
      'doc_tipo;doc_numero;nombre;compras;gastado;ultima_compra;dias_sin_venir',
      'DNI;11111111;Ana;5;90.00;2026-11-15;31',
      "DNI;44444444;'=Raro;2;90.00;2026-10-01;76",
    ]);
  });
});
