import { saleDiscountCents } from './returns';
import type { CreditPayment } from './credit';
import { cashMovesTotals, type CashMove } from './cashMoves';
import type { Cents, PaymentMethod, Sale } from './types';

/** Día local "AAAA-MM-DD" de una fecha ISO, según el reloj del equipo. */
export function localDayKey(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface CashierSummary {
  cashier: string;
  count: number;
  totalCents: Cents;
}

export interface DailySummary {
  day: string;
  count: number; // ventas vigentes del día
  grossCents: Cents; // total vendido (vigentes)
  refundsCents: Cents; // devoluciones hechas ese día
  discounts: { count: number; totalCents: Cents }; // ventas vigentes con descuento y cuánto se descontó
  netCents: Cents; // vendido − devuelto
  byMethod: { method: PaymentMethod; inCents: Cents; refundCents: Cents; netCents: Cents }[];
  expectedCashCents: Cents; // efectivo que debería haber en caja (sin el fondo inicial)
  voided: { count: number; totalCents: Cents };
  byCashier: CashierSummary[];
  /** Fiado (bloque 60): lo fiado ese día (sin lo devuelto a fiado) y los abonos recibidos, por medio. */
  credit: { soldCents: Cents; paidCents: Cents; paidCount: number; paidByMethod: { method: PaymentMethod; cents: Cents }[] };
  /** Entradas y salidas de efectivo del día que no son ventas (bloque 65). */
  cashMoves: { inCents: Cents; outCents: Cents; count: number };
}

/**
 * Cierre de caja: resume las ventas de un día local.
 * - Las anuladas van aparte y no suman.
 * - El efectivo esperado usa el monto aplicado (lo recibido menos el vuelto) y resta los reembolsos en efectivo.
 * - Las devoluciones cuentan el día en que se hicieron, aunque la venta sea de otro día.
 * - Lo fiado no entra a la caja; los abonos en efectivo de ese día sí (bloque 60).
 * - Las entradas y salidas de efectivo que no son ventas también (bloque 65).
 */
export function dailySummary(sales: Sale[], day: string, dayOf: (iso: string) => string = localDayKey, creditPayments: CreditPayment[] = [], cashMoves: CashMove[] = []): DailySummary {
  const methods = new Map<PaymentMethod, { inCents: Cents; refundCents: Cents }>();
  const bucket = (m: PaymentMethod) => {
    let b = methods.get(m);
    if (!b) methods.set(m, (b = { inCents: 0, refundCents: 0 }));
    return b;
  };
  const cashiers = new Map<string, CashierSummary>();
  let count = 0;
  let grossCents = 0;
  let refundsCents = 0;
  const voided = { count: 0, totalCents: 0 };
  const discounts = { count: 0, totalCents: 0 };

  for (const s of sales) {
    if (dayOf(s.createdAt) === day) {
      if (s.status === 'voided') {
        voided.count++;
        voided.totalCents += s.totalCents;
      } else {
        count++;
        grossCents += s.totalCents;
        const d = saleDiscountCents(s);
        if (d > 0) {
          discounts.count++;
          discounts.totalCents += d;
        }
        for (const p of s.payments) bucket(p.method).inCents += p.amountCents;
        const c = cashiers.get(s.cashier) ?? { cashier: s.cashier, count: 0, totalCents: 0 };
        c.count++;
        c.totalCents += s.totalCents;
        cashiers.set(s.cashier, c);
      }
    }
    for (const r of s.returns ?? []) {
      if (dayOf(r.at) !== day) continue;
      refundsCents += r.refundCents;
      bucket(r.refundMethod).refundCents += r.refundCents;
    }
  }

  const byMethod = [...methods].map(([method, b]) => ({ method, ...b, netCents: b.inCents - b.refundCents })).sort((a, b) => b.inCents - a.inCents);
  const cash = methods.get('efectivo');
  const fiado = methods.get('fiado');
  const paid = new Map<PaymentMethod, Cents>();
  let paidCount = 0;
  for (const p of creditPayments) {
    if (dayOf(p.at) !== day) continue;
    paidCount++;
    paid.set(p.method, (paid.get(p.method) ?? 0) + p.amountCents);
  }
  const moves = cashMovesTotals(cashMoves, (iso) => dayOf(iso) === day);
  const paidByMethod = [...paid].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents);
  return {
    day,
    count,
    grossCents,
    refundsCents,
    discounts,
    netCents: grossCents - refundsCents,
    byMethod,
    expectedCashCents: (cash ? cash.inCents - cash.refundCents : 0) + (paid.get('efectivo') ?? 0) + moves.inCents - moves.outCents,
    voided,
    byCashier: [...cashiers.values()].sort((a, b) => b.totalCents - a.totalCents),
    credit: { soldCents: fiado ? fiado.inCents - fiado.refundCents : 0, paidCents: paidByMethod.reduce((t, x) => t + x.cents, 0), paidCount, paidByMethod },
    cashMoves: moves,
  };
}
