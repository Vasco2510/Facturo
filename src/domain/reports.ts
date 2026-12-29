import { productLabel } from './productProfile';
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { linePaidCents } from './returns';
import type { Cents, Product, Sale } from './types';

export interface ProductRow {
  productId: string;
  name: string;
  category: string; // "Sin categoría" si no tiene
  quantity: number; // vendido menos devuelto
  netCents: Cents; // cobrado (ya con descuentos) menos lo reembolsado
  costCents: Cents | null; // costo × cantidad; null si no hay costo (ni guardado en la venta ni en el producto)
  marginCents: Cents | null;
  marginPct: number | null; // ganancia / neto × 100, con un decimal
  /** Parte del costo salió del costo actual del producto (ventas de antes de guardar el costo en la venta). */
  usesCurrentCost: boolean;
}

export interface CategoryRow {
  category: string;
  quantity: number;
  netCents: Cents;
  marginCents: Cents | null; // solo con los productos que tienen costo
  withoutCost: number; // productos de la categoría sin costo cargado
}

export interface SalesReport {
  from: string;
  to: string;
  salesCount: number;
  netCents: Cents;
  discountCents: Cents;
  refundsCents: Cents;
  byProduct: ProductRow[]; // de mayor a menor monto
  byCategory: CategoryRow[];
  top: ProductRow[]; // los 10 de más monto
  /** Ganancia de los productos con costo, el neto de esos productos y cuántos productos no tienen costo. */
  margin: { marginCents: Cents; netWithCostCents: Cents; pct: number | null; withoutCost: number; withoutCostNetCents: Cents };
  byHour: { hour: number; count: number; netCents: Cents }[]; // 24 filas, hora local
}

export const NO_CATEGORY = 'Sin categoría';
const pct = (margin: number | null, net: number) => (margin == null || net <= 0 ? null : Math.round((margin / net) * 1000) / 10);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Reporte de ventas de un rango de días locales [from, to], contado por venta:
 * - Solo ventas vigentes; las anuladas no suman.
 * - El monto de cada línea es lo realmente cobrado (descuento de línea y su parte del de la venta)
 *   menos lo que se reembolsó de esa venta, aunque la devolución haya sido otro día.
 * - La ganancia usa el costo que tenía el producto al vender (se guarda en la línea desde el bloque 56);
 *   para ventas de antes, el costo actual. Con IGV, como lo carga el dueño. Es una guía, no contabilidad.
 *   Si alguna parte vendida no tiene costo, el producto entero queda "sin costo" (no se inventa la ganancia).
 */
export function salesReport(
  sales: Sale[],
  products: Product[],
  from: string,
  to: string,
  dayOf: (iso: string) => string = localDayKey,
  hourOf: (iso: string) => number = (iso) => new Date(iso).getHours(),
): SalesReport {
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows = new Map<string, { name: string; quantity: number; netCents: number; costCents: number | null; current: boolean }>();
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0, netCents: 0 }));
  let salesCount = 0;
  let netCents = 0;
  let discountCents = 0;
  let refundsCents = 0;

  for (const s of sales) {
    const day = dayOf(s.createdAt);
    if (s.status !== 'completed' || day < from || day > to) continue;
    salesCount++;
    const paid = linePaidCents(s);
    const returnedQty = new Map<string, number>();
    const returnedCents = new Map<string, number>();
    for (const r of s.returns ?? []) {
      refundsCents += r.refundCents;
      for (const l of r.lines) {
        returnedQty.set(l.productId, (returnedQty.get(l.productId) ?? 0) + l.quantity);
        returnedCents.set(l.productId, (returnedCents.get(l.productId) ?? 0) + l.amountCents);
      }
    }
    let saleNet = 0;
    s.lines.forEach((l, i) => {
      discountCents += l.lineTotalCents - paid[i];
      const net = paid[i] - (returnedCents.get(l.productId) ?? 0);
      const qty = round3(l.quantity - (returnedQty.get(l.productId) ?? 0));
      saleNet += net;
      const row = rows.get(l.productId) ?? { name: byId.get(l.productId) ? productLabel(byId.get(l.productId)!) : l.name, quantity: 0, netCents: 0, costCents: 0, current: false };
      row.quantity = round3(row.quantity + qty);
      row.netCents += net;
      const unitCost = l.unitCostCents ?? byId.get(l.productId)?.costCents;
      if (l.unitCostCents == null && unitCost != null) row.current = true;
      row.costCents = unitCost == null || row.costCents == null ? null : row.costCents + Math.round(unitCost * qty);
      rows.set(l.productId, row);
    });
    netCents += saleNet;
    const h = byHour[hourOf(s.createdAt)];
    if (h) {
      h.count++;
      h.netCents += saleNet;
    }
  }

  const byProduct: ProductRow[] = [...rows].map(([productId, r]) => {
    const p = byId.get(productId);
    const marginCents = r.costCents == null ? null : r.netCents - r.costCents;
    return {
      productId,
      name: r.name,
      category: p?.category?.trim() || NO_CATEGORY,
      quantity: r.quantity,
      netCents: r.netCents,
      costCents: r.costCents,
      marginCents,
      marginPct: pct(marginCents, r.netCents),
      usesCurrentCost: r.costCents != null && r.current,
    };
  });
  byProduct.sort((a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name, 'es'));

  const cats = new Map<string, CategoryRow>();
  for (const r of byProduct) {
    const c = cats.get(r.category) ?? { category: r.category, quantity: 0, netCents: 0, marginCents: null, withoutCost: 0 };
    c.quantity = round3(c.quantity + r.quantity);
    c.netCents += r.netCents;
    if (r.marginCents == null) c.withoutCost++;
    else c.marginCents = (c.marginCents ?? 0) + r.marginCents;
    cats.set(r.category, c);
  }
  const byCategory = [...cats.values()].sort((a, b) => b.netCents - a.netCents);

  const withCost = byProduct.filter((p) => p.marginCents != null);
  const marginCents = withCost.reduce((s, p) => s + p.marginCents!, 0);
  const netWithCostCents = withCost.reduce((s, p) => s + p.netCents, 0);
  const noCost = byProduct.filter((p) => p.marginCents == null);
  const margin = {
    marginCents,
    netWithCostCents,
    pct: withCost.length ? pct(marginCents, netWithCostCents) : null,
    withoutCost: noCost.length,
    withoutCostNetCents: noCost.reduce((s, p) => s + p.netCents, 0),
  };

  return { from, to, salesCount, netCents, discountCents, refundsCents, byProduct, byCategory, top: byProduct.slice(0, 10), byHour, margin };
}

export const REPORT_HEADER = ['producto', 'categoria', 'cantidad', 'monto_neto', 'costo', 'margen', 'margen_pct', 'costo_actual'];

/** Reporte por producto en CSV (mismo formato que las otras exportaciones: ; y BOM para Excel). */
export function reportToCsv(r: SalesReport): string {
  const rows = [csvRow(REPORT_HEADER)];
  for (const p of r.byProduct) {
    rows.push(csvRow([
      productLabel(p), p.category, p.quantity, amount(p.netCents), p.costCents == null ? '' : amount(p.costCents), p.marginCents == null ? '' : amount(p.marginCents),
      p.marginPct == null ? '' : p.marginPct.toFixed(1), p.usesCurrentCost ? 'si' : '',
    ]));
  }
  return BOM + rows.join('\r\n') + '\r\n';
}
