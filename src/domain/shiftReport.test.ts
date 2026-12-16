import { describe, expect, it } from 'vitest';
import { shiftReport, shiftsToCsv } from './shiftReport';
import type { CashShift } from './shifts';

const sh = (id: string, by: string, closedAt: string | null, diff = 0, note?: string): CashShift => ({
  id, openedAt: '2026-12-01T08:00:00Z', openedBy: by, openingFloatCents: 5000,
  ...(closedAt ? { closed: { at: closedAt, by: 'Admin', countedCents: 10000 + diff, expectedCents: 10000, differenceCents: diff, salesCount: 3, ...(note ? { note } : {}) } } : {}),
});
const dayOf = (iso: string) => iso.slice(0, 10);

describe('turnos y diferencias de caja', () => {
  const shifts = [
    sh('1', 'Ana', '2026-12-10T20:00:00Z', -500),
    sh('2', 'Ana', '2026-12-11T20:00:00Z', 200),
    sh('3', 'Luis', '2026-12-11T21:00:00Z', 0),
    sh('4', 'Luis', '2026-12-12T20:00:00Z', -150, 'faltó; vuelto'),
    sh('5', 'Ana', null),
    sh('6', 'Ana', '2026-12-20T20:00:00Z', -9999),
  ];
  const r = shiftReport(shifts, '2026-12-10', '2026-12-12', dayOf);
  it('suma faltantes y sobrantes por cajero, solo turnos cerrados del período', () => {
    expect(r.shifts.map((s) => s.id)).toEqual(['4', '3', '2', '1']);
    expect(r.byCashier).toEqual([
      { cashier: 'Ana', shifts: 2, exact: 0, shortCents: 500, overCents: 200, netCents: -300 },
      { cashier: 'Luis', shifts: 2, exact: 1, shortCents: 150, overCents: 0, netCents: -150 },
    ]);
    expect(r.total).toEqual({ shifts: 4, exact: 1, shortCents: 650, overCents: 200, netCents: -450 });
  });
  it('exporta a CSV con la diferencia como número', () => {
    const lines = shiftsToCsv(r, dayOf).replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('cierre;abrio;cerro;fondo;esperado;contado;diferencia;ventas;nota');
    expect(lines[1]).toBe('2026-12-12;Luis;Admin;50.00;100.00;98.50;-1.5;3;"faltó; vuelto"');
  });
});
