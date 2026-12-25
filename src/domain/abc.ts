import { productLabel } from './productProfile';
import { amount, BOM, csvRow } from './csv';
import type { ProductRow } from './reports';
import type { Cents } from './types';

/**
 * Productos más importantes (bloque 67): orden por venta neta y clase ABC por lo acumulado antes de cada producto.
 * A: lo que lleva hasta el 80 % de la venta; B: hasta el 95 %; C: el resto. Así el primero siempre es A.
 * Los productos con neto en cero o negativo (todo devuelto) van al final como C.
 */
export type AbcClass = 'A' | 'B' | 'C';

export interface AbcRow {
  productId: string;
  name: string;
  category: string;
  netCents: Cents;
  marginCents: Cents | null;
  sharePct: number; // % de la venta neta, un decimal
  cumulativePct: number; // % acumulado incluyendo este, un decimal
  cls: AbcClass;
}

export interface AbcSummary {
  cls: AbcClass;
  count: number;
  productsPct: number; // % de los productos vendidos
  netCents: Cents;
  netPct: number;
  marginCents: Cents; // solo los que tienen costo
  withoutCost: number;
}

export const ABC_LIMITS = { A: 80, B: 95 };

const r1 = (n: number) => Math.round(n * 10) / 10;

export function abcAnalysis(byProduct: ProductRow[]): { rows: AbcRow[]; summary: AbcSummary[] } {
  const sorted = [...byProduct].sort((a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name, 'es'));
  const total = sorted.reduce((t, p) => t + Math.max(0, p.netCents), 0);
  let cum = 0;
  const rows: AbcRow[] = sorted.map((p) => {
    const net = Math.max(0, p.netCents);
    const before = total > 0 ? (cum / total) * 100 : 100;
    cum += net;
    const cls: AbcClass = net <= 0 ? 'C' : before < ABC_LIMITS.A ? 'A' : before < ABC_LIMITS.B ? 'B' : 'C';
    return {
      productId: p.productId,
      name: productLabel(p),
      category: p.category,
      netCents: p.netCents,
      marginCents: p.marginCents,
      sharePct: total > 0 ? r1((net / total) * 100) : 0,
      cumulativePct: total > 0 ? r1((cum / total) * 100) : 0,
      cls,
    };
  });
  const summary = (['A', 'B', 'C'] as const).map((cls) => {
    const list = rows.filter((r) => r.cls === cls);
    const net = list.reduce((t, r) => t + r.netCents, 0);
    return {
      cls,
      count: list.length,
      productsPct: rows.length ? r1((list.length / rows.length) * 100) : 0,
      netCents: net,
      netPct: total > 0 ? r1((Math.max(0, net) / total) * 100) : 0,
      marginCents: list.reduce((t, r) => t + (r.marginCents ?? 0), 0),
      withoutCost: list.filter((r) => r.marginCents == null).length,
    };
  });
  return { rows, summary };
}

export const ABC_HEADER = ['clase', 'producto', 'categoria', 'monto_neto', 'porcentaje', 'acumulado', 'margen'];

export function abcToCsv(rows: AbcRow[]): string {
  const out = [csvRow(ABC_HEADER)];
  for (const r of rows) out.push(csvRow([r.cls, r.name, r.category, amount(r.netCents), r.sharePct.toFixed(1), r.cumulativePct.toFixed(1), r.marginCents == null ? '' : amount(r.marginCents)]));
  return BOM + out.join('\r\n') + '\r\n';
}
