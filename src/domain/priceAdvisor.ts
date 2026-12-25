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
 *
 * Bloque 247 (docs/ESTRATEGIA-PRECIOS.md, lo que hacen las cadenas): cada producto tiene un ROL.
 *  - «clave» (KVI): se vende mucho y el cliente lo compara (hay precio de supermercado). Se pega al mercado: pesa más
 *    el mercado, el recargo de bodega es chico y el tope sobre la mediana es corto. Se revisa cada semana.
 *  - «conveniencia»: nadie lo compara (sin precio de mercado) y no es de los que más se venden. Aguanta un margen
 *    un poco mayor (`convenienceBonusPct` sobre el margen objetivo). Se revisa cada mes.
 *  - «base»: el resto, como antes. Se revisa cada dos semanas.
 * Y como las cadenas, que cambian el precio regular pocas veces al año: si el precio cambió hace menos de
 * `minDaysBetweenChanges` días, se mantiene salvo que haya pérdida (piso) o subió el costo.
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
  /** Bloque 247 — productos clave: recargo y tope sobre la mediana del mercado (%), y qué parte de los más vendidos cuenta. */
  kviPremiumPct: number;
  kviMaxAbovePct: number;
  kviTopShare: number;
  /** Bloque 247 — conveniencia (nadie lo compara): puntos extra sobre el margen objetivo de la categoría. */
  convenienceBonusPct: number;
  /** Bloque 247 — no mover una etiqueta que cambió hace menos de estos días (salvo pérdida o costo que subió). */
  minDaysBetweenChanges: number;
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
  kviPremiumPct: 1,
  kviMaxAbovePct: 3,
  kviTopShare: 0.2,
  convenienceBonusPct: 5,
  minDaysBetweenChanges: 14,
};

/** Rol del producto en la estrategia de precios (bloque 247). */
export type ItemRole = 'clave' | 'base' | 'conveniencia';

export const ROLE_LABEL: Record<ItemRole, string> = { clave: 'Clave', base: 'Base', conveniencia: 'Conveniencia' };

/** Cada cuánto conviene revisar el precio de cada rol (días). */
export const ROLE_REVIEW_DAYS: Record<ItemRole, number> = { clave: 7, base: 14, conveniencia: 30 };

/**
 * Los que más se venden (unidades por día) dentro de la parte `share` de los productos que se vendieron: el umbral
 * de unidades/día desde el que un producto es «de los más vendidos». Infinity si no hubo ventas.
 */
export function topSellerThreshold(rotations: Map<string, Rotation>, share: number): number {
  const rates = [...rotations.values()].map((r) => r.perDay).filter((x) => x > 0).sort((a, b) => b - a);
  if (rates.length === 0) return Infinity;
  const k = Math.max(1, Math.ceil(rates.length * share));
  return rates[k - 1];
}

/** Clave = se compara (hay mercado) y es de los más vendidos o rota rápido; conveniencia = sin mercado y no top. */
export function itemRole(rotation: Rotation | null, market: MarketRef | null, topThreshold: number): ItemRole {
  const top = !!rotation && rotation.perDay > 0 && (rotation.speed === 'rapida' || rotation.perDay >= topThreshold);
  if (market && top) return 'clave';
  if (!market && !top) return 'conveniencia';
  return 'base';
}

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
  /** Bloque 247: rol del producto y cada cuántos días revisar su precio. */
  role: ItemRole;
  reviewDays: number;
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
  /** Bloque 247: cuándo cambió por última vez el precio de cada producto (ISO). Sin dato, no se frena. */
  lastPriceChangeAt?: Map<string, string>;
  /** Umbral de «más vendidos» ya calculado (advisePrices lo calcula una vez). */
  topThreshold?: number;
}

/** La sugerencia para un producto, o null si no tiene costo (sin costo no hay precio razonable que calcular). */
export function adviseProduct(p: Product, products: Product[], input: AdviseInput): PriceAdvice | null {
  const cfg = input.config ?? DEFAULT_ADVISOR;
  const cost = productCost(p, products);
  if (cost == null || !(cost > 0)) return null;
  const category = p.category?.trim() || NO_CATEGORY;
  const market = marketRef(p.barcode, input.market, input.now, cfg.marketMaxAgeDays);
  const rotation = input.rotations.get(p.id) ?? null;
  const role = itemRole(rotation, market, input.topThreshold ?? topSellerThreshold(input.rotations, cfg.kviTopShare));
  const baseTarget = targetPct(p.category, input.pricing);
  const tPct = role === 'conveniencia' ? baseTarget + cfg.convenienceBonusPct : baseTarget;
  const premiumPct = role === 'clave' ? cfg.kviPremiumPct : cfg.marketPremiumPct;
  const capPct = role === 'clave' ? cfg.kviMaxAbovePct : cfg.maxAboveMarketPct;
  // Clave: el mercado pesa el doble (el cliente se sabe ese precio).
  const wMarket = role === 'clave' ? cfg.weights.market * 2 : cfg.weights.market;
  const minPct = input.minMarginPct ?? cfg.fallbackMinMarginPct;
  const floor = Math.max(cost + 1, priceForMargin(cost, minPct));
  const costAnchor = Math.ceil((cost * (1000 + Math.round(tPct * 10))) / 1000);
  const marketAnchor = market ? Math.round(market.medianCents * (1 + premiumPct / 100)) : null;
  const current = p.priceCents > 0 ? p.priceCents : null;

  let wSum = cfg.weights.cost;
  let acc = cfg.weights.cost * costAnchor;
  if (marketAnchor != null && wMarket > 0) {
    wSum += wMarket;
    acc += wMarket * marketAnchor;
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
    const cap = Math.round(market.medianCents * (1 + capPct / 100));
    if (price > cap) {
      price = cap;
      limits.push(`tope de mercado (+${capPct} % sobre la mediana)`);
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
  // Bloque 247: una etiqueta recién cambiada no se vuelve a mover, salvo para salir de una pérdida.
  let recentDays: number | null = null;
  const lastAt = input.lastPriceChangeAt?.get(p.id);
  if (lastAt && current != null && action !== 'mantener' && current >= floor) {
    const days = Math.floor((input.now.getTime() - Date.parse(lastAt)) / DAY_MS);
    if (days >= 0 && days < cfg.minDaysBetweenChanges) {
      recentDays = days;
      suggested = current;
      action = 'mantener';
    }
  }
  const changePct = current == null ? null : pct1(((suggested - current) / current) * 100);
  const marginAfter = marginPct(suggested, cost);

  // Justificación.
  const why: string[] = [];
  why.push(`Costo unitario ${formatPEN(cost)}; con el margen objetivo de ${category} (${tPct} % sobre el costo${role === 'conveniencia' ? `, ${baseTarget} % + ${cfg.convenienceBonusPct} por conveniencia` : ''}) daría ${formatPEN(costAnchor)}.`);
  if (market) {
    const range = market.minCents === market.maxCents ? formatPEN(market.medianCents) : `${formatPEN(market.minCents)} a ${formatPEN(market.maxCents)}`;
    why.push(
      `Mercado: mediana ${formatPEN(market.medianCents)} en ${market.count} tienda${market.count === 1 ? '' : 's'} (${market.stores.join(', ')}; ${range}); ` +
        `una bodega puede ir ${premiumPct >= 0 ? '+' : ''}${premiumPct} % → ${formatPEN(marketAnchor!)}.`,
    );
  } else why.push('Sin precios de mercado recientes para este código: pesa más el costo (consúltalo en Vitrina › Mercado o en Caja).');
  if (rotation) {
    const rt = rotationText(rotation, p.unit);
    const tail =
      adj < 0 ? `rota lento: se baja ${Math.abs(adj)} % para que se mueva.` : adj > 0 ? `rota rápido: aguanta ${adj} % más.` : rotation.speed === 'sin-ventas' ? 'sin stock que mover: no se ajusta.' : 'rotación normal: sin ajuste.';
    why.push(`Rotación: ${rt}; ${tail}`);
  } else why.push('Rotación: sin datos de ventas.');
  const roleWhy: Record<ItemRole, string> = {
    clave: `Rol: clave (se vende mucho y el cliente lo compara con el supermercado): se pega al mercado, máximo +${capPct} %; revisar cada semana.`,
    base: `Rol: base: mezcla costo y mercado; revisar cada ${ROLE_REVIEW_DAYS.base} días.`,
    conveniencia: 'Rol: conveniencia (nadie lo compara y no es de los que más se venden): aguanta un poco más de margen; revisar cada mes.',
  };
  why.push(roleWhy[role]);
  if (recentDays != null) why.push(`El precio cambió hace ${recentDays} día${recentDays === 1 ? '' : 's'}: se espera a la próxima revisión (cada ${cfg.minDaysBetweenChanges} días) para no mover la etiqueta seguido.`);
  const vs = current == null ? 'sin precio hasta hoy' : action === 'mantener' ? `se mantiene ${formatPEN(current)}` : `${changePct! > 0 ? '+' : ''}${changePct} % frente a ${formatPEN(current)}`;
  why.push(`Resultado ${formatPEN(suggested)}: margen ${marginAfter} % sobre el precio (mínimo ${minPct} %), ${vs}${limits.length ? `; actuó el ${limits.join(' y el ')}` : ''}.`);
  if (market && floor > Math.round(market.medianCents * (1 + capPct / 100))) {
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
    role,
    reviewDays: ROLE_REVIEW_DAYS[role],
  };
}

/** Fecha del último cambio de precio de cada producto (bloque 247), desde el historial de cambios. */
export function lastPriceChanges(changes: readonly { productId: string; createdAt: string }[]): Map<string, string> {
  const last = new Map<string, string>();
  for (const c of changes) {
    const prev = last.get(c.productId);
    if (!prev || Date.parse(c.createdAt) > Date.parse(prev)) last.set(c.productId, c.createdAt);
  }
  return last;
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
  const topThreshold = input.topThreshold ?? topSellerThreshold(input.rotations, (input.config ?? DEFAULT_ADVISOR).kviTopShare);
  for (const p of products) {
    if (!p.active && p.priceCents > 0) continue;
    const a = adviseProduct(p, products, { ...input, topThreshold });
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
    kviPremiumPct: numIn(r.kviPremiumPct, -20, 30, d.kviPremiumPct),
    kviMaxAbovePct: numIn(r.kviMaxAbovePct, 0, 50, d.kviMaxAbovePct),
    kviTopShare: numIn(r.kviTopShare, 0.05, 1, d.kviTopShare),
    convenienceBonusPct: numIn(r.convenienceBonusPct, 0, 30, d.convenienceBonusPct),
    minDaysBetweenChanges: numIn(r.minDaysBetweenChanges, 0, 90, d.minDaysBetweenChanges),
  };
  return advisorProblem(cfg) ? { ...d, weights: { ...d.weights } } : cfg;
}
