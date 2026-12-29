import { describe, expect, it } from 'vitest';
import type { CashMove } from './cashMoves';
import type { CreditPayment } from './credit';
import { dayFigures, dayMovement, isOwnerWithdrawal, lastWeekLabel, shiftDay } from './dayMovement';
import type { PurchaseDoc } from './purchaseDocs';
import type { Product, Sale, StockMovement } from './types';

const dayOf = (iso: string) => iso.slice(0, 10);
const sale = (over: Partial<Sale>): Sale => ({
  id: 's', number: 1, createdAt: '2026-12-16T10:00:00Z', cashier: 'Ana', customer: null, lines: [],
  subtotalCents: 0, taxCents: 0, totalCents: 1000, payments: [{ method: 'efectivo', amountCents: 1000 }], status: 'completed', ...over,
});
const pay = (over: Partial<CreditPayment>): CreditPayment => ({ id: 'p', docType: 'DNI', docNumber: '12345678', at: '2026-12-16T11:00:00Z', amountCents: 500, method: 'efectivo', user: 'Ana', ...over });
const move = (over: Partial<CashMove>): CashMove => ({ id: 'm', at: '2026-12-16T12:00:00Z', shiftId: 't', direction: 'out', amountCents: 2000, reason: 'Pago de servicio', user: 'Ana', ...over });
const product = (id: string, costCents?: number): Product => ({ id, name: id.toUpperCase(), priceCents: 500, stock: 0, active: true, ...(costCents == null ? {} : { costCents }) }) as Product;
const mov = (over: Partial<StockMovement>): StockMovement => ({ id: 'k', productId: 'a', type: 'purchase', quantity: 10, stockAfter: 10, user: 'Ana', createdAt: '2026-12-16T08:00:00Z', ...over });

describe('movimiento del día', () => {
  const sales: Sale[] = [
    sale({ id: 'a' }),
    sale({ id: 'b', totalCents: 3000, payments: [{ method: 'yape', amountCents: 2000 }, { method: 'efectivo', amountCents: 1000 }] }),
    sale({ id: 'c', totalCents: 1500, payments: [{ method: 'fiado', amountCents: 1500 }] }),
    sale({ id: 'v', totalCents: 700, status: 'voided' }),
    sale({
      id: 'old', createdAt: '2026-12-15T10:00:00Z', totalCents: 2000,
      returns: [{ id: 'r', at: '2026-12-16T09:00:00Z', user: 'Ana', reason: 'x', lines: [], refundCents: 400, refundMethod: 'efectivo' }],
    }),
    sale({ id: 'w', createdAt: '2026-12-09T10:00:00Z', totalCents: 2500, payments: [{ method: 'efectivo', amountCents: 2500 }] }),
  ];
  const input = {
    sales,
    creditPayments: [pay({}), pay({ id: 'p2', method: 'yape', amountCents: 300 }), pay({ id: 'p3', at: '2026-12-15T11:00:00Z' })],
    cashMoves: [
      move({}),
      move({ id: 'm2', reason: 'pago de servicio', amountCents: 1000 }),
      move({ id: 'm3', reason: 'Compra menor', amountCents: 500 }),
      move({ id: 'm4', reason: 'Retiro del dueño', amountCents: 9000 }),
      move({ id: 'm5', direction: 'in', reason: 'Cambio traído del banco', amountCents: 5000 }),
      move({ id: 'm6', at: '2026-12-15T12:00:00Z', amountCents: 800 }),
    ],
    products: [product('a', 200), product('b')],
    movements: [
      mov({ id: 'k1', receipt: { id: 'R1', supplier: 'Alicorp' } }),
      mov({ id: 'k2', productId: 'b', quantity: 3, receipt: { id: 'R1', supplier: 'Alicorp' } }),
      mov({ id: 'k3', quantity: 5, receipt: { id: 'R2', supplier: 'Gloria' } }),
      mov({ id: 'k4', type: 'adjustment', quantity: -2, supplierReturn: { id: 'D1', supplier: 'Gloria', reason: 'vencido', unitCostCents: 200 } } as Partial<StockMovement>),
      mov({ id: 'k5', createdAt: '2026-12-15T08:00:00Z', quantity: 1, receipt: { id: 'R0', supplier: 'Gloria' } }),
      mov({ id: 'k6', type: 'sale', quantity: -1 }),
    ],
  };

  it('ventas, neto y anuladas del día', () => {
    const f = dayFigures(input, '2026-12-16', dayOf);
    expect(f.salesCount).toBe(3);
    expect(f.grossCents).toBe(5500);
    expect(f.refundsCents).toBe(400);
    expect(f.netCents).toBe(5100);
    expect(f.voided).toEqual({ count: 1, totalCents: 700 });
  });

  it('cobros por medio sin el fiado, con los abonos del día', () => {
    const f = dayFigures(input, '2026-12-16', dayOf);
    expect(f.collected).toEqual([
      { method: 'yape', salesCents: 2000, creditPaidCents: 300, totalCents: 2300 },
      { method: 'efectivo', salesCents: 1600, creditPaidCents: 500, totalCents: 2100 },
    ]);
    expect(f.collectedCents).toBe(4400);
    expect(f.credit).toEqual({ soldCents: 1500, paidCents: 800, paidCount: 2 });
  });

  it('entradas y salidas de efectivo; gastos sin retiros del dueño, agrupados por motivo', () => {
    const f = dayFigures(input, '2026-12-16', dayOf);
    expect(f.cash).toEqual({ inCents: 5000, outCents: 12500, count: 5 });
    expect(f.expenses.cents).toBe(3500);
    expect(f.expenses.count).toBe(3);
    expect(f.expenses.byReason).toEqual([
      { reason: 'Pago de servicio', cents: 3000, count: 2 },
      { reason: 'Compra menor', cents: 500, count: 1 },
    ]);
    expect(isOwnerWithdrawal('Retiro del dueño')).toBe(true);
    expect(isOwnerWithdrawal('retiro del propietario')).toBe(true);
    expect(isOwnerWithdrawal('Retiro de basura')).toBe(false);
  });

  it('compras: recepciones del día al costo, sin devoluciones a proveedor', () => {
    const f = dayFigures(input, '2026-12-16', dayOf);
    // R1: a 10 × 200 + b sin costo; R2: a 5 × 200.
    expect(f.purchases).toEqual({ count: 2, costCents: 3000, withoutCost: 1 });
  });

  it('compara con ayer y con el mismo día de la semana pasada', () => {
    const r = dayMovement(input, '2026-12-16', dayOf);
    expect(r.yesterday.day).toBe('2026-12-15');
    expect(r.lastWeek.day).toBe('2026-12-09');
    const row = (k: string) => r.comparison.find((x) => x.key === k)!;
    expect(r.comparison.map((x) => x.key)).toEqual(['ventas', 'neto', 'cobrado', 'fiado', 'abonos', 'compras', 'gastos']);
    expect(row('ventas')).toMatchObject({ current: 3, yesterday: 1, lastWeek: 1, vsYesterdayPct: 200, vsLastWeekPct: 200 });
    expect(row('neto')).toMatchObject({ current: 5100, yesterday: 2000, lastWeek: 2500, vsYesterdayPct: 155, vsLastWeekPct: 104 });
    expect(row('gastos')).toMatchObject({ current: 3500, yesterday: 800, lastWeek: 0, vsLastWeekPct: null });
    expect(row('compras')).toMatchObject({ current: 3000, yesterday: 200, money: true });
    expect(row('abonos')).toMatchObject({ current: 800, yesterday: 500 });
  });

  it('día sin nada: todo en cero y sin base para comparar', () => {
    const r = dayMovement({ sales: [] }, '2026-12-16', dayOf);
    expect(r.today).toMatchObject({ salesCount: 0, netCents: 0, collected: [], collectedCents: 0, purchases: { count: 0, costCents: 0, withoutCost: 0 }, expenses: { cents: 0, count: 0, byReason: [] } });
    expect(r.comparison.every((x) => x.vsYesterdayPct === null && x.vsLastWeekPct === null)).toBe(true);
  });

  it('usa el dayOf inyectado (día de Lima) y corre fechas entre meses y años', () => {
    // Venta a las 23:30 de Lima del 15 = 04:30 UTC del 16: con el día de Lima cuenta para el 15.
    const lima = (iso: string) => new Date(Date.parse(iso) - 5 * 3_600_000).toISOString().slice(0, 10);
    const s = [sale({ id: 'n', createdAt: '2026-12-16T04:30:00Z' })];
    expect(dayFigures({ sales: s }, '2026-12-16', lima).salesCount).toBe(0);
    expect(dayFigures({ sales: s }, '2026-12-15', lima).salesCount).toBe(1);
    expect(shiftDay('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftDay('2026-03-03', -7)).toBe('2026-02-24');
    expect(lastWeekLabel('2026-12-16')).toBe('el miércoles pasado');
  });
});

describe('movimiento del día: comprobantes de compra (bloque 125)', () => {
  const pdoc = (over: Partial<PurchaseDoc>): PurchaseDoc => ({
    id: 'd1', type: 'factura', supplierRuc: '', supplierName: 'X', number: 'F001-1', issuedOn: '2026-12-10', condition: 'contado',
    baseCents: 10000, igvCents: 1800, totalCents: 11800, linesIncludeIgv: false, lines: [], hasPhoto: false, status: 'aplicado',
    createdAt: '', createdBy: 'Ana', updatedAt: '', applied: { at: '2026-12-16T09:00:00Z', user: 'Ana', movementIds: [] }, ...over,
  });
  const products = [product('a', 200)];
  const fromDoc = (id: string, docId: string) => mov({ id, receipt: { id: `r${docId}`, purchaseDocId: docId } });

  it('cuenta los aplicados por su total el día en que se aplicaron, sin sumar otra vez su recepción', () => {
    const movements = [fromDoc('k1', 'd1'), fromDoc('k2', 'd2'), fromDoc('k3', 'g1'), mov({ id: 'k4', receipt: { id: 'suelta' }, quantity: 1 })];
    const purchaseDocs = [
      pdoc({}),
      pdoc({ id: 'd2', status: 'anulado' }),
      pdoc({ id: 'g1', type: 'guia', totalCents: 0 }),
      pdoc({ id: 'd3', totalCents: 5000, applied: { at: '2026-12-15T09:00:00Z', user: 'Ana', movementIds: [] } }),
      pdoc({ id: 'd4', status: 'borrador', applied: undefined }),
    ];
    const f = dayFigures({ sales: [], movements, products, purchaseDocs }, '2026-12-16', dayOf);
    // d1 (118.00) + recepción de la guía (10 × 2.00) + recepción suelta (1 × 2.00); d2 anulado y su recepción no cuentan.
    expect(f.purchases).toEqual({ count: 3, costCents: 11800 + 2000 + 200, withoutCost: 0 });
    expect(dayFigures({ sales: [], movements, products, purchaseDocs }, '2026-12-15', dayOf).purchases.costCents).toBe(5000);
    // Sin la lista de comprobantes, las recepciones cuentan como antes.
    expect(dayFigures({ sales: [], movements, products }, '2026-12-16', dayOf).purchases).toEqual({ count: 4, costCents: 3 * 2000 + 200, withoutCost: 0 });
  });
});
