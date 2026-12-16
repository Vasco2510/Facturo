import { localDayKey } from './closing';
import { linePaidCents } from './returns';
import type { Cents, Sale } from './types';
import { WEEKDAY_LABELS, weekdayOf } from './weekday';

/**
 * Mapa de calor día × hora (bloque 90): el neto de cada casilla (lunes a domingo × hora local) en [from, to].
 * Cuenta igual que el reporte de ventas: vigentes, con descuentos, menos lo devuelto de cada venta.
 * Las horas mostradas van de la primera a la última con ventas, para que la tabla quepa en pantalla.
 */
export interface Heatmap {
  hours: number[]; // horas que se muestran (columnas)
  rows: { weekday: number; label: string; cells: { hour: number; count: number; netCents: Cents; level: number }[] }[];
  maxCents: Cents;
  peak: { weekday: number; label: string; hour: number; netCents: Cents } | null;
}

export const HEAT_LEVELS = 4; // 0 = sin ventas; 1 a 4 de menos a más

export function heatmap(
  sales: Sale[],
  from: string,
  to: string,
  dayOf: (iso: string) => string = localDayKey,
  hourOf: (iso: string) => number = (iso) => new Date(iso).getHours(),
): Heatmap {
  const net = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const count = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const d = dayOf(s.createdAt);
    if (d < from || d > to) continue;
    const w = weekdayOf(d) - 1;
    const h = hourOf(s.createdAt);
    const refunded = (s.returns ?? []).reduce((a, r) => a + r.lines.reduce((b, l) => b + l.amountCents, 0), 0);
    net[w][h] += linePaidCents(s).reduce((a, b) => a + b, 0) - refunded;
    count[w][h]++;
  }
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) => count.some((row) => row[h] > 0));
  const hours = used.length ? Array.from({ length: used[used.length - 1] - used[0] + 1 }, (_, i) => used[0] + i) : [];
  let maxCents = 0;
  let peak: Heatmap['peak'] = null;
  for (let w = 0; w < 7; w++)
    for (const h of hours)
      if (count[w][h] > 0 && (peak == null || net[w][h] > peak.netCents)) peak = { weekday: w + 1, label: WEEKDAY_LABELS[w], hour: h, netCents: net[w][h] };
  maxCents = peak ? Math.max(0, peak.netCents) : 0;
  const level = (c: number, n: number) => (c === 0 ? 0 : maxCents <= 0 || n <= 0 ? 1 : Math.max(1, Math.ceil((n / maxCents) * HEAT_LEVELS)));
  const rows = WEEKDAY_LABELS.map((label, w) => ({
    weekday: w + 1,
    label,
    cells: hours.map((hour) => ({ hour, count: count[w][hour], netCents: net[w][hour], level: level(count[w][hour], net[w][hour]) })),
  }));
  return { hours, rows, maxCents, peak };
}
