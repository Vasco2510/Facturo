import { describe, expect, it } from 'vitest';
import { MAX_DATE_DAYS, salesByDate, salesByDateToCsv } from './salesByDate';
import type { Product, Sale, SaleLine } from './types';

const prod = (id: string, unit: 'und' | 'kg', costCents?: number): Product => ({
  id, barcode: 'B' + id, name: 'P' + id, priceCents: 100, stock: 0, unit, active: true, minStock: 0, costCents,
});
const line = (productId: string, quantity: number, unitPriceCents: number, unitCostCents?: number): SaleLine => ({
  productId, barcode: 'B' + productId, name: 'P' + productId, unitPriceCents, quantity, lineTotalCents: Math.round(unitPriceCents * quantity), unitCostCents,
});
let n = 0;
const sale = (day: string, lines: SaleLine[], extra: Partial<Sale> = {}): Sale => {
  const total = lines.reduce((a, l) => a + l.lineTotalCents, 0);
  return {
    id: 'd' + ++n, number: n, createdAt: `${day}T15:00:00Z`, cashier: 'Caja', customer: null, lines, subtotalCents: total, taxCents: 0, totalCents: total,
    payments: [{ method: 'efectivo', amountCents: total }], status: 'completed', ...extra,
  };
};
const dayOf = (iso: string) => iso.slice(0, 10);

describe('ventas por fecha', () => {
  const products = [prod('a', 'und', 60), prod('b', 'kg'), prod('c', 'und')];
  const sales = [
    sale('2026-12-10', [line('a', 2, 100, 60), line('b', 0.5, 800)]),
    sale('2026-12-10', [line('a', 1, 100, 60)]),
    // el 11 no hubo ventas
    sale('2026-12-12', [line('c', 3, 200)]),
    sale('2026-12-12', [line('a', 5, 100, 60)], { status: 'voided' }),
    sale('2026-12-14', [line('a', 1, 100, 60)]),
  ];
  const r = salesByDate(sales, products, '2026-12-10', '2026-12-12', dayOf);
  it('da cada día, con los vacíos en cero', () => {
    expect(r.rows.map((x) => [x.day, x.tickets, x.netCents, x.avgCents, x.itemsPerTicket, x.marginCents])).toEqual([
      ['2026-12-10', 2, 700, 350, 1.5, 120],
      ['2026-12-11', 0, 0, null, null, null],
      ['2026-12-12', 1, 600, 600, 3, null],
    ]);
    expect(r.total).toEqual({ tickets: 3, netCents: 1300, avgCents: 433, itemsPerTicket: 2, marginCents: 120 });
    expect(r.truncated).toBe(false);
  });
  it('corta en el máximo de días', () => {
    const long = salesByDate([], products, '2025-01-01', '2026-12-31', dayOf);
    expect(long.rows).toHaveLength(MAX_DATE_DAYS);
    expect(long.truncated).toBe(true);
  });
  it('exporta CSV', () => {
    const lines = salesByDateToCsv(r).replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('fecha;tickets;neto;ticket_promedio;unidades_por_ticket;ganancia');
    expect(lines[1]).toBe('2026-12-10;2;7.00;3.50;1.5;1.2');
    expect(lines[2]).toBe('2026-12-11;0;0.00;;;');
  });
});
