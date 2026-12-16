import { describe, expect, it } from 'vitest';
import { customerSales, customerSummaries, customerVisit, nameProblem, searchCustomers } from './customers';
import type { Customer, Sale } from './types';

const ana: Customer = { docType: 'DNI', docNumber: '12345678', name: 'Ana Núñez' };
const emp: Customer = { docType: 'RUC', docNumber: '20100070970', name: 'Comercial SAC' };
const sale = (n: number, c: Customer | null, total: number, at: string, extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: at, cashier: 'Caja', customer: c, lines: [], subtotalCents: 0, taxCents: 0, totalCents: total, payments: [], status: 'completed', ...extra,
});

describe('clientes', () => {
  const sales = [
    sale(1, ana, 1000, '2026-12-01T10:00:00Z'),
    sale(2, ana, 500, '2026-12-03T10:00:00Z', { returns: [{ id: 'r', at: '2026-12-04T00:00:00Z', user: 'a', reason: 'x', lines: [], refundCents: 200, refundMethod: 'efectivo' }] }),
    sale(3, ana, 900, '2026-12-05T10:00:00Z', { status: 'voided' }),
    sale(4, emp, 7000, '2026-12-02T10:00:00Z'),
    sale(5, null, 300, '2026-12-06T10:00:00Z'),
    sale(6, { docType: 'CE', docNumber: 'AB1234' }, 100, '2026-12-07T10:00:00Z'),
  ];

  it('resume compras vigentes, reembolsos y anuladas por cliente', () => {
    const rows = customerSummaries([ana, emp], sales);
    expect(rows.map((r) => r.customer.docNumber)).toEqual(['AB1234', '12345678', '20100070970']);
    const a = rows.find((r) => r.customer === ana)!;
    expect(a).toMatchObject({ salesCount: 2, voidedCount: 1, spentCents: 1300, lastAt: '2026-12-03T10:00:00Z' });
    expect(rows[0]).toMatchObject({ salesCount: 1, spentCents: 100 }); // solo en ventas, no en la lista
  });

  it('busca por documento desde el inicio o por nombre sin tildes', () => {
    const rows = customerSummaries([ana, emp], sales);
    expect(searchCustomers(rows, 'nunez').map((r) => r.customer.docNumber)).toEqual(['12345678']);
    expect(searchCustomers(rows, '2010').map((r) => r.customer.docNumber)).toEqual(['20100070970']);
    expect(searchCustomers(rows, '5678')).toHaveLength(0);
    expect(searchCustomers(rows, '  ')).toHaveLength(3);
  });

  it('lista las compras de un cliente, la más nueva primero', () => {
    expect(customerSales(sales, ana).map((s) => s.number)).toEqual([3, 2, 1]);
  });

  it('valida el nombre', () => {
    expect(nameProblem(' A ')).toMatch(/al menos/);
    expect(nameProblem('x'.repeat(101))).toMatch(/largo/);
    expect(nameProblem('Ana')).toBeNull();
  });
});

describe('cliente conocido en caja', () => {
  const line = (id: string, name: string, q: number) => ({ productId: id, barcode: id, name, unitPriceCents: 100, quantity: q, lineTotalCents: 100 * q });
  const ana: Customer = { docType: 'DNI', docNumber: '12345678' };
  const mk = (n: number, at: string, total: number, lines: ReturnType<typeof line>[], extra: Partial<Sale> = {}): Sale => ({
    id: 'v' + n, number: n, createdAt: at, cashier: 'Caja', customer: ana, lines, subtotalCents: 0, taxCents: 0, totalCents: total, payments: [], status: 'completed', ...extra,
  });
  it('resume compras vigentes, gasto neto, última visita y lo que más lleva', () => {
    const sales = [
      mk(1, '2026-12-01T10:00:00Z', 1000, [line('p', 'Pan', 4), line('l', 'Leche', 1)]),
      mk(2, '2026-12-03T10:00:00Z', 600, [line('p', 'Pan', 2), line('q', 'Queso', 0.25)], {
        returns: [{ id: 'r', at: '2026-12-03T11:00:00Z', user: 'a', reason: 'x', lines: [], refundCents: 100, refundMethod: 'efectivo' }],
      }),
      mk(3, '2026-12-05T10:00:00Z', 900, [line('l', 'Leche', 9)], { status: 'voided' }),
      mk(4, '2026-12-04T10:00:00Z', 300, [line('l', 'Leche', 1), line('h', 'Huevo', 1)]),
    ];
    const v = customerVisit(sales, ana)!;
    expect(v.salesCount).toBe(3);
    expect(v.spentCents).toBe(1800);
    expect(v.avgCents).toBe(600);
    expect(v.lastAt).toBe('2026-12-04T10:00:00Z');
    expect(v.favorites).toEqual([{ name: 'Pan', quantity: 6 }, { name: 'Leche', quantity: 2 }, { name: 'Huevo', quantity: 1 }]);
  });
  it('no muestra nada si nunca compró o todo está anulado', () => {
    expect(customerVisit([], ana)).toBeNull();
    expect(customerVisit([mk(1, '2026-12-01T10:00:00Z', 100, [], { status: 'voided' })], ana)).toBeNull();
  });
});
