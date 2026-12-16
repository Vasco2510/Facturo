import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { linePaidCents } from './returns';
import type { Cents, Sale } from './types';

/**
 * Ventas por cajero (bloque 77), para un rango de días locales [from, to].
 * - Ventas, neto, descuentos y ticket promedio salen de las ventas vigentes que ese cajero cobró en el rango,
 *   contadas igual que el reporte de ventas: la suma del neto de todos los cajeros es el neto del reporte.
 * - Anulaciones: ventas que ese cajero cobró en el rango y luego se anularon (cuántas y por cuánto).
 * - Devoluciones: las que esa persona registró en el rango, sea de quien sea la venta (cuántas y cuánto devolvió).
 */
export interface CashierRow {
  cashier: string;
  salesCount: number;
  netCents: Cents;
  averageTicketCents: Cents | null;
  discountCents: Cents;
  voidedCount: number;
  voidedCents: Cents;
  returnsCount: number;
  refundsCents: Cents;
}

export interface CashierReport {
  rows: CashierRow[]; // de mayor a menor neto
  total: CashierRow; // cashier = 'Total'
}

const empty = (cashier: string): CashierRow => ({
  cashier, salesCount: 0, netCents: 0, averageTicketCents: null, discountCents: 0, voidedCount: 0, voidedCents: 0, returnsCount: 0, refundsCents: 0,
});

const name = (s: string) => s.trim() || 'Sin nombre';

export function cashierReport(sales: Sale[], from: string, to: string, dayOf: (iso: string) => string = localDayKey): CashierReport {
  const rows = new Map<string, CashierRow>();
  const row = (who: string) => {
    const key = name(who);
    let r = rows.get(key);
    if (!r) rows.set(key, (r = empty(key)));
    return r;
  };
  const inRange = (iso: string) => {
    const d = dayOf(iso);
    return d >= from && d <= to;
  };

  for (const s of sales) {
    if (inRange(s.createdAt)) {
      const r = row(s.cashier);
      if (s.status === 'voided') {
        r.voidedCount++;
        r.voidedCents += s.totalCents;
      } else if (s.status === 'completed') {
        const paid = linePaidCents(s);
        r.salesCount++;
        r.discountCents += s.lines.reduce((sum, l, i) => sum + l.lineTotalCents - paid[i], 0);
        r.netCents += paid.reduce((a, b) => a + b, 0) - (s.returns ?? []).reduce((sum, ret) => sum + ret.lines.reduce((a, l) => a + l.amountCents, 0), 0);
      }
    }
    for (const ret of s.returns ?? []) {
      if (!inRange(ret.at)) continue;
      const r = row(ret.user);
      r.returnsCount++;
      r.refundsCents += ret.refundCents;
    }
  }

  const list = [...rows.values()];
  for (const r of list) r.averageTicketCents = r.salesCount > 0 ? Math.round(r.netCents / r.salesCount) : null;
  list.sort((a, b) => b.netCents - a.netCents || a.cashier.localeCompare(b.cashier, 'es'));

  const total = empty('Total');
  for (const r of list) {
    total.salesCount += r.salesCount;
    total.netCents += r.netCents;
    total.discountCents += r.discountCents;
    total.voidedCount += r.voidedCount;
    total.voidedCents += r.voidedCents;
    total.returnsCount += r.returnsCount;
    total.refundsCents += r.refundsCents;
  }
  total.averageTicketCents = total.salesCount > 0 ? Math.round(total.netCents / total.salesCount) : null;
  return { rows: list, total };
}

export const CASHIER_HEADER = ['cajero', 'ventas', 'monto_neto', 'ticket_promedio', 'descuentos', 'anuladas', 'monto_anulado', 'devoluciones', 'monto_devuelto'];

export function cashierReportToCsv(r: CashierReport): string {
  const lines = [csvRow(CASHIER_HEADER)];
  for (const c of [...r.rows, r.total]) {
    lines.push(csvRow([
      c.cashier, c.salesCount, amount(c.netCents), c.averageTicketCents == null ? '' : amount(c.averageTicketCents), amount(c.discountCents),
      c.voidedCount, amount(c.voidedCents), c.returnsCount, amount(c.refundsCents),
    ]));
  }
  return BOM + lines.join('\r\n') + '\r\n';
}
