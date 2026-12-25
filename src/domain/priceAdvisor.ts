import { storeLabel } from './marketCompare';
import type { MarketPrice } from './marketPrices';
import { marginPct, priceForMargin, productCost } from './margin';
import { formatPEN } from './money';
import { productLabel } from './productProfile';
import { rotationText, type Rotation } from './rotation';
import { NO_CATEGORY, roundToEnding, targetPct, type PricingConfig } from './suggestedPrice';
import type { Cents, Product } from './types';

/**
 * Precio de venta razonable (bloque 242). Para cada producto con costo se mezclan tres referencias con pesos:
 *
 *   precio base = (w_costo · costo × (1 + margen objetivo) + w_mercado · mediana del mercado × (1 + recargo de bodega)
 *                  + w_actual · precio actual) ÷ (suma de los pesos presentes)
 *   precio = base × (1 + ajuste por rotación)
 *
 * y luego tres límites, en este orden: nunca por debajo del margen mínimo (piso), no más de `maxAboveMarketPct` sobre la
 * mediana del mercado (salvo que el piso lo exija) y no más de `maxStepPct` de cambio por vez frente al precio actual
 * (salvo para salir de una pérdida). Al final se redondea a las terminaciones de la tienda. Si falta una referencia,
 * su peso se reparte entre las otras. Cada sugerencia trae su justificación (≥ 3 líneas) y una confianza.
 */

export interface AdvisorWeights {
  cost: number;
  market: number;
  current: number;
}

export interface AdvisorConfig {
  weights: AdvisorWeights;
  /** Recargo de una bodega sobre la mediana de los supermercados (cercanía, horario): %. */
  marketPremiumPct: number;
  /** Lo más que se sube sobre la mediana del mercado: %. */
  maxAboveMarketPct: number;
  /** Lo más que cambia el precio por vez: %. */
  maxStepPct: number;
  /** Ajustes por rotación: rota lento baja, rota rápido sube (en %). */
  slowAdjPct: number;
  fastAdjPct: number;
  /** Margen mínimo sobre el precio si Configuración no tiene uno: %. */
  fallbackMinMarginPct: number;
  /** Precios de mercado más viejos que esto no cuentan: días. */
  marketMaxAgeDays: number;
  /** Cambios menores que esto se dejan como están: %. */
  keepBelowPct: number;
}

export const DEFAULT_ADVISOR: AdvisorConfig = {
  weights: { cost: 0.45, market: 0.4, current: 0.15 },
  marketPremiumPct: 5,
  maxAboveMarketPct: 15,
  maxStepPct: 15,
  slowAdjPct: -4,
  fastAdjPct: 3,
  fallbackMinMarginPct: 10,
  marketMaxAgeDays: 30,
  keepBelowPct: 2,
};

export type AdviceAction = 'subir' | 'bajar' | 'mantener' | 'poner';
export type AdviceConfidence = 'alta' | 'media' | 'baja';

export interface MarketRef {
  medianCents: Cents;
  minCents: Cents;
  maxCents: Cents;
  stores: string[];
  /** Fecha del dato más nuevo. */
  at: string;
  count: number;
}

export interface PriceAdvice {
  productId: string;
  name: string;
  category: string;
  costCents: Cents;
  currentCents: Cents;
  suggestedCents: Cents;
  action: AdviceAction;
  /** Cambio frente al actual en %, o null si no tenía precio. */
  changePct: number | null;
  marginAfter: number;
  marginBefore: number | null;
  floorCents: Cents;
  targetPct: number;
  market: MarketRef | null;
  rotation: Rotation | null;
  /** Al menos tres líneas: costo, mercado, rotación y resultado. */
  why: string[];
  /** Límites que actuaron («piso», «tope de mercado», «tope por vez»). */
  limits: string[];
  confidence: AdviceConfidence;
  /** Precio base antes de límites y redondeo (para la tabla de detalle). */
  rawCents: Cents;
}

const DAY_MS = 86_400_000;
const pct1 = (n: number) => Math.round(n * 10) / 10;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** Referencia de mercado de un producto: el precio más nuevo de cada tienda, dentro de la edad máxima. */
export function marketRef(barcode: string, prices: readonly MarketPrice[], now: Date, maxAgeDays: number): MarketRef | null {
  const latest = new Map<string, MarketPrice>();
  const norm = (c: string) => c.replace(/^0+/, '');
  for (const p of prices) {
    if (norm(p.barcode) !== norm(barcode) || !(p.priceCents > 0)) continue;
    if (now.getTime() - Date.parse(p.at) > maxAgeDays * DAY_MS) continue;
    const prev = latest.get(p.store);
    if (!prev || prev.at < p.at) latest.set(p.store, p);
  }
  if (!latest.size) return null;
  const list = [...latest.values()];
  // El precio normal: una oferta de supermercado de un día no debe fijar el precio de la bodega.
  const cents = list.map((p) => Math.max(p.priceCents, p.regularCents || 0));
  return {
    medianCents: median(cents),
    minCents: Math.min(...cents),
    maxCents: Math.max(...cents),
    stores: list.map((p) => storeLabel(p.store)),
    at: list.map((p) => p.at).sort().at(-1)!,
    count: list.length,
  };
}

export function advisorProblem(c: AdvisorConfig): string | null {
  const w = c.weights;
  if (![w.cost, w.market, w.current].every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) return 'Cada peso va de 0 a 1';
  if (w.cost <= 0) return 'El peso del costo debe ser mayor que 0';
  if (c.maxStepPct < 1 || c.maxStepPct > 100) return 'El cambio por vez va de 1 % a 100 %';
  if (c.marketPremiumPct < -30 || c.marketPremiumPct > 50) return 'El recargo de bodega va de −30 % a 50 %';
  if (c.maxAboveMarketPct < 0 || c.maxAboveMarketPct > 100) return 'El tope sobre el mercado va de 0 % a 100 %';
  return null;
}

export interface AdviseInput {
  pricing: PricingConfig;
  minMarginPct: number | null;
  market: readonly MarketPrice[];
  rotations: Map<string, Rotation>;
  now: Date;
  config?: AdvisorConfig;
}

/** La sugerencia para un producto, o null si no tiene costo (sin costo no hay precio razonable que calcular). */
export function adviseProduct(p: Product, products: Product[], input: AdviseInput): PriceAdvice | null {
  const cfg = input.config ?? DEFAULT_ADVISOR;
  const cost = productCost(p, products);
  if (cost == null || !(cost > 0)) return null;
  const category = p.category?.trim() || NO_CATEGORY;
  const tPct = targetPct(p.category, input.pricing);
  const minPct = input.minMarginPct ?? cfg.fallbackMinMarginPct;
  const floor = Math.max(cost + 1, priceForMargin(cost, minPct));
  const costAnchor = Math.ceil((cost * (1000 + Math.round(tPct * 10))) / 1000);
  const market = marketRef(p.barcode, input.market, input.now, cfg.marketMaxAgeDays);
  const marketAnchor = market ? Math.round(market.medianCents * (1 + cfg.marketPremiumPct / 100)) : null;
  const current = p.priceCents > 0 ? p.priceCents : null;
  const rotation = input.rotations.get(p.id) ?? null;

  let wSum = cfg.weights.cost;
  let acc = cfg.weights.cost * costAnchor;
  if (marketAnchor != null && cfg.weights.market > 0) {
    wSum += cfg.weights.market;
    acc += cfg.weights.market * marketAnchor;
  }
  if (current != null && cfg.weights.current > 0) {
    wSum += cfg.weights.current;
    acc += cfg.weights.current * current;
  }
  const adj = !rotation ? 0 : rotation.speed === 'lenta' || (rotation.speed === 'sin-ventas' && p.stock > 0) ? cfg.slowAdjPct : rotation.speed === 'rapida' ? cfg.fastAdjPct : 0;
  const raw = Math.round((acc / wSum) * (1 + adj / 100));

  const limits: string[] = [];
  let price = raw;
  if (market) {
    const cap = Math.round(market.medianCents * (1 + cfg.maxAboveMarketPct / 100));
    if (price > cap) {
      price = cap;
      limits.push(`tope de mercado (+${cfg.maxAboveMarketPct} % sobre la mediana)`);
    }
  }
  if (current != null && current >= floor) {
    const up = Math.round(current * (1 + cfg.maxStepPct / 100));
    const down = Math.round(current * (1 - cfg.maxStepPct / 100));
    if (price > up) {
      price = up;
      limits.push(`tope por vez (+${cfg.maxStepPct} %)`);
    } else if (price < down) {
      price = down;
      limits.push(`tope por vez (−${cfg.maxStepPct} %)`);
    }
  }
  if (price < floor) {
    price = floor;
    limits.push(`piso de margen mínimo (${minPct} %)`);
  }
  let suggested = roundToEnding(price, input.pricing.endings);
  // Si el cambio es mínimo, mejor no mover la etiqueta.
  let action: AdviceAction;
  if (current == null) action = 'poner';
  else {
    const delta = ((suggested - current) / current) * 100;
    if (Math.abs(delta) < cfg.keepBelowPct && current >= floor) {
      suggested = current;
      action = 'mantener';
    } else action = suggested > current ? 'subir' : suggested < current ? 'bajar' : 'mantener';
  }
  const changePct = current == null ? null : pct1(((suggested - current) / current) * 100);
  const marginAfter = marginPct(suggested, cost);

  // Justificación.
  const why: string[] = [];
  why.push(`Costo unitario ${formatPEN(cost)}; con el margen objetivo de ${category} (${tPct} % sobre el costo) daría ${formatPEN(costAnchor)}.`);
  if (market) {
    const range = market.minCents === market.maxCents ? formatPEN(market.medianCents) : `${formatPEN(market.minCents)} a ${formatPEN(market.maxCents)}`;
    why.push(
      `Mercado: mediana ${formatPEN(market.medianCents)} en ${market.count} tienda${market.count === 1 ? '' : 's'} (${market.stores.join(', ')}; ${range}); ` +
        `una bodega puede ir ${cfg.marketPremiumPct >= 0 ? '+' : ''}${cfg.marketPremiumPct} % → ${formatPEN(marketAnchor!)}.`,
    );
  } else why.push('Sin precios de mercado recientes para este código: pesa más el costo (consúltalo en Vitrina › Mercado o en Caja).');
  if (rotation) {
    const rt = rotationText(rotation, p.unit);
    const tail =
      adj < 0 ? `rota lento: se baja ${Math.abs(adj)} % para que se mueva.` : adj > 0 ? `rota rápido: aguanta ${adj} % más.` : rotation.speed === 'sin-ventas' ? 'sin stock que mover: no se ajusta.' : 'rotación normal: sin ajuste.';
    why.push(`Rotación: ${rt}; ${tail}`);
  } else why.push('Rotación: sin datos de ventas.');
  const vs = current == null ? 'sin precio hasta hoy' : action === 'mantener' ? `se mantiene ${formatPEN(current)}` : `${changePct! > 0 ? '+' : ''}${changePct} % frente a ${formatPEN(current)}`;
  why.push(`Resultado ${formatPEN(suggested)}: margen ${marginAfter} % sobre el precio (mínimo ${minPct} %), ${vs}${limits.length ? `; actuó el ${limits.join(' y el ')}` : ''}.`);
  if (market && floor > Math.round(market.medianCents * (1 + cfg.maxAboveMarketPct / 100))) {
    why.push(`Ojo: con este costo no se puede competir (el piso ${formatPEN(floor)} pasa al mercado): negocia el costo con el proveedor.`);
  }

  const salesData = !!rotation && rotation.speed !== 'sin-ventas';
  const confidence: AdviceConfidence = market && market.count >= 2 && salesData ? 'alta' : market || salesData ? 'media' : 'baja';
  return {
    productId: p.id,
    name: productLabel(p),
    category,
    costCents: cost,
    currentCents: p.priceCents,
    suggestedCents: suggested,
    action,
    changePct,
    marginAfter,
    marginBefore: current == null ? null : marginPct(current, cost),
    floorCents: floor,
    targetPct: tPct,
    market,
    rotation,
    why,
    limits,
    confidence,
    rawCents: raw,
  };
}

export type AdviceFilter = 'todos' | 'cambios' | 'subir' | 'bajar' | 'perdida' | 'sin-precio';

export interface AdvicePlan {
  rows: PriceAdvice[];
  /** Productos activos sin costo: primero hay que anotar su costo (o leer la factura). */
  noCost: { productId: string; name: string }[];
  summary: { total: number; subir: number; bajar: number; mantener: number; poner: number; perdida: number };
}

export function advisePrices(products: Product[], input: AdviseInput, filter: AdviceFilter = 'cambios'): AdvicePlan {
  const rows: PriceAdvice[] = [];
  const noCost: AdvicePlan['noCost'] = [];
  const summary = { total: 0, subir: 0, bajar: 0, mantener: 0, poner: 0, perdida: 0 };
  for (const p of products) {
    if (!p.active && p.priceCents > 0) continue;
    const a = adviseProduct(p, products, input);
    if (!a) {
      if (p.active) noCost.push({ productId: p.id, name: productLabel(p) });
      continue;
    }
    summary.total++;
    summary[a.action]++;
    const loss = a.currentCents > 0 && a.currentCents < a.floorCents;
    if (loss) summary.perdida++;
    const keep =
      filter === 'todos' ||
      (filter === 'cambios' && a.action !== 'mantener') ||
      (filter === 'subir' && a.action === 'subir') ||
      (filter === 'bajar' && a.action === 'bajar') ||
      (filter === 'perdida' && loss) ||
      (filter === 'sin-precio' && a.action === 'poner');
    if (keep) rows.push(a);
  }
  // Primero lo urgente: a pérdida, sin precio, luego los cambios más grandes.
  const urgency = (a: PriceAdvice) => (a.currentCents > 0 && a.currentCents < a.floorCents ? 0 : a.action === 'poner' ? 1 : 2);
  rows.sort((a, b) => urgency(a) - urgency(b) || Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0) || a.name.localeCompare(b.name, 'es'));
  noCost.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { rows, noCost, summary };
}

export const ACTION_LABEL: Record<AdviceAction, string> = { subir: 'Subir', bajar: 'Bajar', mantener: 'Mantener', poner: 'Poner precio' };

/** Lo que queda en la bitácora al aplicar sugerencias. */
export function adviceLogText(n: number): string {
  return `Precio razonable sugerido (costo, mercado y rotación): ${n} producto${n === 1 ? '' : 's'}`;
}

/** Clave de este equipo para los pesos y límites elegidos en «Precios y ofertas». */
export const ADVISOR_STORAGE_KEY = 'pos-app/price-advisor';

const numIn = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback);

/** Lo guardado (o a mano) → config válida; lo que no sirve vuelve al valor por defecto. */
export function normalizeAdvisor(raw: unknown): AdvisorConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const w = (r.weights && typeof r.weights === 'object' ? r.weights : {}) as Record<string, unknown>;
  const d = DEFAULT_ADVISOR;
  const cfg: AdvisorConfig = {
    weights: { cost: numIn(w.cost, 0.05, 1, d.weights.cost), market: numIn(w.market, 0, 1, d.weights.market), current: numIn(w.current, 0, 1, d.weights.current) },
    marketPremiumPct: numIn(r.marketPremiumPct, -30, 50, d.marketPremiumPct),
    maxAboveMarketPct: numIn(r.maxAboveMarketPct, 0, 100, d.maxAboveMarketPct),
    maxStepPct: numIn(r.maxStepPct, 1, 100, d.maxStepPct),
    slowAdjPct: numIn(r.slowAdjPct, -20, 0, d.slowAdjPct),
    fastAdjPct: numIn(r.fastAdjPct, 0, 20, d.fastAdjPct),
    fallbackMinMarginPct: numIn(r.fallbackMinMarginPct, 0, 60, d.fallbackMinMarginPct),
    marketMaxAgeDays: numIn(r.marketMaxAgeDays, 1, 365, d.marketMaxAgeDays),
    keepBelowPct: numIn(r.keepBelowPct, 0, 10, d.keepBelowPct),
  };
  return advisorProblem(cfg) ? { ...d, weights: { ...d.weights } } : cfg;
}
