import { describe, expect, it } from 'vitest';
import { cashierReport, cashierReportToCsv } from './cashierReport';
import { salesReport } from './reports';
import type { Sale } from './types';

const sale = (n: number, at: string, cashier: string, lines: Sale['lines'], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: at, cashier, customer: null, status: 'completed',
  lines, subtotalCents: 0, taxCents: 0, totalCents: lines.reduce((a, l) => a + l.lineTotalCents, 0), payments: [], ...extra,
});
const line = (productId: string, unit: number, qty: number, discount?: number) => ({
  productId, barcode: productId, name: productId, unitPriceCents: unit, quantity: qty, lineTotalCents: unit * qty,
  ...(discount ? { discount: { kind: 'amount' as const, value: discount, reason: 'x', cents: discount, user: 'Admin' } } : {}),
});
const day = (iso: string) => iso.slice(0, 10);

describe('ventas por cajero', () => {
  const sales: Sale[] = [
    // Ana: 1300 con 100 de descuento en línea y 120 en la venta → cobra 1080; luego Luis devuelve 270 el día 16.
    sale(1, '2026-12-15T09:00:00Z', 'Ana', [line('a', 500, 2, 100), line('b', 300, 1)], {
      discount: { kind: 'amount', value: 120, reason: 'frecuente', cents: 120, user: 'Admin' },
      returns: [{ id: 'r1', at: '2026-12-16T10:00:00Z', reason: 'roto', refundMethod: 'efectivo', refundCents: 270, user: 'Luis', lines: [{ productId: 'b', name: 'b', quantity: 1, amountCents: 270 }] }],
    }),
    sale(2, '2026-12-15T10:00:00Z', 'Ana', [line('c', 50, 4)]),
    sale(3, '2026-12-16T11:00:00Z', 'Luis', [line('a', 500, 3)]),
    sale(4, '2026-12-16T12:00:00Z', 'Luis', [line('a', 500, 9)], { status: 'voided', voided: { reason: 'error', user: 'Admin', at: '2026-12-16T12:05:00Z' } }),
    sale(5, '2026-12-17T08:00:00Z', 'Ana', [line('a', 500, 1)]), // fuera del rango
    // Venta de antes del rango con devolución dentro: cuenta para quien devolvió, no en el neto.
    sale(6, '2026-12-10T08:00:00Z', 'Ana', [line('a', 500, 1)], {
      returns: [{ id: 'r2', at: '2026-12-15T15:00:00Z', reason: 'vencido', refundMethod: 'efectivo', refundCents: 500, user: 'Ana', lines: [{ productId: 'a', name: 'a', quantity: 1, amountCents: 500 }] }],
    }),
  ];
  const r = cashierReport(sales, '2026-12-15', '2026-12-16', day);

  it('suma por cajero ventas, neto, ticket y descuentos', () => {
    expect(r.rows.map((c) => c.cashier)).toEqual(['Luis', 'Ana']);
    expect(r.rows[1]).toMatchObject({ cashier: 'Ana', salesCount: 2, netCents: 1080 - 270 + 200, discountCents: 220, averageTicketCents: 505 });
    expect(r.rows[0]).toMatchObject({ cashier: 'Luis', salesCount: 1, netCents: 1500, averageTicketCents: 1500, discountCents: 0 });
  });

  it('cuenta anulaciones al cajero de la venta y devoluciones a quien las registró', () => {
    expect(r.rows[0]).toMatchObject({ voidedCount: 1, voidedCents: 4500, returnsCount: 1, refundsCents: 270 });
    expect(r.rows[1]).toMatchObject({ voidedCount: 0, voidedCents: 0, returnsCount: 1, refundsCents: 500 });
  });

  it('el total cuadra con el reporte de ventas', () => {
    const report = salesReport(sales, [], '2026-12-15', '2026-12-16', day, () => 0);
    expect(r.total.netCents).toBe(report.netCents);
    expect(r.total.salesCount).toBe(report.salesCount);
    expect(r.total.discountCents).toBe(report.discountCents);
    expect(r.total).toMatchObject({ voidedCount: 1, returnsCount: 2, refundsCents: 770, averageTicketCents: Math.round(2510 / 3) });
  });

  it('sin ventas en el rango queda vacío, y el CSV trae una fila por cajero más el total', () => {
    expect(cashierReport(sales, '2026-12-20', '2026-12-21', day).rows).toEqual([]);
    const csv = cashierReportToCsv(r).split('\r\n');
    expect(csv[0]).toBe('﻿cajero;ventas;monto_neto;ticket_promedio;descuentos;anuladas;monto_anulado;devoluciones;monto_devuelto');
    expect(csv[1]).toBe('Luis;1;15.00;15.00;0.00;1;45.00;1;2.70');
    expect(csv[2]).toBe('Ana;2;10.10;5.05;2.20;0;0.00;1;5.00');
    expect(csv[3]).toBe('Total;3;25.10;8.37;2.20;1;45.00;2;7.70');
  });
});
