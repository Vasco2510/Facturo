import { describe, expect, it } from 'vitest';
import { addDays, coverDaysProblem, soldQuantities, velocityOrders } from './velocity';
import { ordersToCsv } from './suppliers';
import type { Product, Sale } from './types';

const prod = (id: string, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: 'c' + id, name: 'P' + id, priceCents: 100, stock: 0, minStock: 0, unit: 'und', active: true, ...extra }) as Product;
const sale = (n: number, day: string, lines: Sale['lines'], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: `${day}T12:00:00Z`, cashier: 'Ana', customer: null, status: 'completed',
  lines, subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [], ...extra,
});
const line = (productId: string, quantity: number, extra: Partial<Sale['lines'][number]> = {}) => ({
  productId, barcode: productId, name: productId, unitPriceCents: 100, quantity, lineTotalCents: 100 * quantity, ...extra,
});
const day = (iso: string) => iso.slice(0, 10);
const opts = { coverDays: 7, windowDays: 28, today: '2026-12-16' };

describe('pedido sugerido por ventas', () => {
  it('cuenta días de calendario', () => {
    expect(addDays('2026-12-16', -27)).toBe('2026-11-19');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(coverDaysProblem(7)).toBeNull();
    expect(coverDaysProblem(0)).toMatch(/entre 1 y 60/);
    expect(coverDaysProblem(2.5)).toMatch(/entre 1 y 60/);
  });

  it('suma lo vendido en la ventana, resta devoluciones, cuenta partes de combos y deja fuera anuladas', () => {
    const sales = [
      sale(1, '2026-12-16', [line('a', 10)], { returns: [{ id: 'r', at: '2026-12-16T13:00:00Z', reason: 'x', refundMethod: 'efectivo', refundCents: 0, user: 'Ana', lines: [{ productId: 'a', name: 'a', quantity: 3, amountCents: 0 }] }] }),
      sale(2, '2026-11-19', [line('a', 5)]),
      sale(3, '2026-11-18', [line('a', 100)]), // fuera de la ventana
      sale(4, '2026-12-01', [line('a', 50)], { status: 'voided' }),
      sale(5, '2026-12-02', [line('k', 2, { combo: [{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 0.25 }] })]),
    ];
    const q = soldQuantities(sales, '2026-11-19', '2026-12-16', day);
    expect(q.get('a')).toBe(7 + 5 + 4);
    expect(q.get('b')).toBe(0.5);
    expect(q.has('k')).toBe(false);
  });

  it('pide para cubrir los días, no baja del mínimo y redondea hacia arriba', () => {
    const products = [
      prod('a', { stock: 4 }), // 56 vendidos → 2/día → 14 para 7 días → pedir 10
      prod('b', { stock: 0, minStock: 6 }), // sin ventas pero bajo el mínimo → 6
      prod('c', { stock: 0 }), // sin ventas ni mínimo → nada
      prod('d', { stock: 1, unit: 'kg' }), // 3.5 kg → 0.125/día → 0.875 → pedir 0 (tiene 1 kg)
      prod('e', { stock: 0.2, unit: 'kg' }), // 10 kg → 0.357/día → 2.499 → pedir 2.299
      prod('f', { stock: 0 }), // 1 vendido → 0.036/día → 0.252 → pedir 1
      prod('k', { combo: [{ productId: 'a', quantity: 1 }] }), // combos no se piden
      prod('z', { active: false, minStock: 5 }),
    ];
    const sales = [
      sale(1, '2026-12-10', [line('a', 56), line('d', 3.5), line('e', 10), line('f', 1), line('k', 3)]),
    ];
    const [order] = velocityOrders(products, [], [], sales, opts, day);
    expect(order.supplier).toBeNull();
    expect(order.lines.map((l) => [l.productId, l.quantity, l.dailyAvg])).toEqual([
      ['a', 10, 2],
      ['e', 2.299, 0.357],
      ['f', 1, 0.036],
      ['b', 6, 0],
    ]);
  });

  it('agrupa por proveedor y exporta con el mismo CSV del pedido', () => {
    const suppliers = [{ id: 'sv', name: 'Distribuidora Sur' }];
    const products = [prod('a', { supplierId: 'sv' }), prod('b')];
    const sales = [sale(1, '2026-12-15', [line('a', 28), line('b', 28)])];
    const orders = velocityOrders(products, suppliers, [], sales, opts, day);
    expect(orders.map((o) => [o.supplier?.name ?? null, o.lines.map((l) => l.quantity)])).toEqual([['Distribuidora Sur', [7]], [null, [7]]]);
    expect(ordersToCsv(orders).split('\r\n')[1]).toBe('Distribuidora Sur;ca;Pa;und;0;0;7');
    expect(velocityOrders(products, suppliers, [], sales, { ...opts, coverDays: 14 }, day)[0].lines[0].quantity).toBe(14);
  });
});
