/**
 * Guía de porciones para el mostrador (bloque 152): por producto a granel, el precio por kg y una tabla de equivalencias
 * («S/ 0.50 → 83 g ≈ 2 tallos», «S/ 1 → 167 g»…) más sus porciones fijas. Funciones puras: la pantalla de Vitrina y la hoja
 * imprimible las usan; los gramos salen de `gramsForAmount`, la misma cuenta que hace la Caja al vender por monto.
 */
import { productLabel } from './productProfile';
import { bulkOf, gramsForAmount, type BulkPortion } from './bulk';
import { formatPEN } from './money';
import type { Cents, Product } from './types';

/** Montos de la tabla por defecto (S/ 0.50, 1, 2, 5, 10). */
export const GUIDE_AMOUNTS: Cents[] = [50, 100, 200, 500, 1000];
export const MAX_GUIDE_AMOUNTS = 8;

export interface GuideRow {
  /** «S/ 0.50» o el nombre de la porción. */
  label: string;
  amountCents: Cents;
  grams: number;
  /** Unidades aproximadas («≈ 2 tallos»), solo si el producto trae una porción con unidades de referencia. */
  pieces?: number;
  /** «83 g ≈ 2 unidades». */
  text: string;
  kind: 'amount' | 'portion';
}

export interface ProductGuide {
  productId: string;
  name: string;
  pricePerKgCents: Cents;
  pricePerKg: string; // «S/ 6.00 el kg»
  rows: GuideRow[];
  /** El monto mínimo de venta, si lo hay («Monto mínimo S/ 0.20»). */
  minText?: string;
}

export const gramsLabel = (g: number) => (g >= 1000 ? `${Math.round((g / 1000) * 1000) / 1000} kg` : `${g} g`);

/** Porción de referencia para estimar unidades: la primera con unidades indicadas. */
function referencePortion(portions: BulkPortion[]): BulkPortion | undefined {
  return portions.find((x) => x.pieces && x.pieces > 0 && x.grams > 0);
}

function rowText(grams: number, pieces?: number): string {
  return pieces ? `${gramsLabel(grams)} ≈ ${pieces} ${pieces === 1 ? 'unidad' : 'unidades'}` : gramsLabel(grams);
}

/** Limpia la lista de montos de la guía: enteros positivos, sin repetir, de menor a mayor, hasta MAX_GUIDE_AMOUNTS. */
export function cleanGuideAmounts(amounts: Cents[]): Cents[] {
  const ok = amounts.filter((c) => Number.isInteger(c) && c > 0 && c <= 1_000_000);
  return [...new Set(ok)].sort((a, b) => a - b).slice(0, MAX_GUIDE_AMOUNTS);
}

/** Equivalencias de un producto a granel; `null` si se vende por unidad o no tiene precio por kg. */
export function productGuide(p: Product, amounts: Cents[] = GUIDE_AMOUNTS): ProductGuide | null {
  const b = bulkOf(p);
  if (!b || !(p.priceCents > 0)) return null;
  const ref = referencePortion(b.portions);
  const rows: GuideRow[] = [];
  // Por monto solo si el producto se vende por monto o por peso (con la tabla, el vendedor sabe cuánto pesar).
  if (b.byAmount || b.byWeight) {
    for (const amountCents of cleanGuideAmounts(amounts)) {
      if (b.minAmountCents && amountCents < b.minAmountCents) continue;
      const grams = gramsForAmount(amountCents, p.priceCents);
      if (grams < 1) continue;
      const pieces = ref?.pieces ? Math.max(1, Math.round((grams / ref.grams) * ref.pieces)) : undefined;
      rows.push({ label: formatPEN(amountCents), amountCents, grams, ...(pieces ? { pieces } : {}), text: rowText(grams, pieces), kind: 'amount' });
    }
  }
  for (const x of b.portions) {
    rows.push({ label: x.name, amountCents: x.priceCents, grams: x.grams, ...(x.pieces ? { pieces: x.pieces } : {}), text: rowText(x.grams, x.pieces), kind: 'portion' });
  }
  return {
    productId: p.id,
    name: productLabel(p),
    pricePerKgCents: p.priceCents,
    pricePerKg: `${formatPEN(p.priceCents)} el kg`,
    rows,
    ...(b.minAmountCents ? { minText: `Monto mínimo ${formatPEN(b.minAmountCents)}` } : {}),
  };
}

/** Productos a granel activos que pueden tener guía, por nombre. */
export function guideProducts(products: Product[]): Product[] {
  return products.filter((p) => p.active && p.unit === 'kg' && p.priceCents > 0).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** Guías de los productos elegidos (o de todos si no se elige ninguno), en orden alfabético. */
export function buildGuides(products: Product[], pickedIds: ReadonlySet<string> | null = null, amounts: Cents[] = GUIDE_AMOUNTS): ProductGuide[] {
  return guideProducts(products)
    .filter((p) => !pickedIds || pickedIds.has(p.id))
    .map((p) => productGuide(p, amounts))
    .filter((g): g is ProductGuide => !!g && g.rows.length > 0);
}

/** Lee los montos escritos por el usuario («0.50, 1, 2»): coma o espacio como separador; `null` si algo no es un monto. */
export function parseGuideAmounts(text: string): Cents[] | null {
  const parts = text.split(/[\s;]+/).map((x) => x.trim()).filter(Boolean);
  const out: Cents[] = [];
  for (const part of parts) {
    // Las comas separan montos solo si no son decimales: «0,50» es un monto; «0.5,1» son dos.
    for (const piece of /^\d+,\d{1,2}$/.test(part) ? [part.replace(',', '.')] : part.split(',').filter(Boolean)) {
      const n = Number(piece);
      const cents = Math.round(n * 100);
      if (!/^\d+(\.\d{1,2})?$/.test(piece) || !(cents > 0)) return null;
      out.push(cents);
    }
  }
  return out.length ? cleanGuideAmounts(out) : null;
}

/** Lo que la Caja le dice al vendedor con balanza al vender por monto: hasta cuántos gramos pesar. */
export function weighUpToText(grams: number): string {
  return `Pesa hasta ${gramsLabel(grams)}`;
}
