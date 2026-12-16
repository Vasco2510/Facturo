import { localDayKey } from './closing';
import { BOM, amount, csvRow } from './csv';
import type { CustomerSummary } from './customers';
import { daysWithoutSale } from './inventoryValue';

/**
 * Clientes que dejaron de venir (bloque 91): compraron 2 o más veces (ventas vigentes) y su última compra
 * es de antes de hoy menos N días (el mismo corte que "sin movimiento"). Primero los que más gastaron.
 */
export interface LapsedRow extends CustomerSummary {
  daysAway: number;
}

export const DEFAULT_LAPSED_DAYS = 30;
export const MIN_VISITS = 2;

export function lapsedDaysProblem(days: number): string | null {
  return Number.isInteger(days) && days >= 7 && days <= 365 ? null : 'Elige entre 7 y 365 días';
}

export function lapsedCustomers(rows: CustomerSummary[], today: string, days = DEFAULT_LAPSED_DAYS, dayOf: (iso: string) => string = localDayKey): LapsedRow[] {
  const out: LapsedRow[] = [];
  for (const r of rows) {
    if (r.salesCount < MIN_VISITS || !r.lastAt) continue;
    const away = daysWithoutSale(r.lastAt, today, dayOf)!;
    if (away > days) out.push({ ...r, daysAway: away });
  }
  return out.sort((a, b) => b.spentCents - a.spentCents || a.daysAway - b.daysAway || a.customer.docNumber.localeCompare(b.customer.docNumber));
}

export const LAPSED_HEADER = ['doc_tipo', 'doc_numero', 'nombre', 'compras', 'gastado', 'ultima_compra', 'dias_sin_venir'];

export function lapsedToCsv(rows: LapsedRow[], dayOf: (iso: string) => string = localDayKey): string {
  const out = [csvRow(LAPSED_HEADER)];
  for (const r of rows) out.push(csvRow([r.customer.docType, r.customer.docNumber, r.customer.name ?? '', r.salesCount, amount(r.spentCents), dayOf(r.lastAt!), r.daysAway]));
  return BOM + out.join('\r\n') + '\r\n';
}
