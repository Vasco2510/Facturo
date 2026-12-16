import { describe, expect, it } from 'vitest';
import { NO_SUPPLIER, supplierSales, supplierSalesToCsv } from './supplierSales';
import type { ProductRow } from './reports';
import type { Product } from './types';

const prod = (id: string, supplierId?: string): Product => ({
  id, barcode: 'B' + id, name: 'P' + id, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, supplierId,
});
const row = (productId: string, quantity: number, netCents: number, marginCents: number | null): ProductRow => ({
  productId, name: 'P' + productId, category: 'Varios', quantity, netCents, costCents: marginCents == null ? null : netCents - marginCents,
  marginCents, marginPct: null, usesCurrentCost: false,
});

describe('ventas por proveedor', () => {
  const products = [prod('1', 's1'), prod('2', 's1'), prod('3', 's2'), prod('4'), prod('5', 'borrado'), prod('6', 's2')];
  const suppliers = [{ id: 's1', name: 'Alicorp' }, { id: 's2', name: 'Backus' }];
  const rows = supplierSales(
    [row('1', 2, 1000, 300), row('2', 1, 500, null), row('3', 4, 2000, 800), row('4', 1, 900, 100), row('5', 1, 600, 200), row('6', 0, 0, null)],
    products,
    suppliers,
  );
  it('suma por proveedor y deja "sin proveedor" al final', () => {
    expect(rows.map((r) => [r.supplier, r.products, r.quantity, r.netCents, r.marginCents, r.withoutCost, r.sharePct])).toEqual([
      ['Backus', 2, 4, 2000, 800, 1, 40],
      ['Alicorp', 2, 3, 1500, 300, 1, 30],
      [NO_SUPPLIER, 2, 2, 1500, 300, 0, 30],
    ]);
    expect(rows[2].supplierId).toBeNull();
  });
  it('sin costo en ningún producto deja la ganancia vacía', () => {
    const r = supplierSales([row('2', 1, 500, null)], products, suppliers);
    expect(r[0].marginCents).toBeNull();
    expect(supplierSales([], products, suppliers)).toEqual([]);
  });
  it('exporta CSV', () => {
    const csv = supplierSalesToCsv(rows);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('proveedor;productos;cantidad;neto;ganancia;sin_costo;parte_pct');
    expect(lines[1]).toBe('Backus;2;4;20.00;8.00;1;40.0');
    expect(lines).toHaveLength(4);
  });
});
