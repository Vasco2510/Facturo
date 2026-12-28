import { describe, expect, it } from 'vitest';
import { shiftCash, shiftOpeningAt, type CashShift } from './shifts';
import type { CashMove } from './cashMoves';

const closedAt = '2026-12-28T00:19:11.000Z';
const prev: CashShift = {
  id: 't1', openedAt: '2026-12-27T13:00:00.000Z', openedBy: 'Ana', openingFloatCents: 5000,
  closed: { at: closedAt, by: 'Ana', countedCents: 7500, expectedCents: 7500, differenceCents: 0, salesCount: 1 },
};

describe('apertura de un turno (bloque 216)', () => {
  it('con el reloj ya pasado el cierre, abre en «ahora»', () => {
    expect(shiftOpeningAt(new Date('2026-12-28T08:00:00.000Z'), [prev])).toBe('2026-12-28T08:00:00.000Z');
    expect(shiftOpeningAt(new Date('2026-12-28T08:00:00.000Z'), [])).toBe('2026-12-28T08:00:00.000Z');
  });

  it('en el mismo milisegundo del cierre (o con el reloj atrasado) abre 1 ms después', () => {
    expect(shiftOpeningAt(new Date(closedAt), [prev])).toBe('2026-12-28T00:19:11.001Z');
    expect(shiftOpeningAt(new Date('2026-12-27T23:00:00.000Z'), [prev])).toBe('2026-12-28T00:19:11.001Z');
  });

  it('así una salida del turno cerrado en ese milisegundo no cuenta en el nuevo (falló en CI)', () => {
    const out: CashMove = { id: 'm', shiftId: 't1', at: closedAt, direction: 'out', amountCents: 500, reason: 'Compra menor', user: 'Ana' };
    const openedAt = shiftOpeningAt(new Date(closedAt), [prev]);
    expect(shiftCash([], 1000, openedAt, openedAt + '\uffff', [], [out]).expectedCents).toBe(1000);
  });
});
