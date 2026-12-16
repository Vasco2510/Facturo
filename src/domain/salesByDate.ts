// Ventas por fecha (bloque 100): cada día del período, también los días sin ventas (en cero).
// Usa el mismo cálculo del reporte de ventas (neto ya sin descuentos ni lo devuelto de cada venta; ganancia solo con costo).
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { salesReport } from './reports';
import { addDays } from './velocity';
import type { Cents, Product, Sale } from './types';

export const MAX_DATE_DAYS = 366;

export interface DateRow {
  day: string;
  tickets: number;
  netCents: Cents;
  avgCents: Cents | null; // ticket promedio, redondeado
  itemsPerTicket: number | null; // unidades vendidas (productos por unidad) por ticket, un decimal
  marginCents: Cents | null; // ganancia de lo que tiene costo; null si nada vendido tiene costo
}

export interface SalesByDate {
  rows: DateRow[]; // del más viejo al más nuevo
  total: Omit<DateRow, 'day'>;
  truncated: boolean; // el período pasaba de MAX_DATE_DAYS
}

function row(sales: Sale[], products: Product[], from: string, to: string, dayOf: (iso: string) => string, units: Set<string>): Omit<DateRow, 'day'> {
  const r = salesReport(sales, products, from, to, dayOf);
  const items = r.byProduct.filter((p) => units.has(p.productId)).reduce((a, p) => a + p.quantity, 0);
  return {
    tickets: r.salesCount,
    netCents: r.netCents,
    avgCents: r.salesCount > 0 ? Math.round(r.netCents / r.salesCount) : null,
    itemsPerTicket: r.salesCount > 0 ? Math.round((items / r.salesCount) * 10) / 10 : null,
    marginCents: r.byProduct.some((p) => p.marginCents != null) ? r.margin.marginCents : null,
  };
}

export function salesByDate(sales: Sale[], products: Product[], from: string, to: string, dayOf: (iso: string) => string = localDayKey): SalesByDate {
  const units = new Set(products.filter((p) => p.unit !== 'kg').map((p) => p.id));
  const byDay = new Map<string, Sale[]>();
  for (const s of sales) {
    const d = dayOf(s.createdAt);
    if (d < from || d > to) continue;
    const list = byDay.get(d);
    if (list) list.push(s);
    else byDay.set(d, [s]);
  }
  const rows: DateRow[] = [];
  let truncated = false;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (rows.length >= MAX_DATE_DAYS) {
      truncated = true;
      break;
    }
    rows.push({ day: d, ...row(byDay.get(d) ?? [], products, d, d, dayOf, units) });
  }
  const last = rows.length ? rows[rows.length - 1].day : to;
  return { rows, total: row([...byDay.values()].flat(), products, from, last, dayOf, units), truncated };
}

export const DATE_HEADER = ['fecha', 'tickets', 'neto', 'ticket_promedio', 'unidades_por_ticket', 'ganancia'];

export function salesByDateToCsv(r: SalesByDate): string {
  const out = [csvRow(DATE_HEADER)];
  for (const x of r.rows) {
    out.push(csvRow([x.day, x.tickets, amount(x.netCents), x.avgCents == null ? '' : amount(x.avgCents), x.itemsPerTicket == null ? '' : x.itemsPerTicket.toFixed(1),
      x.marginCents == null ? '' : Number(amount(x.marginCents))]));
  }
  return BOM + out.join('\r\n') + '\r\n';
}
