import { describe, expect, it } from 'vitest';
import { BOM } from './csv';
import { daysWithoutSale, idleToCsv, inventoryToCsv, inventoryValuation } from './inventoryValue';
import type { Product, Sale } from './types';

const p = (id: string, x: Partial<Product>): Product => ({ id, barcode: 'c' + id, name: 'P' + id, priceCents: 1000, stock: 10, unit: 'und', active: true, minStock: 0, ...x });
const sale = (at: string, ids: string[], status: Sale['status'] = 'completed'): Sale => ({
  id: at, number: 1, createdAt: at, cashier: 'c', customer: null, subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [], status,
  lines: ids.map((productId) => ({ productId, barcode: '', name: '', unitPriceCents: 0, quantity: 1, lineTotalCents: 0 })),
});
const day = (iso: string) => iso.slice(0, 10);

describe('inventario valorizado', () => {
  const products = [
    p('a', { name: 'Arroz', costCents: 600, stock: 10, category: 'Abarrotes' }),
    p('b', { name: 'Bolsa', stock: 4 }), // sin costo
    p('c', { name: 'Café', costCents: 900, stock: -2 }), // negativo
    p('d', { name: 'Dulce', costCents: 100, stock: 1.5, unit: 'kg', priceCents: 300 }),
    p('e', { name: 'Viejo', stock: 99, active: false }),
  ];
  const sales = [sale('2026-12-10T10:00:00Z', ['a']), sale('2026-12-01T10:00:00Z', ['b']), sale('2026-12-15T10:00:00Z', ['b'], 'voided')];
  const v = inventoryValuation(products, sales, '2026-12-05', day);

  it('valoriza al costo y al precio, sin contar stock negativo ni inactivos', () => {
    expect(v.rows.map((r) => r.product.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(v.atCostCents).toBe(6000 + 150);
    expect(v.atPriceCents).toBe(10000 + 4000 + 450);
    expect(v.withoutCost).toBe(1);
    expect(v.rows.find((r) => r.product.id === 'c')).toMatchObject({ valueAtCostCents: 0, valueAtPriceCents: 0 });
  });

  it('marca negativos y sin rotación desde la fecha (las anuladas no cuentan como venta)', () => {
    expect(v.negative.map((r) => r.product.id)).toEqual(['c']);
    expect(v.idle.map((r) => r.product.id)).toEqual(['d', 'b']); // de mayor a menor valor al costo, sin costo al final
    expect(v.rows.find((r) => r.product.id === 'b')!.lastSoldAt).toBe('2026-12-01T10:00:00Z');
  });

  it('exporta a CSV', () => {
    const lines = inventoryToCsv(v, day).replace(BOM, '').trim().split('\r\n');
    expect(lines[0]).toBe('codigo;producto;categoria;unidad;stock;costo;valor_costo;precio;valor_venta;ultima_venta');
    expect(lines[1]).toBe('ca;Arroz;Abarrotes;und;10;6.00;60.00;10.00;100.00;2026-12-10');
    expect(lines[2]).toBe('cb;Bolsa;Sin categoría;und;4;;;10.00;40.00;2026-12-01');
  });

  it('sin movimiento: capital parado, corte de días, partes de combos y CSV', () => {
    expect(v.idleAtCostCents).toBe(150);
    expect(v.idleWithoutCost).toBe(1);
    // El 2026-12-05 es el primer día que cuenta: una venta ese día ya no es "sin movimiento".
    expect(inventoryValuation(products, [...sales, sale('2026-12-05T08:00:00Z', ['d'])], '2026-12-05', day).idle.map((r) => r.product.id)).toEqual(['b']);
    expect(inventoryValuation(products, [...sales, sale('2026-12-04T23:00:00Z', ['d'])], '2026-12-05', day).idle.map((r) => r.product.id)).toEqual(['d', 'b']);
    const combo: Sale = { ...sale('2026-12-12T10:00:00Z', ['k']), lines: [{ productId: 'k', barcode: '', name: '', unitPriceCents: 0, quantity: 1, lineTotalCents: 0, combo: [{ productId: 'b', quantity: 2 }] }] };
    const withCombo = inventoryValuation(products, [...sales, combo], '2026-12-05', day);
    expect(withCombo.idle.map((r) => r.product.id)).toEqual(['d']);
    expect(daysWithoutSale('2026-12-01T10:00:00Z', '2026-12-16', day)).toBe(15);
    expect(daysWithoutSale(null, '2026-12-16', day)).toBeNull();
    const lines = idleToCsv(v, '2026-12-16', day).replace(BOM, '').trim().split('\r\n');
    expect(lines[0]).toBe('codigo;producto;categoria;unidad;stock;valor_costo;valor_venta;ultima_venta;dias_sin_venta');
    expect(lines[1]).toBe('cd;Dulce;Sin categoría;kg;1.5;1.50;4.50;nunca;');
    expect(lines[2]).toBe('cb;Bolsa;Sin categoría;und;4;;40.00;2026-12-01;15');
  });
});
