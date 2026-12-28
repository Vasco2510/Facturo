import { describe, expect, it } from 'vitest';
import { autoFinanceEntries, correctFinanceEntry, financeLedger, financeTotals, newFinanceEntry, voidFinanceEntry } from './finance';
import { accountNet, categoriesFor, emptyFinanceForm, entryHistoryText, filterLedger, formFromEntry, inputFromForm, ledgerMonths, signedAmount } from './financeView';
import type { Sale } from './types';

const dayOf = (iso: string) => iso.slice(0, 10);
const meta = (id: string, at = '2026-12-02T10:00:00Z') => ({ id, at, user: 'Dueña' });
const sale = { id: 's1', number: 1, createdAt: '2026-12-05T14:00:00Z', cashier: 'Ana', customer: null, lines: [], subtotalCents: 0, taxCents: 0, totalCents: 3_000, payments: [{ method: 'yape', amountCents: 3_000 }], status: 'completed' } as unknown as Sale;

function ledger() {
  const rent = newFinanceEntry({ day: '2026-12-01', kind: 'egreso', category: 'alquiler', amountCents: 80_000, account: 'banco' }, meta('f1'));
  const extra = newFinanceEntry({ day: '2026-12-03', kind: 'ingreso', category: 'otros_ingresos', amountCents: 5_000, account: 'caja', note: 'Venta de cajas' }, meta('f2'));
  const bad = voidFinanceEntry(newFinanceEntry({ day: '2026-12-04', kind: 'egreso', category: 'servicios', amountCents: 9_000, account: 'caja' }, meta('f3')), 'repetido', { at: '2026-12-04T11:00:00Z', user: 'Dueña' });
  const nov = newFinanceEntry({ day: '2026-11-20', kind: 'egreso', category: 'servicios', amountCents: 7_000, account: 'caja' }, meta('f4'));
  return financeLedger([rent, extra, bad, nov], autoFinanceEntries({ sales: [sale], dayOf }));
}

describe('pantalla Finanzas (bloque 131)', () => {
  it('filtra por mes, tipo, categoría, cuenta, origen y anulados', () => {
    const l = ledger();
    expect(filterLedger(l, { month: '2026-12' }).map((e) => e.id)).toEqual(['f1', 'f2', 'auto:ventas:2026-12-05:banco']);
    expect(filterLedger(l, { month: '2026-12', showVoided: true }).map((e) => e.id)).toContain('f3');
    expect(filterLedger(l, { month: '2026-12', kind: 'ingreso' }).map((e) => e.id)).toEqual(['f2', 'auto:ventas:2026-12-05:banco']);
    expect(filterLedger(l, { month: '2026-12', account: 'banco', origin: 'manual' }).map((e) => e.id)).toEqual(['f1']);
    expect(filterLedger(l, { month: '2026-12', origin: 'auto' }).map((e) => e.id)).toEqual(['auto:ventas:2026-12-05:banco']);
    expect(filterLedger(l, { month: '2026-12', category: 'servicios', showVoided: true }).map((e) => e.id)).toEqual(['f3']);
    expect(ledgerMonths(l, '2027-01-02')).toEqual(['2027-01', '2026-12', '2026-11']);
  });

  it('los totales por categoría y por cuenta no cuentan lo anulado', () => {
    const l = ledger();
    const t = financeTotals(l, '2026-12');
    expect(t).toMatchObject({ inCents: 8_000, outCents: 80_000, netCents: -72_000 });
    expect(t.byCategory.map((c) => c.category)).toEqual(['ventas', 'otros_ingresos', 'alquiler']);
    expect(accountNet(filterLedger(l, { month: '2026-12', showVoided: true }))).toEqual({ caja: 5_000, banco: -77_000 });
  });

  it('el formulario se lee como texto y avisa en palabras', () => {
    const f = { ...emptyFinanceForm('2026-12-10'), category: 'servicios' as const, amount: '85,5', note: ' luz ' };
    expect(inputFromForm(f)).toEqual({ input: { day: '2026-12-10', kind: 'egreso', category: 'servicios', amountCents: 8_550, account: 'caja', note: ' luz ' } });
    expect(inputFromForm({ ...f, category: '' })).toEqual({ error: 'Elige una categoría' });
    expect(inputFromForm({ ...f, amount: 'diez' })).toMatchObject({ error: /monto en soles/ });
    expect(inputFromForm({ ...f, kind: 'ingreso' })).toMatchObject({ error: /es un egreso/ });
    expect(categoriesFor('ingreso').map((c) => c.id)).toEqual(['ventas', 'otros_ingresos', 'prestamos']);
    expect(categoriesFor('egreso').map((c) => c.id)).toContain('retiro_dueno');
  });

  it('corregir un automático lo convierte en registro a mano que lo reemplaza', () => {
    const auto = ledger().find((e) => e.auto)!;
    const form = formFromEntry(auto);
    expect(form).toMatchObject({ source: 'auto:ventas:2026-12-05:banco', amount: '30.00', category: 'ventas', kind: 'ingreso' });
    const r = inputFromForm({ ...form, amount: '31' });
    expect('input' in r && r.input.source).toBe('auto:ventas:2026-12-05:banco');
  });

  it('textos de la lista', () => {
    const e = newFinanceEntry({ day: '2026-12-01', kind: 'egreso', category: 'alquiler', amountCents: 80_000, account: 'banco' }, meta('f1'));
    expect(signedAmount(e).replace(/\s/g, ' ')).toBe('−S/ 800.00');
    expect(entryHistoryText(e)).toBeNull();
    const c = correctFinanceEntry(e, { ...e, amountCents: 85_000 }, { at: 'x', user: 'A' });
    expect(entryHistoryText(c)!.replace(/\s/g, ' ')).toBe('corregido 1 vez (antes S/ 800.00)');
    expect(entryHistoryText(voidFinanceEntry(c, 'error', { at: 'y', user: 'Ana' }))).toMatch(/anulado por Ana: error$/);
  });
});
