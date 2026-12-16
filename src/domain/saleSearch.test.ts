import { describe, expect, it } from 'vitest';
import { searchKind, searchSales } from './saleSearch';
import { salesListToCsv, salesToCsv } from './csv';
import type { Sale, SaleLine } from './types';

const l = (barcode: string, name: string): SaleLine => ({ productId: barcode, barcode, name, unitPriceCents: 100, quantity: 1, lineTotalCents: 100 });
const s = (number: number, at: string, total: number, extra: Partial<Sale> = {}): Sale => ({
  id: 's' + number, number, createdAt: at, cashier: 'Caja 1', customer: null, lines: [], subtotalCents: 0, taxCents: 0, totalCents: total, payments: [], status: 'completed', ...extra,
});
const sales = [
  s(1, '2026-12-01T10:00:00Z', 1250, { lines: [l('7750000000001', 'Café Altomayo')] }),
  s(2, '2026-12-02T10:00:00Z', 500, { customer: { docType: 'DNI', docNumber: '12345678', name: 'Ana Núñez' }, lines: [l('7750000000002', 'Pan')] }),
  s(3, '2026-12-03T10:00:00Z', 1250, { status: 'voided', cashier: 'Luis', lines: [l('7750000000002', 'Pan')] }),
  s(40, '2026-12-04T10:00:00Z', 800, { mergedFrom: { number: 7, at: '2026-12-05T00:00:00Z' }, customer: { docType: 'RUC', docNumber: '20123456789' } }),
];
const ids = (r: Sale[]) => r.map((x) => x.number);

describe('buscar ventas', () => {
  it('reconoce el tipo de búsqueda', () => {
    expect([searchKind(' '), searchKind('#12'), searchKind('12'), searchKind('123456'), searchKind('12.50'), searchKind('S/ 12,5'), searchKind('pan')]).toEqual([
      null, 'ticket', 'ticket', 'documento', 'monto', 'monto', 'texto',
    ]);
  });
  it('por ticket, también el número original de una venta unida', () => {
    expect(ids(searchSales(sales, '#2'))).toEqual([2]);
    expect(ids(searchSales(sales, '7'))).toEqual([40]);
  });
  it('por documento o código de barras largo', () => {
    expect(ids(searchSales(sales, '123456'))).toEqual([2]);
    expect(ids(searchSales(sales, '2012345'))).toEqual([40]);
    expect(ids(searchSales(sales, '7750000000002'))).toEqual([3, 2]);
  });
  it('por monto, de la más nueva a la más vieja', () => {
    expect(ids(searchSales(sales, '12.50'))).toEqual([3, 1]);
    expect(ids(searchSales(sales, 's/ 12,5'))).toEqual([3, 1]);
  });
  it('por texto: cliente, producto o cajero, sin tildes', () => {
    expect(ids(searchSales(sales, 'nunez'))).toEqual([2]);
    expect(ids(searchSales(sales, 'CAFE'))).toEqual([1]);
    expect(ids(searchSales(sales, 'luis'))).toEqual([3]);
    expect(ids(searchSales(sales, 'pan', 1))).toEqual([3]);
  });
  it('exportar lo encontrado: solo esas ventas, por número, mismo formato que el CSV de ventas', () => {
    const parts = (iso: string): [string, string] => [iso.slice(0, 10), iso.slice(11, 16)];
    const found = searchSales(sales, '7750000000002');
    const csv = salesListToCsv(found, parts);
    const rows = csv.slice(1).trim().split('\r\n');
    expect(rows.map((r) => r.split(';')[2])).toEqual(['venta', '2', '3']);
    expect(csv).toBe(salesToCsv(sales.filter((x) => x.number === 2 || x.number === 3), '2026-12-01', '2026-12-31', (iso) => iso.slice(0, 10), parts));
    expect(csv).not.toContain('Café');
    expect(salesListToCsv([], parts).slice(1).trim().split('\r\n')).toHaveLength(1);
  });
});
