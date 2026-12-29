/**
 * Merma y margen del granel (bloque 153): por producto en kg, lo vendido (estimado: pesos, montos y porciones) contra lo
 * comprado y lo contado. Reutiliza `wasteReport` (mermas con motivo) y `margin.ts` (margen); no guarda nada.
 *
 * - Merma real = mermas con motivo − correcciones de conteo (un conteo que encuentra menos stock suma a la merma; uno que
 *   encuentra más la resta). Con stock «aproximado» las porciones descuentan lo estimado y el conteo corrige.
 * - Margen por kg: lo cobrado por kg vendido contra el costo por kg de TODO lo que salió (vendido + merma real).
 * - Avisos: `no-alcanza` (lo cobrado no cubre el costo de lo que salió: las porciones dan de más), `porcion-bajo-costo`
 *   (una porción sale por menos que su peso al costo) y `merma-alta`.
 */
import { productLabel } from './productProfile';
import { bulkOf } from './bulk';
import { marginPct } from './margin';
import { roundQty } from './scale';
import type { Cents, Product, Sale, StockMovement } from './types';
import { wasteReport } from './waste';

export type ShrinkAlert = 'no-alcanza' | 'porcion-bajo-costo' | 'merma-alta';

export const SHRINK_ALERT_LABEL: Record<ShrinkAlert, string> = {
  'no-alcanza': 'lo cobrado no alcanza al costo de lo que salió',
  'porcion-bajo-costo': 'una porción sale por menos que su costo',
  'merma-alta': 'merma alta',
};

/** Merma desde la que se avisa (porcentaje de lo que salió). */
export const HIGH_SHRINK_PCT = 10;

export interface BulkShrinkRow {
  productId: string;
  name: string;
  boughtKg: number; // recibido en el período (neto de anulaciones de comprobantes)
  soldKg: number; // vendido estimado (neto de devoluciones; sin ventas anuladas)
  revenueCents: Cents; // lo cobrado por lo vendido (neto de descuentos y devoluciones)
  wasteKg: number; // mermas con motivo
  countDiffKg: number; // correcciones de conteo con signo (negativo = faltaba)
  shrinkKg: number; // merma real = mermas con motivo − correcciones de conteo
  shrinkPct: number; // merma real sobre lo que salió (vendido + merma), un decimal
  costPerKgCents: Cents | null;
  costOutCents: Cents | null; // costo de lo vendido + merma real
  grossCents: Cents | null; // cobrado − costo de lo que salió
  pricePerKgCents: Cents; // lo cobrado por kg vendido (real, con porciones)
  marginPerKgCents: Cents | null; // lo cobrado por kg − costo por kg de lo que salió
  marginPctReal: number | null;
  /** Precio de lista por kg contra el costo (sin merma), para comparar. */
  marginPctList: number | null;
  alerts: ShrinkAlert[];
  /** Porciones cuyo precio por kg queda bajo el costo. */
  badPortions: string[];
}

export interface BulkShrinkReport {
  rows: BulkShrinkRow[]; // los de menos ganancia primero
  totalRevenueCents: Cents;
  totalCostCents: Cents; // solo los que tienen costo
  withoutCost: number;
  alerts: number;
}

const VOID_NOTE = 'Anulación de ';

/** Reporte entre dos días locales (incluidos) de los productos que se venden en kg. */
export function bulkShrinkReport(
  products: Product[],
  sales: Sale[],
  movements: StockMovement[],
  from: string,
  to: string,
  dayOf: (iso: string) => string,
): BulkShrinkReport {
  const bulkProducts = products.filter((p) => bulkOf(p));
  const ids = new Set(bulkProducts.map((p) => p.id));
  const acc = new Map<string, { sold: number; revenue: number; costKnown: number; costQty: number; bought: number; diff: number }>();
  const get = (id: string) => {
    let a = acc.get(id);
    if (!a) {
      a = { sold: 0, revenue: 0, costKnown: 0, costQty: 0, bought: 0, diff: 0 };
      acc.set(id, a);
    }
    return a;
  };
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const d = dayOf(s.createdAt);
    if (d < from || d > to) continue;
    for (const l of s.lines) {
      if (!ids.has(l.productId)) continue;
      const a = get(l.productId);
      const ret = (s.returns ?? []).flatMap((r) => r.lines).filter((x) => x.productId === l.productId);
      const qty = l.quantity - ret.reduce((t, x) => t + x.quantity, 0);
      a.sold += qty;
      a.revenue += l.lineTotalCents - (l.discount?.cents ?? 0) - ret.reduce((t, x) => t + x.amountCents, 0);
      if (l.unitCostCents != null && qty > 0) {
        a.costKnown += l.unitCostCents * qty;
        a.costQty += qty;
      }
    }
  }
  for (const m of movements) {
    if (!ids.has(m.productId)) continue;
    const d = dayOf(m.createdAt);
    if (d < from || d > to) continue;
    if (m.type === 'purchase' && m.quantity > 0) get(m.productId).bought += m.quantity;
    else if (m.type === 'adjustment' && m.note?.startsWith(VOID_NOTE) && !m.waste && !m.supplierReturn) get(m.productId).bought += m.quantity;
    // Conteo: ajuste que no es merma con motivo, devolución a proveedor ni anulación de comprobante.
    else if (m.type === 'adjustment' && !m.waste && !m.supplierReturn) get(m.productId).diff += m.quantity;
  }
  const waste = wasteReport(movements, products, from, to, dayOf);
  const wasteByProduct = new Map<string, number>();
  for (const w of waste.rows) wasteByProduct.set(w.productId, (wasteByProduct.get(w.productId) ?? 0) + w.quantity);

  const rows: BulkShrinkRow[] = [];
  for (const p of bulkProducts) {
    const a = acc.get(p.id);
    const wasteKg = roundQty(wasteByProduct.get(p.id) ?? 0);
    if (!a && !wasteKg) continue;
    const x = a ?? { sold: 0, revenue: 0, costKnown: 0, costQty: 0, bought: 0, diff: 0 };
    const soldKg = roundQty(x.sold);
    const countDiffKg = roundQty(x.diff);
    const shrinkKg = roundQty(wasteKg - countDiffKg);
    const lost = Math.max(0, shrinkKg);
    const out = soldKg + lost;
    const shrinkPct = out > 0 ? Math.round((lost / out) * 1000) / 10 : 0;
    // Costo por kg: el que tenían las ventas; si faltaba, el actual del producto.
    const costPerKg: Cents | null = x.costQty > 0 ? Math.round(x.costKnown / x.costQty) : (p.costCents ?? null);
    const costOut = costPerKg == null ? null : Math.round(costPerKg * out);
    const pricePerKg = soldKg > 0 ? Math.round(x.revenue / soldKg) : 0;
    const marginPerKg = costPerKg != null && soldKg > 0 ? Math.round(pricePerKg - (costPerKg * out) / soldKg) : null;
    const alerts: ShrinkAlert[] = [];
    if (costOut != null && out > 0 && x.revenue < costOut) alerts.push('no-alcanza');
    const badPortions: string[] = [];
    if (costPerKg != null) {
      for (const por of bulkOf(p)?.portions ?? []) if (por.priceCents * (1000 / por.grams) < costPerKg) badPortions.push(por.name);
    }
    if (badPortions.length) alerts.push('porcion-bajo-costo');
    if (shrinkPct >= HIGH_SHRINK_PCT) alerts.push('merma-alta');
    rows.push({
      productId: p.id,
      name: productLabel(p),
      boughtKg: roundQty(x.bought),
      soldKg,
      revenueCents: x.revenue,
      wasteKg,
      countDiffKg,
      shrinkKg,
      shrinkPct,
      costPerKgCents: costPerKg,
      costOutCents: costOut,
      grossCents: costOut == null ? null : x.revenue - costOut,
      pricePerKgCents: pricePerKg,
      marginPerKgCents: marginPerKg,
      marginPctReal: marginPerKg != null && pricePerKg > 0 ? marginPct(pricePerKg, pricePerKg - marginPerKg) : null,
      marginPctList: costPerKg != null && p.priceCents > 0 ? marginPct(p.priceCents, costPerKg) : null,
      alerts,
      badPortions,
    });
  }
  rows.sort((a, b) => (a.grossCents ?? Infinity) - (b.grossCents ?? Infinity) || a.name.localeCompare(b.name, 'es'));
  return {
    rows,
    totalRevenueCents: rows.reduce((t, r) => t + r.revenueCents, 0),
    totalCostCents: rows.reduce((t, r) => t + (r.costOutCents ?? 0), 0),
    withoutCost: rows.filter((r) => r.costOutCents == null).length,
    alerts: rows.filter((r) => r.alerts.length).length,
  };
}
