import { productLabel } from './productProfile';
import { formatPEN } from './money';
import { inScope, type BulkScope } from './bulkPrice';
import { marginAlert, marginPct, productCost } from './margin';
import type { Cents, Product } from './types';

/**
 * Precio sugerido desde el costo (bloque 156). Precio = costo × (1 + margen) redondeado HACIA ARRIBA a las terminaciones
 * de la tienda (por defecto .10, .50 y .90), así nunca queda por debajo del margen pedido. El margen objetivo es el
 * recargo sobre el costo; cada categoría puede tener el suyo. Costos y precios son los de siempre: con IGV, en céntimos.
 */
export interface PricingConfig {
  /** Recargo sobre el costo (%) para las categorías sin margen propio. */
  defaultPct: number;
  /** Recargo propio por categoría; la clave va en minúsculas y sin espacios de más. */
  byCategory: Record<string, number>;
  /** Terminaciones en céntimos del sol (0 = redondo, 10, 50, 90…), de menor a mayor. */
  endings: number[];
}

export const DEFAULT_PRICING: PricingConfig = { defaultPct: 25, byCategory: {}, endings: [10, 50, 90] };
export const MAX_MARGIN_PCT = 500;
export const MAX_ENDINGS = 10;
export const NO_CATEGORY = 'Sin categoría';

export const categoryKey = (c: string | undefined | null) => (c ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function validMarginPct(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_MARGIN_PCT && Math.round(v * 10) === v * 10;
}

function cleanEndings(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const list = [...new Set(v.filter((e): e is number => Number.isInteger(e) && e >= 0 && e <= 99))].sort((a, b) => a - b);
  return list.length && list.length <= MAX_ENDINGS ? list : null;
}

/** Completa lo que falte (datos viejos o a mano) y descarta lo inválido. */
export function normalizePricing(raw: unknown): PricingConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const byCategory: Record<string, number> = {};
  if (r.byCategory && typeof r.byCategory === 'object' && !Array.isArray(r.byCategory)) {
    for (const [k, v] of Object.entries(r.byCategory as Record<string, unknown>)) {
      const key = categoryKey(k);
      if (key && validMarginPct(v)) byCategory[key] = v;
    }
  }
  return {
    defaultPct: validMarginPct(r.defaultPct) ? r.defaultPct : DEFAULT_PRICING.defaultPct,
    byCategory,
    endings: cleanEndings(r.endings) ?? [...DEFAULT_PRICING.endings],
  };
}

export function pricingProblem(c: PricingConfig): string | null {
  if (!validMarginPct(c.defaultPct)) return `El margen general debe estar entre 0 y ${MAX_MARGIN_PCT} %, con hasta un decimal`;
  for (const [k, v] of Object.entries(c.byCategory)) {
    if (!categoryKey(k)) return 'Hay un margen sin categoría';
    if (!validMarginPct(v)) return `El margen de ${k} debe estar entre 0 y ${MAX_MARGIN_PCT} %, con hasta un decimal`;
  }
  const clean = cleanEndings(c.endings);
  if (!clean || clean.length !== c.endings.length) return `Las terminaciones son de 1 a ${MAX_ENDINGS} números distintos entre 0 y 99 céntimos`;
  return null;
}

/** Margen objetivo de una categoría (el propio o el general). */
export function targetPct(category: string | undefined, c: PricingConfig): number {
  return c.byCategory[categoryKey(category || NO_CATEGORY)] ?? c.defaultPct;
}

/** Texto de terminaciones: «.10, .50, .90» (0 sale «.00»). */
export function endingsText(endings: number[]): string {
  return endings.map((e) => `.${String(e).padStart(2, '0')}`).join(', ');
}

/** «.10 .50 90» → [10, 50, 90]; null si algo no es una terminación válida. */
export function parseEndings(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).map((t) => t.trim().replace(/^\./, '')).filter(Boolean);
  if (!parts.length) return null;
  const nums: number[] = [];
  for (const t of parts) {
    if (!/^\d{1,2}$/.test(t)) return null;
    // «.5» se lee como cincuenta céntimos, como se escribe un precio.
    nums.push(t.length === 1 ? Number(t) * 10 : Number(t));
  }
  return cleanEndings(nums);
}

/** El menor precio terminado en alguna de las terminaciones que no baje de `cents`. */
export function roundToEnding(cents: Cents, endings: number[]): Cents {
  const list = endings.length ? [...endings].sort((a, b) => a - b) : [0];
  const base = Math.floor(cents / 100);
  for (let sol = base; sol <= base + 1; sol++) for (const e of list) if (sol * 100 + e >= cents) return sol * 100 + e;
  return (base + 2) * 100 + list[0];
}

/** Precio sugerido para un costo, o null si no hay costo. */
export function suggestedPrice(costCents: Cents | undefined | null, pct: number, endings: number[]): Cents | null {
  if (costCents == null || !(costCents > 0)) return null;
  // En enteros (décimas de %) para que 25 % de 1.20 no salga 1.5000000001.
  const raw = Math.ceil((costCents * (1000 + Math.round(pct * 10))) / 1000);
  return roundToEnding(raw, endings);
}

/** Qué productos entran: sin precio, con margen bajo (aviso de Reportes) o los dos. */
export type SuggestOnly = 'sin-precio' | 'margen-bajo' | 'ambos';

export interface SuggestedPriceInput {
  scope: BulkScope;
  only: SuggestOnly;
  config: PricingConfig;
  /** Margen mínimo de Configuración (sobre el precio), para decidir qué es «margen bajo». */
  minMarginPct: number | null;
}

export interface SuggestedRow {
  productId: string;
  name: string;
  active: boolean;
  oldCents: Cents;
  newCents: Cents;
  costCents: Cents;
  /** Recargo objetivo usado. */
  pct: number;
  /** Margen sobre el precio antes y después (como en Reportes). */
  marginBefore: number | null;
  marginAfter: number;
  reason: 'sin-precio' | 'margen-bajo';
  problem?: string;
}

export interface SuggestedPlan {
  rows: SuggestedRow[];
  apply: SuggestedRow[];
  blocked: SuggestedRow[];
  /** Candidatos sin precio y sin costo: no se les puede sugerir nada (anotar el costo o la factura primero). */
  noCost: { productId: string; name: string; active: boolean }[];
  /** En el alcance pero ya con precio y margen suficientes (o que bajarían de precio: nunca se baja). */
  ok: number;
}

export function suggestedProblem(input: SuggestedPriceInput): string | null {
  if (input.scope.kind === 'category' && !input.scope.category.trim()) return 'Elige la categoría';
  if (input.scope.kind === 'supplier' && !input.scope.supplierId) return 'Elige el proveedor';
  return pricingProblem(input.config);
}

/** Vista previa: incluye los productos inactivos (los de la plantilla esperan precio). */
export function suggestedPlan(products: Product[], input: SuggestedPriceInput): SuggestedPlan {
  const rows: SuggestedRow[] = [];
  const noCost: SuggestedPlan['noCost'] = [];
  let ok = 0;
  for (const p of products) {
    if (!inScope({ ...p, active: true }, input.scope)) continue;
    const noPrice = p.priceCents <= 0;
    const cost = productCost(p, products);
    if (noPrice) {
      if (input.only === 'margen-bajo') continue;
      if (cost == null || cost <= 0) {
        noCost.push({ productId: p.id, name: productLabel(p), active: p.active });
        continue;
      }
    } else {
      // Con precio: solo si se pidió margen bajo, el producto está activo y Reportes lo avisaría.
      if (input.only === 'sin-precio' || !p.active) continue;
      if (cost == null || cost <= 0 || !marginAlert(p.priceCents, cost, input.minMarginPct)) {
        ok++;
        continue;
      }
    }
    const pct = targetPct(p.category, input.config);
    const newCents = suggestedPrice(cost, pct, input.config.endings)!;
    if (newCents <= p.priceCents) {
      ok++;
      continue;
    }
    const row: SuggestedRow = {
      productId: p.id,
      name: productLabel(p),
      active: p.active,
      oldCents: p.priceCents,
      newCents,
      costCents: cost!,
      pct,
      marginBefore: noPrice ? null : marginPct(p.priceCents, cost!),
      marginAfter: marginPct(newCents, cost!),
      reason: noPrice ? 'sin-precio' : 'margen-bajo',
    };
    const tier = p.wholesale?.find((t) => t.priceCents >= newCents);
    if (tier) row.problem = `Su precio por mayor desde ${tier.minQty} (${formatPEN(tier.priceCents)}) dejaría de ser menor: cámbialo primero`;
    rows.push(row);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  noCost.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { rows, apply: rows.filter((r) => !r.problem), blocked: rows.filter((r) => r.problem), noCost, ok };
}

const ONLY_TEXT: Record<SuggestOnly, string> = { 'sin-precio': 'sin precio', 'margen-bajo': 'con margen bajo', ambos: 'sin precio o con margen bajo' };

/** Lo que queda en la bitácora. */
export function suggestedPriceText(input: SuggestedPriceInput, n: number, scopeName: string): string {
  return `Precio sugerido desde el costo (${scopeName}, ${ONLY_TEXT[input.only]}, margen ${input.config.defaultPct} %, terminaciones ${endingsText(input.config.endings)}): ${n} producto${n === 1 ? '' : 's'}`;
}
