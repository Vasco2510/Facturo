import { formatPEN } from './money';
import type { Cents } from './types';

/** Entradas y salidas de efectivo del turno que no son ventas (bloque 65). */
export interface CashMove {
  id: string;
  at: string; // ISO
  shiftId: string;
  direction: 'in' | 'out';
  amountCents: Cents; // positivo
  reason: string;
  user: string;
  /** Pago en efectivo a un proveedor (bloque 127): no es gasto del día, la compra ya se contó al aplicar el comprobante. */
  supplierPaymentId?: string;
}

export const CASH_MOVE_SUGGESTIONS = {
  out: ['Pago a proveedor', 'Compra menor', 'Retiro del dueño', 'Pago de servicio'],
  in: ['Cambio traído del banco', 'Aporte del dueño', 'Devolución de un proveedor'],
};

export const MAX_CASH_MOVE_CENTS = 1_000_000;

/** `availableCents`: efectivo que debería haber ahora en la caja (una salida no puede pasarlo). */
export function cashMoveProblem(input: { direction: string; amountCents: number; reason: string }, availableCents: Cents): string | null {
  if (input.direction !== 'in' && input.direction !== 'out') return 'Elige si entra o sale dinero';
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > MAX_CASH_MOVE_CENTS) return 'Monto inválido';
  const reason = input.reason.trim();
  if (reason.length < 3) return 'Escribe el motivo';
  if (reason.length > 120) return 'El motivo es muy largo (máx. 120 caracteres)';
  if (input.direction === 'out' && input.amountCents > availableCents) return `En la caja debería haber ${formatPEN(Math.max(0, availableCents))}: no alcanza para esa salida`;
  return null;
}

export function cashMovesTotals(moves: CashMove[], inside: (iso: string) => boolean): { inCents: Cents; outCents: Cents; count: number } {
  let inCents = 0;
  let outCents = 0;
  let count = 0;
  for (const m of moves) {
    if (!inside(m.at)) continue;
    count++;
    if (m.direction === 'in') inCents += m.amountCents;
    else outCents += m.amountCents;
  }
  return { inCents, outCents, count };
}

export const cashMoveText = (m: Pick<CashMove, 'direction' | 'amountCents' | 'reason'>) =>
  `${m.direction === 'in' ? 'Entró' : 'Salió'} ${formatPEN(m.amountCents)} de la caja: ${m.reason}`;
