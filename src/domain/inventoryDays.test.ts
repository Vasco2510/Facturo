import { describe, expect, it } from 'vitest';
import { inventoryDays, inventoryDaysToCsv } from './inventoryDays';
import type { Product, Sale, SaleLine } from './types';

const prod = (id: string, stock: number, costCents: number | undefined, category: string | undefined, extra: Partial<Product> = {}): Product => ({
  id, barcode: 'B' + id, name: 'P' + id, priceCents: 1000, stock, unit: 'und', active: true, minStock: 0, costCents, category, ...extra,
});
const line = (productId: string, quantity: number, extra: Partial<SaleLine> = {}): SaleLine => ({
  productId, barcode: 'B' + productId, name: 'P' + productId, unitPriceCents: 1000, quantity, lineTotalCents: 1000 * quantity, ...extra,
});
let n = 0;
const sale = (day: string, lines: SaleLine[], extra: Partial<Sale> = {}): Sale => ({
  id: 'i' + ++n, number: n, createdAt: `${day}T15:00:00Z`, cashier: 'Caja', customer: null, lines, subtotalCents: 0, taxCents: 0, totalCents: 0,
  payments: [], status: 'completed', ...extra,
});
const dayOf = (iso: string) => iso.slice(0, 10);

describe('días de inventario por categoría', () => {
  const products = [
    prod('a', 30, 100, 'Bebidas'),
    prod('b', 10, 200, 'Bebidas'),
    prod('c', 50, 50, 'Limpieza'), // no se vendió
    prod('d', 0, 300, 'Snacks'), // sin stock, pero se vendió
    prod('e', 5, undefined, 'Snacks'),
    prod('f', 0, 100, 'Otros'), // ni stock ni ventas: no aparece
    prod('k', 0, undefined, undefined, { combo: [{ productId: 'a', quantity: 2 }] }),
  ];
  const today = '2026-12-16';
  const sales = [
    sale('2026-12-16', [line('a', 6), line('d', 1)]),
    sale('2026-12-10', [line('k', 2, { combo: [{ productId: 'a', quantity: 2 }] })]), // 4 de a por el combo
    sale('2026-12-12', [line('b', 3)], { returns: [{ id: 'r', createdAt: '2026-12-12T16:00:00Z', lines: [{ productId: 'b', quantity: 3 }], refundCents: 600, reason: 'x', method: 'efectivo', user: 'Caja' } as never] }),
    sale('2026-11-01', [line('a', 100)]), // fuera de la ventana
    sale('2026-12-15', [line('a', 50)], { status: 'voided' }),
  ];
  const rows = inventoryDays(products, sales, today, 10, dayOf);
  it('calcula los días por categoría, con lo que no se vende arriba', () => {
    expect(rows.map((r) => [r.category, r.stockAtCostCents, r.soldCostPerDayCents, r.days, r.withoutCost])).toEqual([
      ['Limpieza', 2500, 0, null, 0],
      ['Bebidas', 5000, 100, 50, 0],
      ['Snacks', 0, 30, 0, 1],
    ]);
  });
  it('exporta CSV', () => {
    const lines = inventoryDaysToCsv(rows).replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('categoria;stock_al_costo;costo_vendido_por_dia;dias;sin_costo');
    expect(lines[1]).toBe('Limpieza;25.00;0.00;;0');
    expect(lines[2]).toBe('Bebidas;50.00;1.00;50;0');
  });
});
