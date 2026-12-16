import { describe, expect, it } from 'vitest';
import { allocate, checkoutTotals, discountCents, discountProblem } from './discount';
import { dailySummary } from './closing';
import { formatPEN } from './money';
import { linePaidCents, saleDiscountCents } from './returns';
import { DEFAULT_SETTINGS } from './settings';
import { ticketModel } from './ticket';

describe('descuentos', () => {
  it('monto o porcentaje, redondeado y sin pasar el importe', () => {
    expect(discountCents({ kind: 'percent', value: 10, reason: 'x' }, 1995)).toBe(200);
    expect(discountCents({ kind: 'amount', value: 500, reason: 'x' }, 300)).toBe(300);
  });
  it('valida motivo, rango y monto', () => {
    expect(discountProblem({ kind: 'percent', value: 10, reason: '' }, 100)).toMatch('motivo');
    expect(discountProblem({ kind: 'percent', value: 120, reason: 'cliente' }, 100)).toMatch('porcentaje');
    expect(discountProblem({ kind: 'percent', value: 12.345, reason: 'cliente' }, 100)).toMatch('porcentaje');
    expect(discountProblem({ kind: 'amount', value: 200, reason: 'cliente' }, 100)).toMatch('mayor');
    expect(discountProblem({ kind: 'amount', value: 50, reason: 'cliente frecuente' }, 100)).toBeNull();
  });
  it('línea primero, venta después, IGV sobre el total final', () => {
    const t = checkoutTotals(
      [{ unitPriceCents: 1000, quantity: 2, discount: { kind: 'amount', value: 300, reason: 'golpe' } }, { unitPriceCents: 1180, quantity: 1 }],
      { kind: 'percent', value: 10, reason: 'cliente' },
    );
    expect(t.grossCents).toBe(3180);
    expect(t.lineDiscounts).toEqual([300, 0]);
    expect(t.saleDiscountCents).toBe(288);
    expect(t.totalCents).toBe(2592);
    expect(t.subtotalCents + t.taxCents).toBe(2592);
    expect(t.taxCents).toBe(Math.round(2592 - 2592 / 1.18));
  });
  it('sin descuentos da lo mismo que antes', () => {
    expect(checkoutTotals([{ unitPriceCents: 450, quantity: 2 }])).toMatchObject({ totalCents: 900, discountCents: 0 });
  });
  it('reparte el descuento de la venta sin perder céntimos', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(288, [1700, 1180]).reduce((a, b) => a + b)).toBe(288);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
  });
});

describe('descuentos en ticket, CSV y cierre', () => {
  const sale = {
    id: 's1', number: 3, createdAt: '2026-12-16T15:00:00.000Z', cashier: 'Ana', customer: null, status: 'completed' as const,
    lines: [
      { productId: 'a', barcode: '1', name: 'Arroz', unitPriceCents: 500, quantity: 2, lineTotalCents: 1000, discount: { kind: 'percent' as const, value: 10, reason: 'fecha', cents: 100, user: 'Admin' } },
      { productId: 'b', barcode: '2', name: 'Leche', unitPriceCents: 300, quantity: 1, lineTotalCents: 300 },
    ],
    discount: { kind: 'amount' as const, value: 120, reason: 'frecuente', cents: 120, user: 'Admin' },
    subtotalCents: 915, taxCents: 165, totalCents: 1080,
    payments: [{ method: 'efectivo' as const, amountCents: 1080 }],
  };
  it('reparte el descuento de la venta y suma lo pagado al total', () => {
    const paid = linePaidCents(sale);
    expect(paid.reduce((a, b) => a + b, 0)).toBe(1080);
    expect(paid).toEqual([810, 270]);
    expect(saleDiscountCents(sale)).toBe(220);
  });
  it('el ticket muestra subtotal, descuento y la línea con su motivo', () => {
    const t = ticketModel(sale, DEFAULT_SETTINGS, () => 'x');
    expect(t.lines[0].total).toBe(formatPEN(900));
    expect(t.lines[0].discount).toMatch(/fecha/);
    expect(t.totals.map((x) => x.label)).toEqual(['Subtotal', 'Desc. venta S/ 1.20', 'Ahorro total', 'Op. gravada', 'IGV 18%', 'TOTAL']);
  });
  it('el cierre cuenta las ventas con descuento', () => {
    expect(dailySummary([sale], '2026-12-16', () => '2026-12-16').discounts).toEqual({ count: 1, totalCents: 220 });
  });
});
