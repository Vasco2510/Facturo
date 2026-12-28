import { abcAnalysis, type AbcClass } from './abc';
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { daysBetween } from './expiry';
import { productLabel } from './productProfile';
import { NO_CATEGORY, salesReport } from './reports';
import type { Cents, Product, Sale } from './types';

/**
 * Estadísticas de productos (bloque 162, Almacén › Estadísticas). Reusa `salesReport` (lo cobrado menos lo devuelto,
 * ganancia con el costo al vender) y `abcAnalysis`; agrega los productos activos que no se vendieron en el período,
 * la última venta de cada uno (de todo el historial) y los rankings de más y menos vendidos.
 */

export type StatMetric = 'unidades' | 'monto' | 'ganancia';
export type StatOrder = 'mas' | 'menos';

export const STAT_METRICS: readonly { id: StatMetric; label: string }[] = [
  { id: 'unidades', label: 'Unidades' },
  { id: 'monto', label: 'Monto' },
  { id: 'ganancia', label: 'Ganancia' },
];

export const UNSOLD_DAYS = [7, 15, 30, 60, 90] as const;
export const DEFAULT_UNSOLD_DAYS = 30;

export interface ProductStat {
  productId: string;
  name: string;
  category: string;
  quantity: number;
  netCents: Cents;
  /** null = sin costo (no se inventa la ganancia). */
  marginCents: Cents | null;
  marginPct: number | null;
  /** Clase ABC del período; los que no vendieron son C. */
  cls: AbcClass;
  stock: number;
  /** Día local de la última venta vigente, en todo el historial; null = nunca se vendió. */
  lastSoldOn: string | null;
  /** Días desde la última venta hasta `today` (null = nunca). */
  daysSinceSale: number | null;
}

export interface StatsInput {
  sales: Sale[];
  products: Product[];
  from: string;
  to: string;
  today: string;
  /** Solo esta categoría (tal como se muestra, «Sin categoría» incluida). */
  category?: string;
  dayOf?: (iso: string) => string;
}

export interface ProductStats {
  rows: ProductStat[];
  categories: string[];
  totals: { quantity: number; netCents: Cents; marginCents: Cents; withoutCost: number; sold: number; notSold: number };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function productStats(input: StatsInput): ProductStats {
  const dayOf = input.dayOf ?? localDayKey;
  const report = salesReport(input.sales, input.products, input.from, input.to, dayOf);
  const cls = new Map(abcAnalysis(report.byProduct).rows.map((r) => [r.productId, r.cls]));
  const last = new Map<string, string>();
  for (const s of input.sales) {
    if (s.status !== 'completed') continue;
    const day = dayOf(s.createdAt);
    if (day > input.today) continue;
    for (const l of s.lines) if ((last.get(l.productId) ?? '') < day) last.set(l.productId, day);
  }
  const byId = new Map(input.products.map((p) => [p.id, p]));
  const sold = new Map(report.byProduct.map((r) => [r.productId, r]));
  const ids = new Set([...report.byProduct.map((r) => r.productId), ...input.products.filter((p) => p.active && !p.combo?.length).map((p) => p.id)]);

  const all: ProductStat[] = [...ids].map((id) => {
    const r = sold.get(id);
    const p = byId.get(id);
    const lastSoldOn = last.get(id) ?? null;
    return {
      productId: id,
      name: r?.name ?? (p ? productLabel(p) : id),
      category: r?.category ?? (p?.category?.trim() || NO_CATEGORY),
      quantity: r?.quantity ?? 0,
      netCents: r?.netCents ?? 0,
      marginCents: r ? r.marginCents : p?.costCents != null ? 0 : null,
      marginPct: r?.marginPct ?? null,
      cls: cls.get(id) ?? 'C',
      stock: p?.stock ?? 0,
      lastSoldOn,
      daysSinceSale: lastSoldOn ? daysBetween(lastSoldOn, input.today) : null,
    };
  });
  const categories = [...new Set(all.map((r) => r.category))].sort((a, b) => a.localeCompare(b, 'es'));
  const rows = (input.category ? all.filter((r) => r.category === input.category) : all).sort(
    (a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name, 'es'),
  );
  const withCost = rows.filter((r) => r.marginCents != null);
  return {
    rows,
    categories,
    totals: {
      quantity: round3(rows.reduce((s, r) => s + r.quantity, 0)),
      netCents: rows.reduce((s, r) => s + r.netCents, 0),
      marginCents: withCost.reduce((s, r) => s + (r.marginCents ?? 0), 0),
      withoutCost: rows.length - withCost.length,
      sold: rows.filter((r) => r.quantity > 0).length,
      notSold: rows.filter((r) => r.quantity <= 0).length,
    },
  };
}

const metricOf = (r: ProductStat, m: StatMetric): number | null => (m === 'unidades' ? r.quantity : m === 'monto' ? r.netCents : r.marginCents);

/**
 * Ranking por unidades, monto o ganancia. «Más»: de mayor a menor, solo lo que vendió. «Menos»: de menor a mayor,
 * incluidos los que no vendieron nada (cero). Por ganancia quedan fuera los productos sin costo.
 */
export function rankProducts(rows: ProductStat[], metric: StatMetric, order: StatOrder, limit = 10): ProductStat[] {
  const list = rows.filter((r) => metricOf(r, metric) != null && (order === 'menos' || r.quantity > 0));
  const dir = order === 'mas' ? -1 : 1;
  return list
    .sort((a, b) => dir * (metricOf(a, metric)! - metricOf(b, metric)!) || a.name.localeCompare(b.name, 'es'))
    .slice(0, limit);
}

/** Productos activos con stock que no se venden hace `days` días o más (o nunca), los más quietos primero. */
export function unsoldFor(rows: ProductStat[], days: number): ProductStat[] {
  return rows
    .filter((r) => r.stock > 0 && (r.daysSinceSale == null || r.daysSinceSale >= days))
    .sort((a, b) => (b.daysSinceSale ?? Infinity) - (a.daysSinceSale ?? Infinity) || a.name.localeCompare(b.name, 'es'));
}

export const STATS_HEADER = ['producto', 'categoria', 'clase_abc', 'unidades', 'monto_neto', 'ganancia', 'margen_pct', 'stock', 'ultima_venta', 'dias_sin_venta'];

export function statsToCsv(rows: ProductStat[]): string {
  const out = [csvRow(STATS_HEADER)];
  for (const r of rows) {
    out.push(csvRow([
      r.name, r.category, r.cls, r.quantity, amount(r.netCents), r.marginCents == null ? '' : amount(r.marginCents),
      r.marginPct == null ? '' : r.marginPct.toFixed(1), r.stock, r.lastSoldOn ?? '', r.daysSinceSale ?? '',
    ]));
  }
  return BOM + out.join('\r\n') + '\r\n';
}
