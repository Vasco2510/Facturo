import { productLabel } from './productProfile';
import { comboUnitCost } from './combos';
import type { Cents, Product } from './types';

/**
 * Margen bajo (bloque 76). El margen es (precio − costo) / precio, igual que en Reportes.
 * Sin mínimo elegido solo se avisa lo que se vende a pérdida o sin ganancia.
 */
export type MarginAlert = 'perdida' | 'sin-ganancia' | 'bajo';

export interface MarginRow {
  productId: string;
  name: string;
  priceCents: Cents;
  costCents: Cents;
  marginPct: number; // un decimal
  alert: MarginAlert;
}

export function normalizeMinMargin(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 100 && Math.round(v * 10) === v * 10 ? v : null;
}

export function minMarginProblem(v: number | null): string | null {
  if (v == null) return null;
  return normalizeMinMargin(v) == null ? 'El margen mínimo debe estar entre 0 y 100 %, con hasta un decimal' : null;
}

/** Costo de un producto (para un combo, el de sus partes); undefined si no se sabe. */
export function productCost(p: Product, products: Product[]): Cents | undefined {
  return p.combo?.length ? comboUnitCost(p.combo, products) : (p.costCents ?? undefined);
}

export function marginPct(priceCents: Cents, costCents: Cents): number {
  if (priceCents <= 0) return costCents > 0 ? -100 : 0;
  return Math.round(((priceCents - costCents) / priceCents) * 1000) / 10;
}

export function marginAlert(priceCents: Cents, costCents: Cents, minPct: number | null): MarginAlert | null {
  if (priceCents < costCents) return 'perdida';
  if (priceCents === costCents) return 'sin-ganancia';
  if (minPct != null && marginPct(priceCents, costCents) < minPct) return 'bajo';
  return null;
}

/** Productos activos con aviso de margen, primero los de menos margen. */
export function lowMarginProducts(products: Product[], minPct: number | null): MarginRow[] {
  const rows: MarginRow[] = [];
  for (const p of products) {
    if (!p.active) continue;
    const cost = productCost(p, products);
    if (cost == null) continue;
    const alert = marginAlert(p.priceCents, cost, minPct);
    if (!alert) continue;
    rows.push({ productId: p.id, name: productLabel(p), priceCents: p.priceCents, costCents: cost, marginPct: marginPct(p.priceCents, cost), alert });
  }
  return rows.sort((a, b) => a.marginPct - b.marginPct || a.name.localeCompare(b.name, 'es'));
}

export const MARGIN_ALERT_LABEL: Record<MarginAlert, string> = { perdida: 'a pérdida', 'sin-ganancia': 'sin ganancia', bajo: 'margen bajo' };

/** Precio mínimo (redondeado a 10 céntimos hacia arriba) para llegar al margen pedido. */
export function priceForMargin(costCents: Cents, minPct: number): Cents {
  return Math.ceil(costCents / (1 - minPct / 100) / 10) * 10;
}
