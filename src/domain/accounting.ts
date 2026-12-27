import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { splitIGV } from './money';
import { PAYMENT_METHODS } from './payment';
import type { Cents, PaymentMethod, Sale } from './types';

/** Una fila del resumen para el contador: un día (o el total del mes). Montos en céntimos, con IGV incluido. */
export interface AccountingRow {
  day: string; // AAAA-MM-DD, o 'TOTAL'
  salesCount: number; // ventas vigentes hechas ese día
  baseCents: Cents; // op. gravada de esas ventas
  igvCents: Cents;
  totalCents: Cents;
  voidedCount: number; // ventas hechas ese día que luego se anularon
  voidedCents: Cents;
  refundsCount: number; // devoluciones hechas ese día (de ventas de cualquier día)
  refundsCents: Cents;
  refundBaseCents: Cents;
  refundIgvCents: Cents;
  netCents: Cents; // total − devuelto
  byMethod: Record<PaymentMethod, Cents>; // lo cobrado ese día por medio de pago (sin el vuelto)
}

export interface AccountingSummary {
  month: string; // AAAA-MM
  days: AccountingRow[]; // solo los días con movimiento, en orden
  total: AccountingRow;
}

const emptyMethods = (): Record<PaymentMethod, Cents> =>
  Object.fromEntries(PAYMENT_METHODS.map((m) => [m.id, 0])) as Record<PaymentMethod, Cents>;

const emptyRow = (day: string): AccountingRow => ({
  day, salesCount: 0, baseCents: 0, igvCents: 0, totalCents: 0, voidedCount: 0, voidedCents: 0,
  refundsCount: 0, refundsCents: 0, refundBaseCents: 0, refundIgvCents: 0, netCents: 0, byMethod: emptyMethods(),
});

/**
 * Resumen interno de un mes, un día por fila. Las ventas cuentan el día en que se hicieron; una venta anulada
 * no suma y se cuenta aparte. Las devoluciones cuentan el día en que se hicieron, aunque la venta sea de antes,
 * y su IGV sale del monto devuelto. No reemplaza la boleta electrónica ni el registro de ventas de SUNAT.
 */
export function accountingSummary(sales: Sale[], month: string, dayOf: (iso: string) => string = localDayKey): AccountingSummary {
  const rows = new Map<string, AccountingRow>();
  const row = (day: string) => {
    let r = rows.get(day);
    if (!r) rows.set(day, (r = emptyRow(day)));
    return r;
  };
  const inMonth = (day: string) => day.slice(0, 7) === month;

  for (const s of sales) {
    const day = dayOf(s.createdAt);
    if (inMonth(day)) {
      const r = row(day);
      if (s.status === 'completed') {
        r.salesCount++;
        r.baseCents += s.subtotalCents;
        r.igvCents += s.taxCents;
        r.totalCents += s.totalCents;
        for (const p of s.payments) r.byMethod[p.method] = (r.byMethod[p.method] ?? 0) + p.amountCents;
      } else {
        r.voidedCount++;
        r.voidedCents += s.totalCents;
      }
    }
    if (s.status !== 'completed') continue;
    for (const ret of s.returns ?? []) {
      const rday = dayOf(ret.at);
      if (!inMonth(rday)) continue;
      const r = row(rday);
      const split = splitIGV(ret.refundCents);
      r.refundsCount++;
      r.refundsCents += ret.refundCents;
      r.refundBaseCents += split.subtotalCents;
      r.refundIgvCents += split.taxCents;
    }
  }

  const days = [...rows.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  const total = emptyRow('TOTAL');
  for (const d of days) {
    d.netCents = d.totalCents - d.refundsCents;
    for (const k of ['salesCount', 'baseCents', 'igvCents', 'totalCents', 'voidedCount', 'voidedCents', 'refundsCount', 'refundsCents', 'refundBaseCents', 'refundIgvCents', 'netCents'] as const) {
      total[k] += d[k];
    }
    for (const m of PAYMENT_METHODS) total.byMethod[m.id] += d.byMethod[m.id];
  }
  return { month, days, total };
}

export const ACCOUNTING_HEADER = [
  'dia', 'ventas', 'base_imponible', 'igv', 'total', 'anuladas', 'monto_anulado', 'devoluciones', 'monto_devuelto',
  'base_devuelta', 'igv_devuelto', 'neto', ...PAYMENT_METHODS.map((m) => m.id),
];

/** El resumen en CSV (; y BOM, como las demás exportaciones), con la fila TOTAL al final. */
export function accountingToCsv(s: AccountingSummary): string {
  const line = (r: AccountingRow) =>
    csvRow([
      r.day, r.salesCount, amount(r.baseCents), amount(r.igvCents), amount(r.totalCents), r.voidedCount, amount(r.voidedCents),
      r.refundsCount, amount(r.refundsCents), amount(r.refundBaseCents), amount(r.refundIgvCents), amount(r.netCents),
      ...PAYMENT_METHODS.map((m) => amount(r.byMethod[m.id])),
    ]);
  return BOM + [csvRow(ACCOUNTING_HEADER), ...s.days.map(line), line(s.total)].join('\r\n') + '\r\n';
}

/** Mes anterior y siguiente de un AAAA-MM. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Nombres de los meses en español, fijos: el mes del contador no depende del idioma del equipo (bloque 212, T7). */
export const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'] as const;

/** «2026-12» → «diciembre 2026». */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTH_NAMES[m - 1] ?? month} ${y}`;
}

/** Los últimos `count` meses hasta `current` (incluido), del más nuevo al más viejo, para elegir en una lista. */
export function recentMonths(current: string, count = 24): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(current, -i));
}
