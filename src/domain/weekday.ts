import { localDayKey } from './closing';
import { linePaidCents } from './returns';
import type { Cents, Sale } from './types';

/**
 * Ventas por día de la semana (bloque 82), en un rango de días locales [from, to].
 * Cuenta igual que el reporte de ventas (vigentes, con descuentos, menos lo devuelto de cada venta).
 * Como un período puede tener más lunes que domingos, el mejor día se elige por el promedio por día.
 */
export interface WeekdayRow {
  weekday: number; // 1 = lunes … 7 = domingo
  label: string;
  days: number; // cuántos de ese día hay en el período
  salesCount: number;
  netCents: Cents;
  averageTicketCents: Cents | null;
  perDayCents: Cents | null; // neto / días; null si el período no tiene ese día
  best: boolean;
}

export const WEEKDAY_LABELS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

/** 1 = lunes … 7 = domingo, para un día YYYY-MM-DD. */
export function weekdayOf(day: string): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Cuántas veces aparece cada día de la semana en [from, to]; índice 0 = lunes. */
export function weekdayCounts(from: string, to: string): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  if (from > to) return counts;
  const total = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const first = weekdayOf(from) - 1;
  for (let i = 0; i < 7; i++) counts[(first + i) % 7] = Math.floor(total / 7) + (i < total % 7 ? 1 : 0);
  return counts;
}

export function weekdayReport(sales: Sale[], from: string, to: string, dayOf: (iso: string) => string = localDayKey): WeekdayRow[] {
  const days = weekdayCounts(from, to);
  const rows: WeekdayRow[] = WEEKDAY_LABELS.map((label, i) => ({
    weekday: i + 1, label, days: days[i], salesCount: 0, netCents: 0, averageTicketCents: null, perDayCents: null, best: false,
  }));
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const d = dayOf(s.createdAt);
    if (d < from || d > to) continue;
    const row = rows[weekdayOf(d) - 1];
    row.salesCount++;
    const refunded = (s.returns ?? []).reduce((a, r) => a + r.lines.reduce((b, l) => b + l.amountCents, 0), 0);
    row.netCents += linePaidCents(s).reduce((a, b) => a + b, 0) - refunded;
  }
  for (const r of rows) {
    r.averageTicketCents = r.salesCount ? Math.round(r.netCents / r.salesCount) : null;
    r.perDayCents = r.days ? Math.round(r.netCents / r.days) : null;
  }
  const top = rows.reduce<WeekdayRow | null>((b, r) => (r.salesCount > 0 && r.perDayCents != null && (!b || r.perDayCents > b.perDayCents!) ? r : b), null);
  if (top) top.best = true;
  return rows;
}
