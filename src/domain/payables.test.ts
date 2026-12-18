import { describe, expect, it } from 'vitest';
import { dayFigures } from './dayMovement';
import {
  docBalance,
  isPayable,
  normalizeSupplierPayments,
  payableAlertText,
  payableDocs,
  payablesSummary,
  supplierBalances,
  supplierCashMoveReason,
  supplierPaymentProblem,
  supplierPaymentText,
  type SupplierPayment,
} from './payables';
import type { PurchaseDoc } from './purchaseDocs';

const TODAY = '2026-12-17';
/** formatPEN usa espacio duro después de «S/»: las pruebas comparan con espacio normal. */
const plain = (x: string | null | undefined) => (x ?? '').replace(/ /g, ' ');

function doc(id: string, extra: Partial<PurchaseDoc> = {}): PurchaseDoc {
  return {
    id, type: 'factura', supplierRuc: '20100000009', supplierName: 'Distribuidora SAC', number: `F001-${id}`, issuedOn: '2026-12-01',
    condition: 'credito', dueOn: '2026-12-20', baseCents: 10000, igvCents: 1800, totalCents: 11800, linesIncludeIgv: false, lines: [],
    hasPhoto: false, status: 'aplicado', createdAt: '2026-12-01T15:00:00Z', createdBy: 'Ana', updatedAt: '2026-12-01T15:00:00Z', ...extra,
  };
}
const pay = (docId: string, amountCents: number, extra: Partial<SupplierPayment> = {}): SupplierPayment => ({ id: `p-${docId}-${amountCents}`, docId, at: '2026-12-10T15:00:00Z', amountCents, method: 'transferencia', user: 'Ana', ...extra });

describe('cuentas por pagar: qué es deuda', () => {
  it('solo un comprobante aplicado, a crédito y con montos', () => {
    expect(isPayable(doc('1'))).toBe(true);
    expect(isPayable(doc('1', { status: 'borrador' }))).toBe(false);
    expect(isPayable(doc('1', { status: 'anulado' }))).toBe(false);
    expect(isPayable(doc('1', { condition: 'contado', dueOn: undefined }))).toBe(false);
    expect(isPayable(doc('1', { type: 'guia', totalCents: 0 }))).toBe(false);
    expect(isPayable(doc('1', { type: 'nota_venta' }))).toBe(true);
  });
});

describe('cuentas por pagar: saldos', () => {
  const docs = [
    doc('1'), // vence el 20: por vencer (3 días)
    doc('2', { dueOn: '2026-12-10', totalCents: 5000, baseCents: 4237, igvCents: 763 }), // vencido hace 7 días
    doc('3', { supplierRuc: '20500000001', supplierName: 'Lácteos del Sur', dueOn: '2027-01-15', totalCents: 20000 }), // al día
    doc('4', { supplierRuc: '20500000001', supplierName: 'Lácteos del Sur', dueOn: '2026-12-05', totalCents: 3000 }), // vencido pero pagado
    doc('5', { status: 'anulado' }),
    doc('6', { condition: 'contado', dueOn: undefined }),
  ];
  const payments = [pay('1', 3000), pay('1', 1000, { id: 'p1b', method: 'efectivo' }), pay('2', 2000), pay('4', 3000), pay('5', 500)];

  it('pagos parciales: lo pagado, el saldo y el estado de cada comprobante', () => {
    const list = payableDocs(docs, payments, TODAY);
    expect(list.map((p) => [p.doc.id, p.paidCents, p.balanceCents, p.daysLeft, p.status])).toEqual([
      ['2', 2000, 3000, -7, 'vencido'],
      ['1', 4000, 7800, 3, 'por_vencer'],
      ['3', 0, 20000, 29, 'al_dia'],
      ['4', 3000, 0, -12, 'pagado'],
    ]);
    expect(list[1].payments.map((x) => x.amountCents)).toEqual([3000, 1000]);
    expect(payableDocs(docs, payments, TODAY, { includePaid: false }).map((p) => p.doc.id)).toEqual(['2', '1', '3']);
    expect(docBalance(docs[0], payments)).toBe(7800);
    expect(docBalance(docs[4], payments)).toBe(0); // anulado: ya no es deuda
    expect(docBalance(docs[5], payments)).toBe(0); // contado
  });

  it('saldo por proveedor: suma los comprobantes con saldo, primero el que tiene vencido', () => {
    const b = supplierBalances(docs, payments, TODAY);
    expect(b).toEqual([
      { key: 'ruc:20100000009', name: 'Distribuidora SAC', ruc: '20100000009', docCount: 2, totalCents: 16800, paidCents: 6000, balanceCents: 10800, overdueCents: 3000, dueSoonCents: 7800, nextDueOn: '2026-12-10' },
      { key: 'ruc:20500000001', name: 'Lácteos del Sur', ruc: '20500000001', docCount: 1, totalCents: 20000, paidCents: 0, balanceCents: 20000, overdueCents: 0, dueSoonCents: 0, nextDueOn: '2027-01-15' },
    ]);
  });

  it('un proveedor sin RUC (nota de venta) se agrupa por su nombre', () => {
    const notas = [doc('a', { type: 'nota_venta', supplierRuc: '', supplierName: 'Don  Pepe' }), doc('b', { type: 'nota_venta', supplierRuc: '', supplierName: 'don pepe', totalCents: 200 })];
    const b = supplierBalances(notas, [], TODAY);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ key: 'nombre:don pepe', docCount: 2, balanceCents: 12000 });
  });
});

describe('cuentas por pagar: avisos de vencidos y por vencer', () => {
  it('cuenta vencidos y por vencer (7 días, hoy incluido) y arma un aviso por comprobante', () => {
    const docs = [
      doc('1', { dueOn: '2026-12-16' }), // venció ayer
      doc('2', { dueOn: '2026-12-17' }), // vence hoy
      doc('3', { dueOn: '2026-12-18' }), // mañana
      doc('4', { dueOn: '2026-12-23' }), // en 6 días: por vencer
      doc('5', { dueOn: '2026-12-24' }), // en 7 días: ya no
      doc('6', { dueOn: '2026-12-01' }), // vencido pero pagado: sin aviso
    ];
    const s = payablesSummary(docs, [pay('6', 11800), pay('2', 1800)], TODAY);
    expect(s.overdue).toEqual({ count: 1, cents: 11800 });
    expect(s.dueSoon).toEqual({ count: 3, cents: 10000 + 11800 + 11800 });
    expect(s.balanceCents).toBe(11800 * 4 + 10000);
    expect(s.alerts.map((a) => [a.docId, a.level])).toEqual([['1', 'vencido'], ['2', 'por_vencer'], ['3', 'por_vencer'], ['4', 'por_vencer']]);
    expect(s.alerts.map((a) => plain(a.message))).toEqual([
      'Factura F001-1 de Distribuidora SAC: debes S/ 118.00, venció ayer (16/12/2026)',
      'Factura F001-2 de Distribuidora SAC: debes S/ 100.00, vence hoy (17/12/2026)',
      'Factura F001-3 de Distribuidora SAC: debes S/ 118.00, vence mañana (18/12/2026)',
      'Factura F001-4 de Distribuidora SAC: debes S/ 118.00, vence en 6 días (23/12/2026)',
    ]);
    // Con otro plazo de aviso
    expect(payablesSummary(docs, [], TODAY, 1).dueSoon.count).toBe(1);
  });

  it('textos de vencido hace varios días y sin vencimiento', () => {
    expect(plain(payableAlertText({ doc: doc('9', { dueOn: '2026-12-07' }), balanceCents: 500, daysLeft: -10 }))).toBe('Factura F001-9 de Distribuidora SAC: debes S/ 5.00, venció hace 10 días (07/12/2026)');
    expect(plain(payableAlertText({ doc: doc('9', { dueOn: undefined }), balanceCents: 500, daysLeft: null }))).toBe('Factura F001-9 de Distribuidora SAC: debes S/ 5.00');
    // Sin fecha de vencimiento (datos viejos): queda con saldo y sin aviso
    const s = payablesSummary([doc('9', { dueOn: undefined })], [], TODAY);
    expect(s).toMatchObject({ balanceCents: 11800, alerts: [] });
    expect(payableDocs([doc('9', { dueOn: undefined })], [], TODAY)[0].status).toBe('sin_vencimiento');
  });
});

describe('cuentas por pagar: registrar un pago', () => {
  const d = doc('1');
  it('valida el comprobante, el medio, el monto contra el saldo y el efectivo de la caja', () => {
    const ok = { amountCents: 5000, method: 'transferencia', reference: 'OP-1' };
    expect(supplierPaymentProblem(d, ok, 11800, null)).toBeNull();
    expect(supplierPaymentProblem(doc('1', { status: 'borrador' }), ok, 0, null)).toContain('aplica el comprobante');
    expect(supplierPaymentProblem(doc('1', { status: 'anulado' }), ok, 0, null)).toContain('anulado');
    expect(supplierPaymentProblem(doc('1', { condition: 'contado' }), ok, 0, null)).toContain('contado');
    expect(supplierPaymentProblem(d, { ...ok, method: 'fiado' }, 11800, null)).toBe('Elige el medio de pago');
    expect(supplierPaymentProblem(d, { ...ok, amountCents: 0 }, 11800, null)).toBe('Monto inválido');
    expect(supplierPaymentProblem(d, { ...ok, amountCents: 12.5 }, 11800, null)).toBe('Monto inválido');
    expect(plain(supplierPaymentProblem(d, { ...ok, amountCents: 11801 }, 11800, null))).toBe('El saldo es S/ 118.00: no se puede pagar más');
    expect(supplierPaymentProblem(d, ok, 0, null)).toBe('Este comprobante ya está pagado');
    expect(supplierPaymentProblem(d, { ...ok, reference: 'x'.repeat(61) }, 11800, null)).toContain('referencia');
    expect(supplierPaymentProblem(d, { ...ok, note: 'x'.repeat(201) }, 11800, null)).toContain('nota');
    // Efectivo: necesita turno abierto con dinero suficiente
    expect(supplierPaymentProblem(d, { ...ok, method: 'efectivo' }, 11800, null)).toContain('abre un turno');
    expect(plain(supplierPaymentProblem(d, { ...ok, method: 'efectivo' }, 11800, 4999))).toBe('En la caja debería haber S/ 49.99: no alcanza para ese pago');
    expect(supplierPaymentProblem(d, { ...ok, method: 'efectivo' }, 11800, 5000)).toBeNull();
  });

  it('textos de la salida de caja y de la bitácora', () => {
    expect(supplierCashMoveReason(d)).toBe('Pago a proveedor: Factura F001-1 · Distribuidora SAC');
    expect(supplierCashMoveReason({ ...d, supplierName: 'X'.repeat(150) })).toHaveLength(120);
    expect(plain(supplierPaymentText(d, { amountCents: 5000, method: 'yape', reference: '123' }, 6800))).toBe('Pagó S/ 50.00 (Yape 123) de Factura F001-1 de Distribuidora SAC; queda S/ 68.00');
    expect(plain(supplierPaymentText(d, { amountCents: 6800, method: 'efectivo' }, 0))).toBe('Pagó S/ 68.00 (Efectivo) de Factura F001-1 de Distribuidora SAC; quedó pagado');
  });

  it('el pago en efectivo a un proveedor sale de la caja pero no es gasto del día', () => {
    const f = dayFigures({
      sales: [],
      cashMoves: [
        { id: 'm1', at: '2026-12-17T15:00:00Z', shiftId: 's', direction: 'out', amountCents: 5000, reason: 'Pago a proveedor: Factura F001-1', user: 'Ana', supplierPaymentId: 'p1' },
        { id: 'm2', at: '2026-12-17T16:00:00Z', shiftId: 's', direction: 'out', amountCents: 700, reason: 'Compra menor', user: 'Ana' },
      ],
    }, TODAY, (iso) => iso.slice(0, 10));
    expect(f.cash.outCents).toBe(5700);
    expect(f.expenses).toMatchObject({ cents: 700, count: 1 });
  });

  it('pagos guardados con datos raros se limpian', () => {
    const raw = [
      pay('1', 100),
      { ...pay('1', 200), method: 'fiado' },
      { ...pay('1', 300), amountCents: -3 },
      { id: 'x', at: '2026-12-01T00:00:00Z', amountCents: 5, method: 'efectivo' },
      null,
      { ...pay('2', 400), reference: '', cashMoveId: 'cm1', extra: 1 },
    ];
    const clean = normalizeSupplierPayments(raw);
    expect(clean.map((p) => p.amountCents)).toEqual([100, 400]);
    expect(clean[1]).toEqual({ id: 'p-2-400', docId: '2', at: '2026-12-10T15:00:00Z', amountCents: 400, method: 'transferencia', user: 'Ana', cashMoveId: 'cm1' });
    expect(normalizeSupplierPayments('nada')).toEqual([]);
  });
});
