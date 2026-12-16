import { isValidGS1 } from './barcode';
import { productCost } from './margin';
import type { Product } from './types';

/**
 * Revisión del catálogo (bloque 97): productos activos con datos por completar o raros.
 * - sin costo: no se puede ver su ganancia (un combo, si a alguna parte le falta costo).
 * - sin categoría: queda fuera de reportes y conteos por categoría.
 * - código: un código numérico de 8, 12, 13 o 14 cifras (EAN/UPC) cuyo dígito de control no cuadra; suele ser un error al tipear.
 *   Los códigos internos de otro largo no se revisan.
 * - repetido: otro producto activo con el mismo nombre (sin importar mayúsculas, tildes ni espacios).
 */
export type CatalogIssue = 'sin-costo' | 'sin-categoria' | 'codigo' | 'repetido';

export const CATALOG_ISSUE_LABEL: Record<CatalogIssue, string> = {
  'sin-costo': 'sin costo',
  'sin-categoria': 'sin categoría',
  codigo: 'código con dígito de control mal',
  repetido: 'nombre repetido',
};

export interface CatalogReviewRow {
  product: Product;
  issues: CatalogIssue[];
  badCodes: string[];
}

const nameKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const looksGS1 = (code: string) => /^\d{8}$|^\d{12,14}$/.test(code);

export function catalogReview(products: Product[]): { rows: CatalogReviewRow[]; counts: Record<CatalogIssue, number> } {
  const active = products.filter((p) => p.active);
  const names = new Map<string, number>();
  for (const p of active) names.set(nameKey(p.name), (names.get(nameKey(p.name)) ?? 0) + 1);
  const counts: Record<CatalogIssue, number> = { 'sin-costo': 0, 'sin-categoria': 0, codigo: 0, repetido: 0 };
  const rows: CatalogReviewRow[] = [];
  for (const p of active) {
    const issues: CatalogIssue[] = [];
    if (productCost(p, products) == null) issues.push('sin-costo');
    if (!p.category?.trim()) issues.push('sin-categoria');
    const badCodes = [p.barcode, ...(p.altBarcodes ?? [])].filter((c) => looksGS1(c) && !isValidGS1(c));
    if (badCodes.length) issues.push('codigo');
    if ((names.get(nameKey(p.name)) ?? 0) > 1) issues.push('repetido');
    if (!issues.length) continue;
    for (const i of issues) counts[i]++;
    rows.push({ product: p, issues, badCodes });
  }
  rows.sort((a, b) => b.issues.length - a.issues.length || a.product.name.localeCompare(b.product.name, 'es'));
  return { rows, counts };
}
