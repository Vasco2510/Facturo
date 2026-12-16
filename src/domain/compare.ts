import type { SalesReport } from './reports';
import type { Cents } from './types';

/**
 * Comparar con el período anterior (bloque 71): el período elegido contra el del mismo largo que termina el día antes.
 * Las fechas son días 'AAAA-MM-DD' (hora de Lima, como el resto de reportes).
 */
const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function periodDays(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY) + 1;
}

export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const n = periodDays(from, to);
  const prevTo = toMs(from) - DAY;
  return { from: toDay(prevTo - (n - 1) * DAY), to: toDay(prevTo) };
}

export interface MetricChange {
  key: 'ventas' | 'neto' | 'ticket' | 'ganancia';
  label: string;
  current: number | null;
  previous: number | null;
  /** % de cambio con un decimal; null si no hay base para comparar (antes era 0 o falta el dato). */
  changePct: number | null;
  money: boolean;
}

export function changePct(current: number | null, previous: number | null): number | null {
  if (current == null || previous == null || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function averageTicket(r: SalesReport): Cents | null {
  return r.salesCount > 0 ? Math.round(r.netCents / r.salesCount) : null;
}

const profit = (r: SalesReport): Cents | null => (r.margin.pct == null ? null : r.margin.marginCents);

export function periodComparison(current: SalesReport, previous: SalesReport): MetricChange[] {
  const row = (key: MetricChange['key'], label: string, c: number | null, p: number | null, money: boolean): MetricChange => ({
    key,
    label,
    current: c,
    previous: p,
    changePct: changePct(c, p),
    money,
  });
  return [
    row('ventas', 'Ventas', current.salesCount, previous.salesCount, false),
    row('neto', 'Monto neto', current.netCents, previous.netCents, true),
    row('ticket', 'Ticket promedio', averageTicket(current), averageTicket(previous), true),
    row('ganancia', 'Ganancia', profit(current), profit(previous), true),
  ];
}

/** "+12.5 %", "−3 %", "igual" o "sin base". */
export function changeText(pct: number | null): string {
  if (pct == null) return 'sin base';
  if (pct === 0) return 'igual';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %`;
}
