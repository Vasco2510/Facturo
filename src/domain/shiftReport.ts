import { localDayKey } from './closing';
import { BOM, amount, csvRow } from './csv';
import type { CashShift } from './shifts';
import type { Cents } from './types';

/**
 * Turnos y diferencias de caja (bloque 96): turnos cerrados cuyo cierre cae en [from, to] (días locales).
 * Por cajero (quien abrió el turno): cuántos turnos, cuántos cuadraron, lo que faltó, lo que sobró y la suma.
 */
export interface ShiftCashierRow {
  cashier: string;
  shifts: number;
  exact: number;
  shortCents: Cents; // suma de faltantes, en positivo
  overCents: Cents; // suma de sobrantes
  netCents: Cents; // sobrantes − faltantes
}

export interface ShiftReport {
  shifts: CashShift[]; // cerrados del período, del más nuevo al más viejo
  byCashier: ShiftCashierRow[]; // primero quien más faltante tiene
  total: Omit<ShiftCashierRow, 'cashier'>;
}

export function shiftReport(shifts: CashShift[], from: string, to: string, dayOf: (iso: string) => string = localDayKey): ShiftReport {
  const closed = shifts
    .filter((s) => s.closed && dayOf(s.closed.at) >= from && dayOf(s.closed.at) <= to)
    .sort((a, b) => b.closed!.at.localeCompare(a.closed!.at));
  const map = new Map<string, ShiftCashierRow>();
  const total = { shifts: 0, exact: 0, shortCents: 0, overCents: 0, netCents: 0 };
  for (const s of closed) {
    const d = s.closed!.differenceCents;
    const row = map.get(s.openedBy) ?? { cashier: s.openedBy, shifts: 0, exact: 0, shortCents: 0, overCents: 0, netCents: 0 };
    for (const r of [row, total]) {
      r.shifts++;
      if (d === 0) r.exact++;
      if (d < 0) r.shortCents += -d;
      if (d > 0) r.overCents += d;
      r.netCents += d;
    }
    map.set(s.openedBy, row);
  }
  const byCashier = [...map.values()].sort((a, b) => b.shortCents - a.shortCents || a.cashier.localeCompare(b.cashier, 'es'));
  return { shifts: closed, byCashier, total };
}

export const SHIFTS_HEADER = ['cierre', 'abrio', 'cerro', 'fondo', 'esperado', 'contado', 'diferencia', 'ventas', 'nota'];

export function shiftsToCsv(r: ShiftReport, dayOf: (iso: string) => string = localDayKey): string {
  const out = [csvRow(SHIFTS_HEADER)];
  for (const s of r.shifts) {
    const c = s.closed!;
    out.push(csvRow([dayOf(c.at), s.openedBy, c.by, amount(s.openingFloatCents), amount(c.expectedCents), amount(c.countedCents), Number(amount(c.differenceCents)), c.salesCount, c.note ?? '']));
  }
  return BOM + out.join('\r\n') + '\r\n';
}
