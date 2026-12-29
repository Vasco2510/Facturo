import { describe, expect, it } from 'vitest';
import { shiftCash } from '../domain/shifts';
import { payablesSummary, supplierBalances } from '../domain/payables';
import { mergeStates } from './merge';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';

const RUC = '20100000009';
/** formatPEN usa espacio duro después de «S/»: las pruebas comparan con espacio normal. */
const plain = (x: string | null | undefined) => (x ?? '').replace(/ /g, ' ');
const plainAll = (xs: string[]) => xs.map(plain);

/** Cuentas por pagar en el repositorio local (bloque 127). */
describe('repositorio local: pagos a proveedores', () => {
  const make = (now = '2026-12-17T15:00:00Z') => {
    let i = 0;
    const store = new MemoryStore();
    return { store, r: new LocalRepository(store, { newId: () => `id${++i}`, now: () => new Date(now) }) };
  };

  /** Factura a crédito de 10 × p1 a S/ 10.00 sin IGV: base 100.00, IGV 18.00, total 118.00; vence el 20/12. */
  async function creditDoc(r: LocalRepository, extra: Record<string, unknown> = {}, apply = true) {
    const [p1] = await r.listProducts();
    const d = await r.savePurchaseDraft(
      {
        type: 'factura', supplierRuc: RUC, supplierName: 'Distribuidora SAC', number: 'F001-7', issuedOn: '2026-12-15',
        condition: 'credito', dueOn: '2026-12-20', baseCents: 10000, igvCents: 1800, totalCents: 11800,
        lines: [{ productId: p1.id, quantity: 10, unitCostCents: 1000 }],
        ...extra,
      },
      'Ana',
    );
    return apply ? r.applyPurchaseDoc({ id: d.id, user: 'Ana' }) : d;
  }

  it('pagos parciales con transferencia bajan el saldo; no se paga más que el saldo', async () => {
    const { r } = make();
    const d = await creditDoc(r);
    const p = await r.registerSupplierPayment({ docId: d.id, amountCents: 5000, method: 'transferencia', reference: ' OP-99 ', note: 'primera parte', user: 'Luis' });
    expect(p).toMatchObject({ docId: d.id, amountCents: 5000, method: 'transferencia', reference: 'OP-99', note: 'primera parte', user: 'Luis', at: '2026-12-17T15:00:00.000Z' });
    expect(p.cashMoveId).toBeUndefined();
    await expect(r.registerSupplierPayment({ docId: d.id, amountCents: 6801, method: 'yape', user: 'Luis' })).rejects.toThrow(/El saldo es S\/\s68\.00/);
    await r.registerSupplierPayment({ docId: d.id, amountCents: 6800, method: 'yape', user: 'Luis' });
    const payments = await r.listSupplierPayments();
    expect(payments.map((x) => x.amountCents)).toEqual([5000, 6800]);
    const docs = await r.listPurchaseDocs();
    expect(supplierBalances(docs, payments, '2026-12-17')).toEqual([]);
    await expect(r.registerSupplierPayment({ docId: d.id, amountCents: 100, method: 'yape', user: 'Luis' })).rejects.toThrow('ya está pagado');
    const activity = plainAll((await r.listActivity()).map((a) => a.detail));
    expect(activity).toContain('Pagó S/ 50.00 (Transferencia OP-99) de Factura F001-7 de Distribuidora SAC; queda S/ 68.00');
    expect(activity).toContain('Pagó S/ 68.00 (Yape) de Factura F001-7 de Distribuidora SAC; quedó pagado');
    // Ninguno tocó la caja
    expect(await r.listCashMoves()).toEqual([]);
  });

  it('en efectivo sale de la caja del turno abierto (y pide turno y dinero suficiente)', async () => {
    const { r } = make();
    const d = await creditDoc(r);
    await expect(r.registerSupplierPayment({ docId: d.id, amountCents: 3000, method: 'efectivo', user: 'Ana' })).rejects.toThrow('abre un turno');
    const shift = await r.openShift({ openingFloatCents: 4000, user: 'Ana' });
    await expect(r.registerSupplierPayment({ docId: d.id, amountCents: 4001, method: 'efectivo', user: 'Ana' })).rejects.toThrow('no alcanza');
    const p = await r.registerSupplierPayment({ docId: d.id, amountCents: 3000, method: 'efectivo', user: 'Ana' });
    const moves = await r.listCashMoves();
    expect(moves).toEqual([{ id: p.cashMoveId, at: p.at, shiftId: shift.id, direction: 'out', amountCents: 3000, reason: 'Pago a proveedor: Factura F001-7 · Distribuidora SAC', user: 'Ana', supplierPaymentId: p.id }]);
    // Lo que debería haber en caja ya lo descuenta, y el cierre cuadra con lo que queda
    const cash = shiftCash([], 4000, shift.openedAt, '2026-12-17T15:00:00.000Z￿', [], moves);
    expect(cash.expectedCents).toBe(1000);
    const closed = await r.closeShift({ countedCents: 1000, user: 'Ana' });
    expect(closed.closed?.differenceCents).toBe(0);
    expect(payablesSummary(await r.listPurchaseDocs(), await r.listSupplierPayments(), '2026-12-17').balanceCents).toBe(8800);
  });

  it('solo se paga un comprobante aplicado a crédito; anulado deja de ser deuda', async () => {
    const { r } = make();
    const draft = await creditDoc(r, {}, false);
    await expect(r.registerSupplierPayment({ docId: draft.id, amountCents: 100, method: 'transferencia', user: 'Ana' })).rejects.toThrow('aplica el comprobante');
    await expect(r.registerSupplierPayment({ docId: 'nada', amountCents: 100, method: 'transferencia', user: 'Ana' })).rejects.toThrow('no encontrado');
    const cash = await creditDoc(r, { number: 'F001-8', condition: 'contado', dueOn: undefined });
    await expect(r.registerSupplierPayment({ docId: cash.id, amountCents: 100, method: 'transferencia', user: 'Ana' })).rejects.toThrow('al contado');
    const applied = await r.applyPurchaseDoc({ id: draft.id, user: 'Ana' });
    await r.registerSupplierPayment({ docId: applied.id, amountCents: 1000, method: 'plin', user: 'Ana' });
    await r.voidPurchaseDoc({ id: applied.id, reason: 'mal registrado', user: 'Ana' });
    await expect(r.registerSupplierPayment({ docId: applied.id, amountCents: 100, method: 'plin', user: 'Ana' })).rejects.toThrow('anulado');
    const s = payablesSummary(await r.listPurchaseDocs(), await r.listSupplierPayments(), '2026-12-17');
    expect(s.balanceCents).toBe(0);
    // El pago queda como registro
    expect((await r.listSupplierPayments()).length).toBe(1);
  });

  it('avisos de vencidos y por vencer con los datos del repositorio', async () => {
    const { r } = make();
    await creditDoc(r); // vence el 20: por vencer
    await creditDoc(r, { number: 'F001-9', issuedOn: '2026-12-01', dueOn: '2026-12-10' }); // vencido
    const s = payablesSummary(await r.listPurchaseDocs(), await r.listSupplierPayments(), '2026-12-17');
    expect(s.overdue).toEqual({ count: 1, cents: 11800 });
    expect(s.dueSoon).toEqual({ count: 1, cents: 11800 });
    expect(plainAll(s.alerts.map((a) => a.message))).toEqual([
      'Factura F001-9 de Distribuidora SAC: debes S/ 118.00, venció hace 7 días (10/12/2026)',
      'Factura F001-7 de Distribuidora SAC: debes S/ 118.00, vence en 3 días (20/12/2026)',
    ]);
  });

  it('migración: datos de la versión 15 quedan sin pagos; pagos raros se limpian', () => {
    const m = migrateState({ version: 15, products: [], customers: [], sales: [], movements: [], users: [], purchaseDocs: [] });
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(18);
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.supplierPayments).toEqual([]);
    const m2 = migrateState({ version: 16, products: [], customers: [], sales: [], movements: [], users: [], supplierPayments: [{ id: 'a', docId: 'd', at: '2026-12-17T00:00:00Z', amountCents: 100, method: 'yape', user: 'Ana' }, { id: 'b' }] });
    expect(m2.supplierPayments.map((p) => p.id)).toEqual(['a']);
  });

  it('lee datos guardados con la versión 15 y los guarda migrados', async () => {
    const { store, r } = make();
    await creditDoc(r);
    const raw = JSON.parse(store.getItem('pos-app/state/v1')!);
    delete raw.supplierPayments;
    raw.version = 15;
    store.setItem('pos-app/state/v1', JSON.stringify(raw));
    const r2 = new LocalRepository(store, { newId: () => 'n1', now: () => new Date('2026-12-17T15:00:00Z') });
    expect(await r2.listSupplierPayments()).toEqual([]);
    const saved = JSON.parse(store.getItem('pos-app/state/v1')!);
    expect(saved.version).toBe(SCHEMA_VERSION);
    expect(saved.supplierPayments).toEqual([]);
    // El comprobante a crédito ya aplicado queda con todo su total por pagar
    expect(payablesSummary(await r2.listPurchaseDocs(), [], '2026-12-17').balanceCents).toBe(11800);
  });

  it('al juntar datos de otro equipo se agregan los pagos que faltan', async () => {
    const a = make().r;
    const b = make().r;
    const d = await creditDoc(b);
    await b.registerSupplierPayment({ docId: d.id, amountCents: 1000, method: 'transferencia', user: 'Ana' });
    const { state } = mergeStates(a.exportState(), b.exportState(), { now: new Date('2026-12-17T16:00:00Z'), newId: () => 'm1', user: 'Ana' });
    expect(state.supplierPayments.map((p) => p.amountCents)).toEqual([1000]);
  });
});
