import { describe, expect, it } from 'vitest';
import { BOM } from './csv';
import { receiptNote } from './inventory';
import { NO_SUPPLIER, purchasesReport, purchasesToCsv, receiptInfo } from './purchases';
import type { Product, StockMovement } from './types';

const prods: Product[] = [
  { id: 'a', barcode: '1', name: 'Arroz', priceCents: 500, costCents: 400, stock: 0, unit: 'und', active: true, minStock: 0 },
  { id: 'b', barcode: '2', name: 'Bolsa', priceCents: 50, stock: 0, unit: 'und', active: true, minStock: 0 },
];
let n = 0;
const mov = (x: Partial<StockMovement>): StockMovement => ({ id: 'm' + ++n, productId: 'a', type: 'purchase', quantity: 10, stockAfter: 0, user: 'Admin', createdAt: '2026-12-10T10:00:00.000Z', ...x });
const day = (iso: string) => iso.slice(0, 10);

describe('compras por proveedor', () => {
  it('lee proveedor y documento de los campos o de la nota vieja', () => {
    expect(receiptInfo(mov({ receipt: { id: 'r1', supplier: 'Alicorp', document: 'F001-12' } }))).toEqual({ supplier: 'Alicorp', document: 'F001-12', group: 'r1' });
    const old = receiptInfo(mov({ note: receiptNote('Gloria · Norte', 'F9') }));
    expect(old).toMatchObject({ supplier: 'Gloria · Norte', document: 'F9' });
    expect(receiptInfo(mov({ note: 'Ingreso manual' })).supplier).toBe('');
  });

  it('agrupa por recepción y por proveedor, con costo cuando lo hay', () => {
    const movements = [
      mov({ receipt: { id: 'r1', supplier: 'Alicorp', document: 'F001-12' }, quantity: 10 }),
      mov({ receipt: { id: 'r1', supplier: 'Alicorp', document: 'F001-12' }, productId: 'b', quantity: 100 }),
      mov({ receipt: { id: 'r2', supplier: 'alicorp' }, quantity: 5, createdAt: '2026-12-12T10:00:00.000Z' }),
      mov({ note: 'Ingreso manual', quantity: 1, createdAt: '2026-12-11T10:00:00.000Z' }),
      mov({ type: 'sale', quantity: -1 }),
      mov({ receipt: { id: 'r3', supplier: 'Fuera' }, createdAt: '2026-11-01T10:00:00.000Z' }),
    ];
    const r = purchasesReport(movements, prods, '2026-12-01', '2026-12-31', day);
    expect(r.purchases.map((p) => p.key)).toEqual(['r2', movements[3].id, 'r1']);
    expect(r.purchases[2]).toMatchObject({ supplier: 'Alicorp', document: 'F001-12', costCents: 4000, withoutCost: 1 });
    expect(r.purchases[2].lines).toHaveLength(2);
    expect(r.suppliers).toEqual([
      { supplier: 'alicorp', purchases: 2, lastAt: '2026-12-12T10:00:00.000Z', costCents: 6000, withoutCost: 1, returns: 0, returnedCents: 0 },
      { supplier: NO_SUPPLIER, purchases: 1, lastAt: '2026-12-11T10:00:00.000Z', costCents: 400, withoutCost: 0, returns: 0, returnedCents: 0 },
    ]);
    const csv = purchasesToCsv(r.purchases, day).replace(BOM, '').trim().split('\r\n');
    expect(csv[0]).toBe('fecha;proveedor;documento;usuario;producto;cantidad;costo;tipo');
    expect(csv).toContain('2026-12-10;Alicorp;F001-12;Admin;Bolsa;100;;compra');
  });
});
