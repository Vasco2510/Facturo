import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import { SEED_PRODUCTS } from './seed';

const [a] = SEED_PRODUCTS;
const make = () => {
  let n = 0;
  let t = Date.parse('2026-12-16T13:00:00Z');
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 60_000)) });
};

describe('entradas y salidas de efectivo en el repositorio (bloque 65)', () => {
  it('piden un turno abierto, cuentan en el cierre y quedan en la bitácora', async () => {
    const r = make();
    await expect(r.registerCashMove({ direction: 'in', amountCents: 100, reason: 'Cambio', user: 'Ana' })).rejects.toThrow(/turno/);
    await r.openShift({ openingFloatCents: 1000, user: 'Ana' });
    await r.registerSale({ cashier: 'Caja', customer: null, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: a.priceCents }] });
    await expect(r.registerCashMove({ direction: 'out', amountCents: 1000 + a.priceCents + 1, reason: 'Pago', user: 'Ana' })).rejects.toThrow(/no alcanza/);
    await r.registerCashMove({ direction: 'out', amountCents: 700, reason: '  Pago a proveedor ', user: 'Ana' });
    await r.registerCashMove({ direction: 'in', amountCents: 200, reason: 'Cambio traído del banco', user: 'Ana' });
    const moves = await r.listCashMoves();
    expect(moves.map((m) => m.reason)).toEqual(['Pago a proveedor', 'Cambio traído del banco']);
    const expected = 1000 + a.priceCents - 700 + 200;
    const closed = await r.closeShift({ countedCents: expected, user: 'Ana' });
    expect(closed.closed).toMatchObject({ expectedCents: expected, differenceCents: 0 });
    const log = await r.listActivity();
    expect(log.some((e) => e.kind === 'turno' && /^Salió S\/\s7\.00 de la caja: Pago a proveedor$/.test(e.detail))).toBe(true);
    await expect(r.registerCashMove({ direction: 'in', amountCents: 100, reason: 'Cambio', user: 'Ana' })).rejects.toThrow(/turno/);
  });
});
