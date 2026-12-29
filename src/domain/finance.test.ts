import { describe, expect, it } from 'vitest';
import {
  accountOfMethod, autoFinanceEntries, correctFinanceEntry, financeLedger, financeProblem, financeTotals, newFinanceEntry,
  normalizeFinanceEntries, voidFinanceEntry, type FinanceInput,
} from './finance';
import type { PurchaseDoc } from './purchaseDocs';
import type { Sale } from './types';

const dayOf = (iso: string) => iso.slice(0, 10);
const luz: FinanceInput = { day: '2026-12-10', kind: 'egreso', category: 'servicios', amountCents: 8_550, account: 'banco', note: '  Recibo   de luz ', receipt: 'Luz 123' };

const sale = (createdAt: string, payments: Sale['payments'], extra: Partial<Sale> = {}): Sale => ({
  id: `s-${createdAt}`, number: 1, createdAt, cashier: 'Ana', customer: null, lines: [], subtotalCents: 0, taxCents: 0,
  totalCents: payments.reduce((a, p) => a + p.amountCents, 0), payments, status: 'completed', ...extra,
} as Sale);

describe('registros financieros (bloque 130)', () => {
  it('valida fecha, tipo según categoría, monto, cuenta y largos', () => {
    expect(financeProblem(luz)).toBeNull();
    expect(financeProblem({ ...luz, day: '2026-13-01' })).toMatch(/fecha/);
    expect(financeProblem({ ...luz, kind: 'ingreso' })).toMatch(/es un egreso/);
    expect(financeProblem({ ...luz, category: 'ventas' })).toMatch(/es un ingreso/);
    expect(financeProblem({ ...luz, category: 'prestamos', kind: 'ingreso' })).toBeNull();
    expect(financeProblem({ ...luz, category: 'prestamos' })).toBeNull();
    expect(financeProblem({ ...luz, amountCents: 0 })).toMatch(/mayor que cero/);
    expect(financeProblem({ ...luz, amountCents: 10.5 })).toMatch(/mayor que cero/);
    expect(financeProblem({ ...luz, account: 'bolsillo' as never })).toMatch(/caja o banco/);
    expect(financeProblem({ ...luz, note: 'x'.repeat(201) })).toMatch(/200/);
    expect(financeProblem({ ...luz, category: 'nada' as never })).toMatch(/categoría/);
  });

  it('crear limpia los textos; corregir guarda el antes; anular nunca borra', () => {
    const e = newFinanceEntry(luz, { id: 'f1', at: '2026-12-10T15:00:00Z', user: 'Dueña' });
    expect(e).toMatchObject({ id: 'f1', status: 'activo', note: 'Recibo de luz', receipt: 'Luz 123', user: 'Dueña' });
    const c = correctFinanceEntry(e, { ...luz, amountCents: 9_000, note: '' }, { at: '2026-12-11T15:00:00Z', user: 'Admin' });
    expect(c.amountCents).toBe(9_000);
    expect(c.note).toBeUndefined();
    expect(c.history).toEqual([{ at: '2026-12-11T15:00:00Z', user: 'Admin', before: { ...luz, note: 'Recibo de luz' } }]);
    const c2 = correctFinanceEntry(c, { ...luz, amountCents: 9_100 }, { at: '2026-12-12T15:00:00Z', user: 'Admin' });
    expect(c2.history!.map((h) => h.before.amountCents)).toEqual([8_550, 9_000]);
    expect(() => correctFinanceEntry(c2, { ...luz, amountCents: 9_100, note: 'Recibo de luz' }, { at: 'x', user: 'A' })).toThrow(/No cambiaste/);
    expect(() => correctFinanceEntry(e, { ...luz, amountCents: -1 }, { at: 'x', user: 'A' })).toThrow(/mayor que cero/);
    const v = voidFinanceEntry(c2, '  duplicado ', { at: '2026-12-13T15:00:00Z', user: 'Dueña' });
    expect(v).toMatchObject({ status: 'anulado', amountCents: 9_100, voided: { reason: 'duplicado', user: 'Dueña' } });
    expect(() => voidFinanceEntry(v, 'otra vez', { at: 'x', user: 'A' })).toThrow(/ya estaba anulado/);
    expect(() => correctFinanceEntry(v, luz, { at: 'x', user: 'A' })).toThrow(/anulado/);
    expect(() => voidFinanceEntry(c2, 'x', { at: 'x', user: 'A' })).toThrow(/por qué/);
  });

  it('ventas, abonos, compras al contado y pagos a proveedores entran solos, por día y cuenta', () => {
    expect([accountOfMethod('efectivo'), accountOfMethod('yape'), accountOfMethod('fiado')]).toEqual(['caja', 'banco', null]);
    const sales = [
      sale('2026-12-10T14:00:00Z', [{ method: 'efectivo', amountCents: 1_000 }, { method: 'yape', amountCents: 500 }]),
      sale('2026-12-10T16:00:00Z', [{ method: 'efectivo', amountCents: 2_000 }], {
        returns: [{ id: 'r1', at: '2026-12-11T10:00:00Z', user: 'Ana', reason: 'x', lines: [], refundCents: 700, refundMethod: 'efectivo' }],
      }),
      sale('2026-12-10T17:00:00Z', [{ method: 'efectivo', amountCents: 9_999 }], { status: 'voided' }),
      sale('2026-12-10T18:00:00Z', [{ method: 'fiado', amountCents: 3_000 }]),
    ];
    const docs = [
      { id: 'd1', type: 'factura', number: 'F001-7', condition: 'contado', status: 'aplicado', totalCents: 11_800, applied: { at: '2026-12-12T15:00:00Z', user: 'D', movementIds: [] } },
      { id: 'd2', type: 'factura', number: 'F001-8', condition: 'credito', status: 'aplicado', totalCents: 5_000, applied: { at: '2026-12-12T15:00:00Z', user: 'D', movementIds: [] } },
      { id: 'd3', type: 'boleta', number: 'B001-1', condition: 'contado', status: 'anulado', totalCents: 1_000, applied: { at: '2026-12-12T15:00:00Z', user: 'D', movementIds: [] } },
    ] as unknown as PurchaseDoc[];
    const auto = autoFinanceEntries({
      sales, purchaseDocs: docs, dayOf,
      creditPayments: [{ id: 'c1', docType: 'DNI', docNumber: '1', at: '2026-12-11T12:00:00Z', amountCents: 1_500, method: 'efectivo', user: 'Ana' }],
      supplierPayments: [{ id: 'p1', docId: 'd2', at: '2026-12-13T12:00:00Z', amountCents: 2_000, method: 'transferencia', user: 'D' }],
    });
    expect(auto.map((a) => [a.id, a.kind, a.amountCents, a.account])).toEqual([
      ['auto:ventas:2026-12-10:banco', 'ingreso', 500, 'banco'],
      ['auto:ventas:2026-12-10:caja', 'ingreso', 3_000, 'caja'],
      ['auto:abonos:2026-12-11:caja', 'ingreso', 1_500, 'caja'],
      ['auto:ventas:2026-12-11:caja', 'egreso', 700, 'caja'],
      ['auto:compra:d1', 'egreso', 11_800, 'caja'],
      ['auto:pago:p1', 'egreso', 2_000, 'banco'],
    ]);
    expect(auto.find((a) => a.id === 'auto:compra:d1')!.origin).toBe('Factura F001-7 al contado');
    expect(auto.find((a) => a.id === 'auto:pago:p1')!.origin).toBe('Pago de Factura F001-8');
  });

  it('el libro junta todo sin duplicar y los totales no cuentan lo anulado', () => {
    const auto = autoFinanceEntries({ sales: [sale('2026-12-10T14:00:00Z', [{ method: 'efectivo', amountCents: 1_000 }])], dayOf });
    const rent = newFinanceEntry({ day: '2026-12-01', kind: 'egreso', category: 'alquiler', amountCents: 80_000, account: 'banco' }, { id: 'f1', at: '2026-12-01T10:00:00Z', user: 'D' });
    const fixed = newFinanceEntry({ day: '2026-12-10', kind: 'ingreso', category: 'ventas', amountCents: 1_100, account: 'caja', source: 'auto:ventas:2026-12-10:caja' }, { id: 'f2', at: '2026-12-11T10:00:00Z', user: 'D' });
    const wrong = voidFinanceEntry(newFinanceEntry({ ...luz, day: '2026-12-05' }, { id: 'f3', at: '2026-12-05T10:00:00Z', user: 'D' }), 'error', { at: '2026-12-05T11:00:00Z', user: 'D' });
    const other = newFinanceEntry({ ...luz, day: '2026-11-30' }, { id: 'f4', at: '2026-11-30T10:00:00Z', user: 'D' });
    const ledger = financeLedger([rent, fixed, wrong, other], auto);
    expect(ledger.map((e) => e.id)).toEqual(['f4', 'f1', 'f3', 'f2']);
    expect(financeLedger([rent], auto).map((e) => e.id)).toEqual(['f1', 'auto:ventas:2026-12-10:caja']);
    const t = financeTotals(ledger, '2026-12');
    expect(t).toMatchObject({ inCents: 1_100, outCents: 80_000, netCents: -78_900 });
    expect(t.byCategory).toEqual([
      { category: 'ventas', inCents: 1_100, outCents: 0 },
      { category: 'alquiler', inCents: 0, outCents: 80_000 },
    ]);
  });

  it('al leer datos guardados descarta lo que no tiene forma válida', () => {
    const ok = newFinanceEntry(luz, { id: 'f1', at: '2026-12-10T15:00:00Z', user: 'D' });
    expect(normalizeFinanceEntries([ok, { ...ok, id: 2 }, { ...ok, amountCents: -5 }, { ...ok, status: 'borrado' }, null])).toEqual([ok]);
    expect(normalizeFinanceEntries(undefined)).toEqual([]);
  });
});
