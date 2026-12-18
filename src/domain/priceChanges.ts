import { labelOrId } from './productProfile';
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import type { Cents, PriceChange, Product } from './types';

/** Reporte de cambios de precio (bloque 83): qué precio cambió, de cuánto a cuánto, quién y cuándo. */
export interface PriceChangeRow {
  id: string;
  productId: string;
  name: string;
  barcode: string;
  oldPriceCents: Cents;
  newPriceCents: Cents;
  changePct: number | null; // con un decimal; null si el precio anterior era 0
  user: string;
  createdAt: string;
}

export interface PriceChangeSummary {
  count: number;
  ups: number;
  downs: number;
  products: number;
}

export interface PriceChangeFilter {
  from: string;
  to: string;
  productId?: string;
}

export function priceChangePct(oldCents: Cents, newCents: Cents): number | null {
  return oldCents > 0 ? Math.round(((newCents - oldCents) / oldCents) * 1000) / 10 : null;
}

/** Cambios del período [from, to] (días locales), del más nuevo al más viejo. Los que no cambian el precio no cuentan. */
export function priceChangeReport(changes: PriceChange[], products: Product[], f: PriceChangeFilter, dayOf: (iso: string) => string = localDayKey): PriceChangeRow[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return changes
    .filter((c) => c.oldPriceCents !== c.newPriceCents && (!f.productId || c.productId === f.productId))
    .filter((c) => {
      const d = dayOf(c.createdAt);
      return d >= f.from && d <= f.to;
    })
    .map((c) => {
      const p = byId.get(c.productId);
      return {
        id: c.id,
        productId: c.productId,
        name: labelOrId(p, 'Producto borrado'),
        barcode: p?.barcode ?? '',
        oldPriceCents: c.oldPriceCents,
        newPriceCents: c.newPriceCents,
        changePct: priceChangePct(c.oldPriceCents, c.newPriceCents),
        user: c.user,
        createdAt: c.createdAt,
      };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

export function priceChangeSummary(rows: PriceChangeRow[]): PriceChangeSummary {
  return {
    count: rows.length,
    ups: rows.filter((r) => r.newPriceCents > r.oldPriceCents).length,
    downs: rows.filter((r) => r.newPriceCents < r.oldPriceCents).length,
    products: new Set(rows.map((r) => r.productId)).size,
  };
}

export const PRICE_CHANGES_HEADER = ['fecha', 'hora', 'codigo', 'producto', 'precio_antes', 'precio_despues', 'cambio_pct', 'usuario'];

const localTime = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function priceChangesToCsv(rows: PriceChangeRow[], dayOf: (iso: string) => string = localDayKey, timeOf: (iso: string) => string = localTime): string {
  const out = [csvRow(PRICE_CHANGES_HEADER)];
  for (const r of rows) {
    out.push(csvRow([dayOf(r.createdAt), timeOf(r.createdAt), r.barcode, r.name, amount(r.oldPriceCents), amount(r.newPriceCents), r.changePct, r.user]));
  }
  return BOM + out.join('\r\n') + '\r\n';
}
