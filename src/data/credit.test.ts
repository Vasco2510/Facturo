import { describe, expect, it } from 'vitest';
import { creditToCsv } from '../domain/credit';
import { formatPEN } from '../domain/money';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';
import { SEED_PRODUCTS } from './seed';

const [a, b] = SEED_PRODUCTS;
const ana = { docType: 'DNI' as const, docNumber: '12345678', name: 'Ana Pérez' };
const make = () => {
  let n = 0;
  let t = Date.parse('2026-12-16T13:00:00Z');
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 60_000)) });
};
const fiar = (r: LocalRepository, cents: number, qty = 1, customer: typeof ana | null = ana) =>
  r.registerSale({ cashier: 'Caja', customer, lines: [{ productId: a.id, quantity: qty }], payments: [{ method: 'fiado', amountCents: cents }] });

describe('fiado (bloque 58)', () => {
  it('pide documento y nombre, y el saldo sube con cada venta fiada', async () => {
    const r = make();
    await expect(fiar(r, a.priceCents, 1, null)).rejects.toThrow(/documento/);
    await expect(fiar(r, a.priceCents, 1, { ...ana, name: '' })).rejects.toThrow(/nombre/);
    await fiar(r, a.priceCents);
    // Mixto: parte en efectivo, parte fiada.
    const total = a.priceCents * 2;
    await r.registerSale({ cashier: 'Caja', customer: ana, lines: [{ productId: a.id, quantity: 2 }], payments: [{ method: 'efectivo', amountCents: 100 }, { method: 'fiado', amountCents: total - 100 }] });
    await expect(r.registerSale({ cashier: 'Caja', customer: ana, lines: [{ productId: a.id, quantity: 2 }], payments: [{ method: 'fiado', amountCents: 100 }, { method: 'fiado', amountCents: total - 100 }] })).rejects.toThrow(/una sola/);
    const [acc] = await r.listCreditAccounts();
    expect(acc).toMatchObject({ docNumber: '12345678', name: 'Ana Pérez', chargedCents: a.priceCents + total - 100, balanceCents: a.priceCents + total - 100 });
  });

  it('un cliente ya conocido puede fiar sin reescribir el nombre', async () => {
    const r = make();
    await fiar(r, a.priceCents);
    const sale = await fiar(r, a.priceCents, 1, { ...ana, name: '' });
    expect(sale.customer?.name).toBe('Ana Pérez');
  });

  it('abonos bajan el saldo, no pasan lo que debe y el efectivo entra al turno', async () => {
    const r = make();
    await r.openShift({ openingFloatCents: 1000, user: 'Ana' });
    await fiar(r, a.priceCents * 3, 3);
    const debt = a.priceCents * 3;
    await expect(r.registerCreditPayment({ ...ana, amountCents: debt + 1, method: 'efectivo', user: 'Ana' })).rejects.toThrow(/pasa lo que debe/);
    await expect(r.registerCreditPayment({ ...ana, amountCents: 100, method: 'fiado', user: 'Ana' })).rejects.toThrow(/fiado/);
    await expect(r.registerCreditPayment({ ...ana, amountCents: 0, method: 'efectivo', user: 'Ana' })).rejects.toThrow(/inválido/);
    await r.registerCreditPayment({ ...ana, amountCents: 500, method: 'efectivo', user: 'Ana' });
    await r.registerCreditPayment({ ...ana, amountCents: 300, method: 'yape', reference: 'op 77', user: 'Ana' });
    const [acc] = await r.listCreditAccounts();
    expect([acc.paidCents, acc.balanceCents]).toEqual([800, debt - 800]);
    const st = await r.creditStatement('DNI', '12345678');
    expect(st.map((e) => [e.kind, e.balanceCents])).toEqual([['venta', debt], ['abono', debt - 500], ['abono', debt - 800]]);
    expect(st[2].detail).toContain('op 77');
    // Fondo 10 + abono en efectivo 5 (la venta fiada no trae efectivo; el yape no cuenta).
    const shift = await r.closeShift({ countedCents: 1500, user: 'Ana' });
    expect(shift.closed).toMatchObject({ expectedCents: 1500, differenceCents: 0 });
    await r.registerCreditPayment({ ...ana, amountCents: debt - 800, method: 'tarjeta', user: 'Ana' });
    await expect(r.registerCreditPayment({ ...ana, amountCents: 100, method: 'efectivo', user: 'Ana' })).rejects.toThrow(/no debe/);
    const act = await r.listActivity();
    expect(act.some((x) => x.kind === 'fiado' && x.detail.includes('Abono'))).toBe(true);
  });

  it('respeta el tope por cliente', async () => {
    const r = make();
    await fiar(r, a.priceCents);
    await r.setCreditLimit({ docType: 'DNI', docNumber: '12345678', limitCents: a.priceCents * 2, user: 'Admin' });
    await fiar(r, a.priceCents);
    await expect(fiar(r, a.priceCents)).rejects.toThrow(`tope de fiado de ${formatPEN(a.priceCents * 2)}`);
    // Pagar libera espacio dentro del tope.
    await r.registerCreditPayment({ ...ana, amountCents: a.priceCents, method: 'efectivo', user: 'Admin' });
    await fiar(r, a.priceCents);
    await r.setCreditLimit({ docType: 'DNI', docNumber: '12345678', limitCents: null, user: 'Admin' });
    await fiar(r, a.priceCents * 5, 5);
    await expect(r.setCreditLimit({ docType: 'DNI', docNumber: '99999999', limitCents: 100, user: 'Admin' })).rejects.toThrow(/no encontrado/);
    await expect(r.setCreditLimit({ docType: 'DNI', docNumber: '12345678', limitCents: -1, user: 'Admin' })).rejects.toThrow(/inválido/);
  });

  it('anular baja el fiado y una devolución puede descontarse del fiado de esa venta', async () => {
    const r = make();
    const s1 = await fiar(r, a.priceCents * 2, 2);
    const s2 = await fiar(r, a.priceCents);
    const cash = await r.registerSale({ cashier: 'Caja', customer: ana, lines: [{ productId: b.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: b.priceCents }] });
    await r.returnItems({ saleId: s1.id, lines: [{ productId: a.id, quantity: 1 }], reason: 'vencido', refundMethod: 'fiado', user: 'Admin' });
    await expect(r.returnItems({ saleId: cash.id, lines: [{ productId: b.id, quantity: 1 }], reason: 'roto', refundMethod: 'fiado', user: 'Admin' })).rejects.toThrow(/no fue fiada/);
    await r.voidSale(s2.id, 'error de cobro', 'Admin');
    const [acc] = await r.listCreditAccounts();
    expect([acc.chargedCents, acc.refundedCents, acc.balanceCents]).toEqual([a.priceCents * 2, a.priceCents, a.priceCents]);
    const csv = creditToCsv([acc]);
    expect(csv.split('\r\n')[1].split(';')).toEqual(['DNI', '12345678', 'Ana Pérez', (a.priceCents * 2 / 100).toFixed(2), (a.priceCents / 100).toFixed(2), '0.00', (a.priceCents / 100).toFixed(2), '', '2026-12-16', '']);
  });

  it('migra datos v9 con lista de abonos vacía', () => {
    const s = migrateState({ version: 9, products: [], customers: [], sales: [], movements: [] });
    expect(s.version).toBe(SCHEMA_VERSION);
    expect(s.creditPayments).toEqual([]);
  });
});
