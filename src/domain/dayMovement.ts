import type { CashMove } from './cashMoves';
import { dailySummary, localDayKey } from './closing';
import { changePct } from './compare';
import type { CreditPayment } from './credit';
import { hasAmounts, type PurchaseDoc } from './purchaseDocs';
import { purchasesReport } from './purchases';
import type { Cents, PaymentMethod, Product, Sale, StockMovement } from './types';

/**
 * Movimiento del día (bloque 122): el inicio de Cuentas. Junta en un tablero lo que pasó en un día local
 * (ventas, cobros por medio, fiado y abonos, entradas y salidas de efectivo, compras y gastos) y lo compara
 * con ayer y con el mismo día de la semana pasada. Función pura: los días salen de `dayOf` (inyectable en pruebas).
 *
 * De dónde sale cada cosa, por ahora:
 * - Compras: los comprobantes de compra aplicados ese día (bloque 125), por su total con IGV, más las recepciones de
 *   mercadería sueltas del día (movimientos `purchase` del kardex, `purchasesReport`), al costo actual de cada
 *   producto. Una recepción que vino de aplicar un comprobante (`receipt.purchaseDocId`) no se suma otra vez; tampoco
 *   la de un comprobante anulado. La guía de remisión no trae montos: su recepción cuenta como una suelta. Las
 *   devoluciones a proveedor no cuentan como compra.
 * - Gastos: las salidas de efectivo de la caja (bloque 65), menos los retiros del dueño (no son gasto del negocio) y
 *   los pagos en efectivo a proveedores de cuentas por pagar (bloque 127: la compra ya contó al aplicarse).
 *   ENCHUFE finanzas (bloques 130–137): los pagos registrados en Finanzas (sueldos, alquiler, servicios, impuestos,
 *   extraordinarios) se sumarán aquí por su fecha de pago. Ver `DayMovementInput.expenses`.
 */

export interface DayMovementInput {
  sales: Sale[];
  creditPayments?: CreditPayment[];
  cashMoves?: CashMove[];
  movements?: StockMovement[];
  products?: Product[];
  /** Comprobantes de compra (bloque 125): cuentan los aplicados, por el día en que se aplicaron. */
  purchaseDocs?: PurchaseDoc[];
  /** Reservado para los gastos registrados en Finanzas (bloques 130–137); hoy no se usa. */
  expenses?: never[];
}

export interface DayFigures {
  day: string;
  salesCount: number;
  grossCents: Cents;
  refundsCents: Cents;
  netCents: Cents;
  /** Cobrado por medio (neto de reembolsos), sin el fiado; incluye los abonos de fiado recibidos ese día. */
  collected: { method: Exclude<PaymentMethod, 'fiado'>; salesCents: Cents; creditPaidCents: Cents; totalCents: Cents }[];
  collectedCents: Cents;
  credit: { soldCents: Cents; paidCents: Cents; paidCount: number };
  cash: { inCents: Cents; outCents: Cents; count: number };
  purchases: { count: number; costCents: Cents; withoutCost: number };
  expenses: { cents: Cents; count: number; byReason: { reason: string; cents: Cents; count: number }[] };
  voided: { count: number; totalCents: Cents };
}

export type DayMetricKey = 'ventas' | 'neto' | 'cobrado' | 'fiado' | 'abonos' | 'compras' | 'gastos';

export interface DayComparisonRow {
  key: DayMetricKey;
  label: string;
  money: boolean;
  current: number;
  yesterday: number;
  lastWeek: number;
  /** % de cambio con un decimal; null si el otro día fue 0. */
  vsYesterdayPct: number | null;
  vsLastWeekPct: number | null;
}

export interface DayMovement {
  today: DayFigures;
  yesterday: DayFigures;
  lastWeek: DayFigures;
  comparison: DayComparisonRow[];
}

const DAY_MS = 86_400_000;

/** Suma días a 'AAAA-MM-DD' (calendario, sin horas). */
export function shiftDay(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

/** ¿Esta salida de efectivo es un retiro del dueño? (no es gasto del negocio). */
export function isOwnerWithdrawal(reason: string): boolean {
  return /retiro/i.test(reason) && /due[ñn]o|propietario|socio/i.test(reason);
}

/** Las cifras de un solo día. */
export function dayFigures(input: DayMovementInput, day: string, dayOf: (iso: string) => string = localDayKey): DayFigures {
  const s = dailySummary(input.sales, day, dayOf, input.creditPayments ?? [], input.cashMoves ?? []);

  const methods = new Map<Exclude<PaymentMethod, 'fiado'>, { salesCents: Cents; creditPaidCents: Cents }>();
  const bucket = (m: Exclude<PaymentMethod, 'fiado'>) => {
    let b = methods.get(m);
    if (!b) methods.set(m, (b = { salesCents: 0, creditPaidCents: 0 }));
    return b;
  };
  for (const m of s.byMethod) if (m.method !== 'fiado') bucket(m.method).salesCents += m.netCents;
  for (const p of s.credit.paidByMethod) if (p.method !== 'fiado') bucket(p.method).creditPaidCents += p.cents;
  const collected = [...methods]
    .map(([method, b]) => ({ method, ...b, totalCents: b.salesCents + b.creditPaidCents }))
    .sort((a, b) => b.totalCents - a.totalCents || a.method.localeCompare(b.method));

  // Las recepciones que vienen de un comprobante con montos (o anulado) no se cuentan: cuenta el comprobante.
  const docs = new Map((input.purchaseDocs ?? []).map((d) => [d.id, d]));
  const fromDoc = (m: StockMovement) => {
    const d = m.receipt?.purchaseDocId ? docs.get(m.receipt.purchaseDocId) : undefined;
    return !!d && (d.status === 'anulado' || hasAmounts(d.type));
  };
  const loose = (input.movements ?? []).filter((m) => !fromDoc(m));
  const { purchases: groups } = purchasesReport(loose, input.products ?? [], day, day, dayOf);
  const bought = groups.filter((g) => !g.returned);
  const appliedDocs = [...docs.values()].filter((d) => d.status === 'aplicado' && hasAmounts(d.type) && d.applied && dayOf(d.applied.at) === day);

  const reasons = new Map<string, { reason: string; cents: Cents; count: number }>();
  for (const m of input.cashMoves ?? []) {
    if (m.direction !== 'out' || dayOf(m.at) !== day || isOwnerWithdrawal(m.reason) || m.supplierPaymentId) continue;
    const reason = m.reason.trim();
    const k = reason.toLocaleLowerCase('es');
    const r = reasons.get(k) ?? { reason, cents: 0, count: 0 };
    r.cents += m.amountCents;
    r.count++;
    reasons.set(k, r);
  }
  const byReason = [...reasons.values()].sort((a, b) => b.cents - a.cents || a.reason.localeCompare(b.reason, 'es'));

  return {
    day,
    salesCount: s.count,
    grossCents: s.grossCents,
    refundsCents: s.refundsCents,
    netCents: s.netCents,
    collected,
    collectedCents: collected.reduce((t, x) => t + x.totalCents, 0),
    credit: { soldCents: s.credit.soldCents, paidCents: s.credit.paidCents, paidCount: s.credit.paidCount },
    cash: s.cashMoves,
    purchases: {
      count: bought.length + appliedDocs.length,
      costCents: bought.reduce((t, g) => t + g.costCents, 0) + appliedDocs.reduce((t, d) => t + d.totalCents, 0),
      withoutCost: bought.reduce((t, g) => t + g.withoutCost, 0),
    },
    expenses: { cents: byReason.reduce((t, r) => t + r.cents, 0), count: byReason.reduce((t, r) => t + r.count, 0), byReason },
    voided: s.voided,
  };
}

const METRICS: { key: DayMetricKey; label: string; money: boolean; of: (f: DayFigures) => number }[] = [
  { key: 'ventas', label: 'Ventas', money: false, of: (f) => f.salesCount },
  { key: 'neto', label: 'Vendido neto', money: true, of: (f) => f.netCents },
  { key: 'cobrado', label: 'Cobrado', money: true, of: (f) => f.collectedCents },
  { key: 'fiado', label: 'Fiado', money: true, of: (f) => f.credit.soldCents },
  { key: 'abonos', label: 'Abonos de fiado', money: true, of: (f) => f.credit.paidCents },
  { key: 'compras', label: 'Compras', money: true, of: (f) => f.purchases.costCents },
  { key: 'gastos', label: 'Gastos', money: true, of: (f) => f.expenses.cents },
];

/** El tablero completo: el día, ayer, el mismo día de la semana pasada y la comparación. */
export function dayMovement(input: DayMovementInput, day: string, dayOf: (iso: string) => string = localDayKey): DayMovement {
  const today = dayFigures(input, day, dayOf);
  const yesterday = dayFigures(input, shiftDay(day, -1), dayOf);
  const lastWeek = dayFigures(input, shiftDay(day, -7), dayOf);
  const comparison = METRICS.map((m) => {
    const current = m.of(today);
    const y = m.of(yesterday);
    const w = m.of(lastWeek);
    return { key: m.key, label: m.label, money: m.money, current, yesterday: y, lastWeek: w, vsYesterdayPct: changePct(current, y), vsLastWeekPct: changePct(current, w) };
  });
  return { today, yesterday, lastWeek, comparison };
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** «el martes pasado» para el día de la semana anterior. */
export function lastWeekLabel(day: string): string {
  return `el ${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} pasado`;
}
