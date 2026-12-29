import { cashMovesTotals, type CashMove } from './cashMoves';
import type { CashCount } from './cashCount';
import type { Cents, Sale } from './types';
import type { CreditPayment } from './credit';

/** Turno de caja: se abre con un fondo inicial y se cierra contando el efectivo. Queda en el historial. */
export interface CashShift {
  id: string;
  openedAt: string; // ISO
  openedBy: string;
  openingFloatCents: Cents;
  closed?: {
    at: string;
    by: string;
    countedCents: Cents;
    expectedCents: Cents; // fondo + efectivo neto del turno
    differenceCents: Cents; // contado − esperado (negativo = falta)
    salesCount: number;
    note?: string;
    /** Conteo por billetes y monedas, si se contó así (bloque 55). Su total es `countedCents`. */
    count?: CashCount;
  };
}

export interface ShiftCash {
  salesCount: number;
  cashInCents: Cents; // efectivo aplicado de las ventas vigentes del turno (sin el vuelto)
  cashRefundCents: Cents; // reembolsos en efectivo hechos durante el turno
  creditCashCents: Cents; // abonos de fiado pagados en efectivo durante el turno (bloque 58)
  movesInCents: Cents; // entradas de efectivo que no son ventas (bloque 65)
  movesOutCents: Cents; // salidas de efectivo que no son reembolsos (bloque 65)
  expectedCents: Cents; // fondo + entradas + abonos en efectivo + entradas − reembolsos − salidas
}

/**
 * Efectivo de un turno entre dos instantes [desde, hasta). Mismas reglas que el cierre del día:
 * anuladas no suman y las devoluciones cuentan cuando se hicieron.
 */
export function shiftCash(sales: Sale[], openingFloatCents: Cents, fromIso: string, toIso: string, creditPayments: CreditPayment[] = [], cashMoves: CashMove[] = []): ShiftCash {
  const inside = (iso: string) => iso >= fromIso && iso < toIso;
  let salesCount = 0;
  let cashInCents = 0;
  let cashRefundCents = 0;
  for (const s of sales) {
    if (s.status === 'completed' && inside(s.createdAt)) {
      salesCount++;
      for (const p of s.payments) if (p.method === 'efectivo') cashInCents += p.amountCents;
    }
    for (const r of s.returns ?? []) if (r.refundMethod === 'efectivo' && inside(r.at)) cashRefundCents += r.refundCents;
  }
  let creditCashCents = 0;
  for (const p of creditPayments) if (p.method === 'efectivo' && inside(p.at)) creditCashCents += p.amountCents;
  const moves = cashMovesTotals(cashMoves, inside);
  return {
    salesCount,
    cashInCents,
    cashRefundCents,
    creditCashCents,
    movesInCents: moves.inCents,
    movesOutCents: moves.outCents,
    expectedCents: openingFloatCents + cashInCents + creditCashCents + moves.inCents - cashRefundCents - moves.outCents,
  };
}

/**
 * Instante de apertura de un turno nuevo (bloque 216). El efectivo de un turno se cuenta por intervalo [apertura, …):
 * si el turno anterior se cerró en el mismo milisegundo (o el reloj del equipo retrocedió), lo de ese turno
 * (reembolsos, salidas) caería dentro del nuevo. Se abre 1 ms después del último cierre si hace falta.
 */
export function shiftOpeningAt(now: Date, shifts: readonly CashShift[]): string {
  let at = now.getTime();
  for (const s of shifts) if (s.closed) at = Math.max(at, Date.parse(s.closed.at) + 1);
  return new Date(at).toISOString();
}

export function differenceLabel(diff: Cents, fmt: (c: Cents) => string): string {
  return diff === 0 ? 'Cuadra exacto' : diff > 0 ? `Sobra ${fmt(diff)}` : `Falta ${fmt(-diff)}`;
}
