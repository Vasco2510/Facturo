import { describe, expect, it } from 'vitest';
import { cashMoveProblem, cashMoveText } from './cashMoves';
import { shiftCash } from './shifts';

describe('entradas y salidas de efectivo (bloque 65)', () => {
  it('valida monto, motivo y que la salida no pase lo que hay', () => {
    expect(cashMoveProblem({ direction: 'out', amountCents: 0, reason: 'Pago' }, 1000)).toMatch(/Monto/);
    expect(cashMoveProblem({ direction: 'out', amountCents: 100, reason: ' x ' }, 1000)).toMatch(/motivo/);
    expect(cashMoveProblem({ direction: 'out', amountCents: 1500, reason: 'Pago a proveedor' }, 1000)).toMatch(/no alcanza/);
    expect(cashMoveProblem({ direction: 'in', amountCents: 1500, reason: 'Cambio del banco' }, 0)).toBeNull();
    expect(cashMoveProblem({ direction: 'up', amountCents: 1, reason: 'abc' }, 10)).toMatch(/Elige/);
    expect(cashMoveText({ direction: 'out', amountCents: 2500, reason: 'Pago a proveedor' })).toMatch(/^Salió S\/\s25\.00 de la caja: Pago a proveedor$/);
  });

  it('el esperado del turno las suma y resta solo dentro del turno', () => {
    const moves = [
      { id: '1', at: '2026-12-16T10:00:00Z', shiftId: 's', direction: 'out' as const, amountCents: 300, reason: 'a', user: 'A' },
      { id: '2', at: '2026-12-16T11:00:00Z', shiftId: 's', direction: 'in' as const, amountCents: 1000, reason: 'b', user: 'A' },
      { id: '3', at: '2026-12-16T20:00:00Z', shiftId: 't', direction: 'out' as const, amountCents: 50, reason: 'c', user: 'A' },
    ];
    const c = shiftCash([], 500, '2026-12-16T09:00:00Z', '2026-12-16T12:00:00Z', [], moves);
    expect(c).toMatchObject({ movesInCents: 1000, movesOutCents: 300, expectedCents: 1200 });
  });
});
