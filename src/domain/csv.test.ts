import { describe, expect, it } from 'vitest';
import { BOM, csvCell, movementsToCsv, salesToCsv } from './csv';
import type { Product, Sale, StockMovement } from './types';

const day = (iso: string) => iso.slice(0, 10);
const parts = (iso: string): [string, string] => [iso.slice(0, 10), iso.slice(11, 16)];

describe('CSV', () => {
  it('escapa celdas y evita fórmulas', () => {
    expect(csvCell('Pan; con "ajo"')).toBe('"Pan; con ""ajo"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5 soles')).toBe("'-5 soles");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
  });

  const sale: Sale = {
    id: 's1', number: 7, createdAt: '2026-12-16T15:04:00Z', cashier: 'Ana', customer: { docType: 'DNI', docNumber: '12345678', name: 'José Ñuñez' },
    lines: [
      { productId: 'p1', barcode: '200', name: 'Leche', unitPriceCents: 450, quantity: 2, lineTotalCents: 900 },
      { productId: 'p2', barcode: '201', name: 'Pan', unitPriceCents: 50, quantity: 1, lineTotalCents: 50 },
    ],
    subtotalCents: 805, taxCents: 145, totalCents: 950, status: 'completed',
    payments: [{ method: 'efectivo', amountCents: 500 }, { method: 'yape', amountCents: 450 }],
    returns: [{ id: 'r', at: '2026-12-16T16:00:00Z', user: 'Admin', reason: 'x', lines: [{ productId: 'p1', name: 'Leche', quantity: 1, amountCents: 450 }], refundCents: 450, refundMethod: 'efectivo' }],
  };

  it('ventas: BOM, encabezado, una fila por línea, solo el rango', () => {
    const csv = salesToCsv([sale, { ...sale, id: 's2', number: 8, createdAt: '2026-12-18T10:00:00Z' }], '2026-12-16', '2026-12-17', day, parts);
    expect(csv.startsWith(BOM + 'fecha;hora;venta;')).toBe(true);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('2026-12-16;15:04;7;vigente;Ana;DNI;12345678;José Ñuñez;200;Leche;2;4.50;9.00;0.00;9.50;Efectivo 5.00 + Yape 4.50;1');
    expect(lines[2].endsWith(';0')).toBe(true);
  });

  it('kardex: tipo en español, número de venta y orden cronológico', () => {
    const products = [{ id: 'p1', barcode: '200', name: 'Leche' }] as Product[];
    const mv: StockMovement[] = [
      { id: 'm2', productId: 'p1', type: 'return', quantity: 1, stockAfter: 9, saleId: 's1', user: 'Admin', createdAt: '2026-12-16T16:00:00Z', note: 'Devolución #7: x' },
      { id: 'm1', productId: 'p1', type: 'sale', quantity: -2, stockAfter: 8, saleId: 's1', user: 'Ana', createdAt: '2026-12-16T15:04:00Z' },
    ];
    const rows = movementsToCsv(mv, products, [sale], '2026-12-16', '2026-12-16', day, parts).slice(1).trim().split('\r\n');
    expect(rows[1]).toBe('2026-12-16;15:04;200;Leche;venta;-2;8;Ana;7;');
    expect(rows[2]).toBe('2026-12-16;16:00;200;Leche;devolucion;1;9;Admin;7;Devolución #7: x');
  });
});
