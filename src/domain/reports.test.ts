import { describe, expect, it } from 'vitest';
import { reportToCsv, salesReport } from './reports';
import type { Product, Sale } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
const products = [prod('a', 'Arroz', { category: 'Abarrotes', costCents: 400 }), prod('b', 'Leche', { category: 'Lácteos' }), prod('c', 'Pan')];

const sale = (n: number, at: string, lines: Sale['lines'], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: at, cashier: 'Ana', customer: null, status: 'completed',
  lines, subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [], ...extra,
});
const line = (productId: string, name: string, unit: number, qty: number, discount?: number) => ({
  productId, barcode: productId, name, unitPriceCents: unit, quantity: qty, lineTotalCents: unit * qty,
  ...(discount ? { discount: { kind: 'amount' as const, value: discount, reason: 'x', cents: discount, user: 'Admin' } } : {}),
});

const day = (iso: string) => iso.slice(0, 10);
const hour = (iso: string) => Number(iso.slice(11, 13));

describe('reportes de ventas', () => {
  const sales: Sale[] = [
    // Arroz 2×500 con 100 de descuento en línea, Leche 1×300; descuento de venta 120 → paga 810 + 270.
    sale(1, '2026-12-15T09:10:00Z', [line('a', 'Arroz', 500, 2, 100), line('b', 'Leche', 300, 1)], {
      discount: { kind: 'amount', value: 120, reason: 'frecuente', cents: 120, user: 'Admin' },
      returns: [{ id: 'r1', at: '2026-12-16T10:00:00Z', reason: 'roto', refundMethod: 'efectivo', refundCents: 270, user: 'Admin', lines: [{ productId: 'b', name: 'Leche', quantity: 1, amountCents: 270 }] }],
    }),
    sale(2, '2026-12-15T18:30:00Z', [line('c', 'Pan', 50, 4), line('a', 'Arroz', 500, 1)]),
    sale(3, '2026-12-15T18:45:00Z', [line('a', 'Arroz', 500, 9)], { status: 'voided' }),
    sale(4, '2026-12-17T08:00:00Z', [line('a', 'Arroz', 500, 1)]),
  ];
  const r = salesReport(sales, products, '2026-12-15', '2026-12-16', day, hour);

  it('suma lo cobrado con descuentos, resta devoluciones y deja fuera anuladas y otros días', () => {
    expect(r.salesCount).toBe(2);
    expect(r.discountCents).toBe(220);
    expect(r.refundsCents).toBe(270);
    expect(r.netCents).toBe(810 + 200 + 500);
    expect(r.byProduct.map((p) => [p.name, p.quantity, p.netCents])).toEqual([
      ['Arroz', 3, 1310],
      ['Pan', 4, 200],
      ['Leche', 0, 0],
    ]);
  });

  it('margen solo donde hay costo, y categorías con los productos sin costo contados', () => {
    const arroz = r.byProduct[0];
    expect(arroz).toMatchObject({ costCents: 1200, marginCents: 110, category: 'Abarrotes' });
    expect(r.byProduct[1]).toMatchObject({ category: 'Sin categoría', costCents: null, marginCents: null });
    expect(r.byCategory.find((c) => c.category === 'Abarrotes')).toMatchObject({ netCents: 1310, marginCents: 110, withoutCost: 0 });
    expect(r.byCategory.find((c) => c.category === 'Lácteos')).toMatchObject({ netCents: 0, marginCents: null, withoutCost: 1 });
  });

  it('ventas por hora y CSV', () => {
    expect(r.byHour[9]).toEqual({ hour: 9, count: 1, netCents: 810 });
    expect(r.byHour[18]).toEqual({ hour: 18, count: 1, netCents: 700 });
    expect(r.byHour).toHaveLength(24);
    const csv = reportToCsv(r).split('\r\n');
    expect(csv[0]).toBe('﻿producto;categoria;cantidad;monto_neto;costo;margen;margen_pct;costo_actual');
    expect(csv[1]).toBe('Arroz;Abarrotes;3;13.10;12.00;1.10;8.4;si');
    expect(csv[2]).toBe('Pan;Sin categoría;4;2.00;;;;');
  });

  it('usa el costo guardado en la venta y, para ventas viejas, el costo actual', () => {
    const withCost = (l: ReturnType<typeof line>, unitCostCents: number) => ({ ...l, unitCostCents });
    const later = salesReport(
      [
        sale(10, '2026-12-20T10:00:00Z', [withCost(line('a', 'Arroz', 500, 2), 300)]),
        sale(11, '2026-12-20T11:00:00Z', [withCost(line('c', 'Pan', 50, 10), 30)]),
        sale(12, '2026-12-20T12:00:00Z', [line('b', 'Leche', 300, 1)]),
      ],
      products, '2026-12-20', '2026-12-20', day, hour,
    );
    const by = Object.fromEntries(later.byProduct.map((p) => [p.name, p]));
    // Arroz: costo de la venta (3.00), no el actual (4.00). Pan: el producto hoy no tiene costo, pero la venta sí lo guardó.
    expect(by.Arroz).toMatchObject({ costCents: 600, marginCents: 400, marginPct: 40, usesCurrentCost: false });
    expect(by.Pan).toMatchObject({ costCents: 300, marginCents: 200, marginPct: 40, usesCurrentCost: false });
    expect(by.Leche).toMatchObject({ costCents: null, marginCents: null, marginPct: null });
    expect(later.margin).toEqual({ marginCents: 600, netWithCostCents: 1500, pct: 40, withoutCost: 1, withoutCostNetCents: 300 });
    // Mezcla: una venta con costo guardado y otra vieja sin él → el producto avisa que usó el costo actual.
    const mixed = salesReport(
      [sale(13, '2026-12-21T10:00:00Z', [withCost(line('a', 'Arroz', 500, 1), 300)]), sale(14, '2026-12-21T11:00:00Z', [line('a', 'Arroz', 500, 1)])],
      products, '2026-12-21', '2026-12-21', day, hour,
    );
    expect(mixed.byProduct[0]).toMatchObject({ costCents: 700, marginCents: 300, usesCurrentCost: true });
    // Si una parte no tiene ningún costo, no se inventa la ganancia.
    const partial = salesReport(
      [sale(15, '2026-12-22T10:00:00Z', [withCost(line('b', 'Leche', 300, 1), 200)]), sale(16, '2026-12-22T11:00:00Z', [line('b', 'Leche', 300, 1)])],
      products, '2026-12-22', '2026-12-22', day, hour,
    );
    expect(partial.byProduct[0]).toMatchObject({ costCents: null, marginCents: null });
  });
});
