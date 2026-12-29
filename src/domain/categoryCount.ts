import { productLabel } from './productProfile';
import type { Cents, Product } from './types';
import { isValidQty, roundQty } from './scale';

/**
 * Conteo por categoría (bloque 70): inventario cíclico de toda una categoría. Se compara lo contado con el stock del
 * sistema y se ajusta todo junto con un motivo. Lo que no se contó no cambia. Los combos no tienen stock propio.
 */
export const SIN_CATEGORIA = 'Sin categoría';

export interface CategoryCountEntry {
  productId: string;
  counted: number;
  /** El stock que se vio al contar: si cambió antes de aplicar (una venta), se avisa en vez de pisarlo. */
  systemSeen?: number;
}

export interface CategoryCountRow {
  productId: string;
  name: string;
  unit: Product['unit'];
  system: number;
  counted: number;
  diff: number;
  costCents: Cents | null;
  diffCostCents: Cents | null;
  error?: string;
}

export interface CategoryCountPlan {
  rows: CategoryCountRow[];
  counted: number;
  withDiff: number;
  missingUnits: number; // lo que falta (diferencias negativas), en unidades o kg
  extraUnits: number; // lo que sobra
  diffCostCents: Cents; // valor neto de las diferencias con costo (negativo: falta mercadería)
  withoutCost: number; // diferencias sin costo
  errors: number;
}

export function categoryOf(p: Product): string {
  return p.category?.trim() || SIN_CATEGORIA;
}

export function countCategories(products: Product[]): string[] {
  const seen = new Map<string, string>();
  for (const p of products) {
    if (!p.active || p.combo?.length) continue;
    const c = categoryOf(p);
    if (!seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

/** Productos a contar: activos, sin combos, de la categoría (sin distinguir mayúsculas), por nombre. */
export function categoryProducts(products: Product[], category: string): Product[] {
  const want = category.trim().toLowerCase();
  return products
    .filter((p) => p.active && !p.combo?.length && categoryOf(p).toLowerCase() === want)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function categoryCountPlan(products: Product[], category: string, entries: CategoryCountEntry[]): CategoryCountPlan {
  const list = categoryProducts(products, category);
  const byId = new Map(entries.map((e) => [e.productId, e]));
  const rows: CategoryCountRow[] = [];
  for (const p of list) {
    const e = byId.get(p.id);
    if (!e) continue;
    const row: CategoryCountRow = {
      productId: p.id,
      name: productLabel(p),
      unit: p.unit,
      system: p.stock,
      counted: e.counted,
      diff: 0,
      costCents: p.costCents ?? null,
      diffCostCents: null,
    };
    if (!Number.isFinite(e.counted) || e.counted < 0 || (e.counted !== 0 && !isValidQty(e.counted, p.unit))) {
      row.error = p.unit === 'kg' ? 'Escribe 0 o más, con hasta 3 decimales' : 'Escribe un entero de 0 o más';
    } else if (e.systemSeen != null && roundQty(e.systemSeen) !== roundQty(p.stock)) {
      row.error = `El stock cambió mientras contabas (era ${e.systemSeen}, ahora ${p.stock}): cuenta de nuevo`;
    } else {
      row.diff = roundQty(e.counted - p.stock);
      row.diffCostCents = p.costCents != null && row.diff !== 0 ? Math.round(row.diff * p.costCents) : null;
    }
    rows.push(row);
  }
  const ok = rows.filter((r) => !r.error);
  const changed = ok.filter((r) => r.diff !== 0);
  return {
    rows,
    counted: ok.length,
    withDiff: changed.length,
    missingUnits: roundQty(changed.filter((r) => r.diff < 0).reduce((t, r) => t - r.diff, 0)),
    extraUnits: roundQty(changed.filter((r) => r.diff > 0).reduce((t, r) => t + r.diff, 0)),
    diffCostCents: changed.reduce((t, r) => t + (r.diffCostCents ?? 0), 0),
    withoutCost: changed.filter((r) => r.diffCostCents == null).length,
    errors: rows.length - ok.length,
  };
}

export function categoryCountProblem(category: string, reason: string, plan: CategoryCountPlan): string | null {
  if (!category.trim()) return 'Elige la categoría que contaste';
  const r = reason.trim();
  if (r.length < 3) return 'Escribe el motivo del conteo';
  if (r.length > 120) return 'El motivo es muy largo (máx. 120 caracteres)';
  if (plan.errors) return 'Revisa las cantidades marcadas';
  if (!plan.counted) return 'Escribe lo que contaste de al menos un producto';
  if (!plan.withDiff) return 'Todo lo contado coincide con el sistema: no hay nada que ajustar';
  return null;
}

export function categoryCountNote(category: string, reason: string): string {
  return `Conteo de ${category.trim()}: ${reason.trim()}`;
}
