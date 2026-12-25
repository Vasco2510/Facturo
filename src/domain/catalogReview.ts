import { isValidGS1 } from './barcode';
import { productCost } from './margin';
import { needsRealCode } from './storeSetup';
import type { Product } from './types';

/**
 * Revisión del catálogo (bloque 97, ampliada en el 194): productos activos con datos por completar o raros, cada aviso
 * con su peso para que el admin sepa por dónde empezar (docs/UX.md: lo importante primero, sin saturar).
 * - impide: no se puede vender bien (sin precio; de la plantilla y todavía con su código interno: no se encuentra al escanear).
 * - reportes: los reportes, márgenes y conteos salen mal (sin costo, sin categoría, código con dígito mal, nombre repetido).
 * - recomendado: ayuda al pedido semanal y a la ficha (sin proveedor, sin marca o contenido, perecible sin vida útil,
 *   sin stock mínimo).
 * Los códigos internos de otro largo no se revisan; los combos no necesitan proveedor, marca ni stock mínimo.
 */
export type CatalogIssue =
  | 'sin-precio'
  | 'codigo-pendiente'
  | 'sin-costo'
  | 'sin-categoria'
  | 'codigo'
  | 'repetido'
  | 'sin-proveedor'
  | 'sin-marca'
  | 'sin-vida-util'
  | 'sin-minimo';

export type IssueLevel = 'impide' | 'reportes' | 'recomendado';

export const CATALOG_ISSUE_LABEL: Record<CatalogIssue, string> = {
  'sin-precio': 'sin precio',
  'codigo-pendiente': 'falta su código de barras',
  'sin-costo': 'sin costo',
  'sin-categoria': 'sin categoría',
  codigo: 'código con dígito de control mal',
  repetido: 'nombre repetido',
  'sin-proveedor': 'sin proveedor',
  'sin-marca': 'sin marca o contenido',
  'sin-vida-util': 'perecible sin días de vida útil',
  'sin-minimo': 'sin stock mínimo',
};

export const ISSUE_LEVEL: Record<CatalogIssue, IssueLevel> = {
  'sin-precio': 'impide',
  'codigo-pendiente': 'impide',
  'sin-costo': 'reportes',
  'sin-categoria': 'reportes',
  codigo: 'reportes',
  repetido: 'reportes',
  'sin-proveedor': 'recomendado',
  'sin-marca': 'recomendado',
  'sin-vida-util': 'recomendado',
  'sin-minimo': 'recomendado',
};

export const LEVEL_LABEL: Record<IssueLevel, string> = {
  impide: 'Impide vender',
  reportes: 'Daña reportes y márgenes',
  recomendado: 'Recomendado',
};

/** Por qué importa y cómo se arregla, en una línea (para la lista). */
export const ISSUE_HELP: Record<CatalogIssue, string> = {
  'sin-precio': 'No se puede cobrar: ponle precio en su ficha o con «Precio sugerido».',
  'codigo-pendiente': 'Al escanearlo no aparece: escanéalo en Vitrina › Registrar para ponerle su código.',
  'sin-costo': 'No se ve cuánto ganas: ponle el costo o registra su factura de compra.',
  'sin-categoria': 'Queda fuera de los reportes y conteos por categoría.',
  codigo: 'Suele ser un error al tipear: vuelve a escanearlo.',
  repetido: 'Dos productos con el mismo nombre confunden en la caja: únelos o cambia uno.',
  'sin-proveedor': 'Sin proveedor no entra al pedido de la semana.',
  'sin-marca': 'Con marca y contenido («500 ml») se distingue de los parecidos.',
  'sin-vida-util': 'Sin vida útil no se puede avisar antes de que venza.',
  'sin-minimo': 'Sin stock mínimo no avisa cuando hay que reponer.',
};

const RANK: Record<IssueLevel, number> = { impide: 0, reportes: 1, recomendado: 2 };
export const ISSUES = Object.keys(ISSUE_LEVEL) as CatalogIssue[];

export interface CatalogReviewRow {
  product: Product;
  issues: CatalogIssue[];
  badCodes: string[];
  /** El aviso más grave del producto. */
  level: IssueLevel;
}

export interface CatalogReviewOptions {
  /** «importante» = solo lo que impide vender o daña reportes. Por defecto, todo. */
  include?: 'todo' | 'importante';
}

const nameKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const looksGS1 = (code: string) => /^\d{8}$|^\d{12,14}$/.test(code);

export function catalogReview(products: Product[], opts: CatalogReviewOptions = {}): { rows: CatalogReviewRow[]; counts: Record<CatalogIssue, number> } {
  const active = products.filter((p) => p.active);
  const names = new Map<string, number>();
  for (const p of active) names.set(nameKey(p.name), (names.get(nameKey(p.name)) ?? 0) + 1);
  const counts = Object.fromEntries(ISSUES.map((i) => [i, 0])) as Record<CatalogIssue, number>;
  const rows: CatalogReviewRow[] = [];
  const all = opts.include !== 'importante';
  for (const p of active) {
    const issues: CatalogIssue[] = [];
    const isCombo = (p.combo?.length ?? 0) > 0;
    if (!(p.priceCents > 0)) issues.push('sin-precio');
    if (needsRealCode(p)) issues.push('codigo-pendiente');
    if (productCost(p, products) == null) issues.push('sin-costo');
    if (!p.category?.trim()) issues.push('sin-categoria');
    const badCodes = [p.barcode, ...(p.altBarcodes ?? [])].filter((c) => looksGS1(c) && !isValidGS1(c));
    if (badCodes.length) issues.push('codigo');
    if ((names.get(nameKey(p.name)) ?? 0) > 1) issues.push('repetido');
    if (all && !isCombo) {
      if (!p.supplierId) issues.push('sin-proveedor');
      if (p.unit === 'und' && !(p.brand?.trim() && p.content?.trim())) issues.push('sin-marca');
      if (p.perishable && !p.shelfLifeDays) issues.push('sin-vida-util');
      if (!(p.minStock > 0)) issues.push('sin-minimo');
    }
    if (!issues.length) continue;
    for (const i of issues) counts[i]++;
    const level = issues.reduce<IssueLevel>((best, i) => (RANK[ISSUE_LEVEL[i]] < RANK[best] ? ISSUE_LEVEL[i] : best), 'recomendado');
    rows.push({ product: p, issues, badCodes, level });
  }
  const weight = (r: CatalogReviewRow) => r.issues.reduce((n, i) => n + 10 ** (2 - RANK[ISSUE_LEVEL[i]]), 0);
  rows.sort((a, b) => RANK[a.level] - RANK[b.level] || weight(b) - weight(a) || a.product.name.localeCompare(b.product.name, 'es'));
  return { rows, counts };
}

/** Cuántos productos hay en cada nivel (un producto cuenta en su aviso más grave). */
export function levelCounts(rows: readonly CatalogReviewRow[]): Record<IssueLevel, number> {
  const out: Record<IssueLevel, number> = { impide: 0, reportes: 0, recomendado: 0 };
  for (const r of rows) out[r.level]++;
  return out;
}

/**
 * Aviso al entrar para quien maneja productos (bloque 194): solo lo que impide vender o daña reportes, para no cansar.
 * null = nada urgente.
 */
export function reviewAlert(products: Product[]): { count: number; text: string } | null {
  const { rows } = catalogReview(products, { include: 'importante' });
  if (!rows.length) return null;
  const c = levelCounts(rows);
  const n = rows.length;
  const parts = [c.impide ? `${c.impide} no se ${c.impide === 1 ? 'puede' : 'pueden'} vender bien` : '', c.reportes ? `${c.reportes} ${c.reportes === 1 ? 'daña' : 'dañan'} tus reportes` : ''].filter(Boolean);
  return { count: n, text: `${n} ${n === 1 ? 'producto tiene' : 'productos tienen'} datos por completar: ${parts.join(' y ')}.` };
}

/** Quién registró los productos con avisos (para ver con quién conversar). «sin dato» para los de antes del 193. */
export function issuesByPerson(rows: readonly CatalogReviewRow[]): { user: string; count: number; urgent: number }[] {
  const m = new Map<string, { count: number; urgent: number }>();
  for (const r of rows) {
    const u = r.product.audit?.createdBy ?? 'sin dato';
    const e = m.get(u) ?? { count: 0, urgent: 0 };
    e.count++;
    if (r.level !== 'recomendado') e.urgent++;
    m.set(u, e);
  }
  return [...m].map(([user, e]) => ({ user, ...e }))
    .sort((a, b) => (a.user === 'sin dato' ? 1 : b.user === 'sin dato' ? -1 : b.urgent - a.urgent || b.count - a.count || a.user.localeCompare(b.user, 'es')));
}

/**
 * Dónde sale ese aviso (bloque 248, auditoría T4): solo en las pantallas de Vitrina que tratan de productos. Inicio ya
 * lo muestra en su mosaico y Productos abre la revisión; en el resto (Equipo, Finanzas, Caja…) era ruido de todas las
 * pantallas. `hiddenOn` = día (AAAA-MM-DD, Lima) en que se tocó «Ocultar hoy».
 */
export const DATA_ALERT_SECTIONS: readonly string[] = ['registrar', 'importar', 'plantilla', 'cargar', 'catalogo', 'registros'];
export const DATA_ALERT_HIDDEN_KEY = 'pos-app/data-alert-hidden';

export function showsDataAlert(section: string, hiddenOn: string | null, today: string): boolean {
  return DATA_ALERT_SECTIONS.includes(section) && hiddenOn !== today;
}
