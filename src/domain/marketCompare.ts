/**
 * Comparar con el mercado (bloque 228): el precio de la tienda contra las últimas lecturas de los supermercados
 * (`domain/marketPrices.ts`). Lógica pura: «Plaza Vea S/ 4.90 · Tottus S/ 5.10 (hace 3 días)», la diferencia contra
 * el promedio y una alerta si se está muy por encima o muy por debajo.
 */
import { MARKET_STORES, type MarketPrice, type MarketStoreId } from './marketPrices';
import { formatPEN } from './money';
import type { Cents, Product } from './types';

/** Desde qué diferencia (%) contra el promedio del mercado se avisa. */
export const MARKET_ALERT_PCT = 15;

const STORE_LABEL = new Map<MarketStoreId, string>(MARKET_STORES.map((s) => [s.id, s.label]));
export const storeLabel = (id: MarketStoreId): string => STORE_LABEL.get(id) ?? id;

/** «hoy», «ayer», «hace 3 días» (días de calendario en Lima, UTC−5). */
export function agoText(iso: string, now: Date): string {
  const day = (t: number) => Math.floor((t - 5 * 3_600_000) / 86_400_000);
  const d = day(now.getTime()) - day(Date.parse(iso));
  if (d <= 0) return 'hoy';
  if (d === 1) return 'ayer';
  return `hace ${d} días`;
}

export interface MarketComparison {
  /** Lecturas de este producto, de la más barata a la más cara. */
  prices: MarketPrice[];
  minCents: Cents;
  maxCents: Cents;
  avgCents: Cents;
  /** (precio propio − promedio) / promedio, en %, redondeado. */
  diffPct: number;
  alert: 'caro' | 'barato' | null;
  /** «Plaza Vea S/ 4.90 · Tottus S/ 5.10 (hace 3 días)»: la fecha es la de la lectura más vieja que se muestra. */
  line: string;
  /** Alguna lectura vino por el nombre (no por el código): conviene mirarla antes de decidir. */
  byName: boolean;
}

/** Códigos del producto (el principal y los extra). */
const codesOf = (p: Pick<Product, 'barcode' | 'altBarcodes'>): string[] => [p.barcode, ...(p.altBarcodes ?? [])];

/** Lecturas por código, para buscar rápido. */
export function pricesByCode(prices: readonly MarketPrice[]): Map<string, MarketPrice[]> {
  const m = new Map<string, MarketPrice[]>();
  for (const p of prices) m.set(p.barcode, [...(m.get(p.barcode) ?? []), p]);
  return m;
}

/** Compara un producto; null si no hay lecturas o si el producto no tiene precio. */
export function compareWithMarket(
  product: Pick<Product, 'barcode' | 'altBarcodes' | 'priceCents'>,
  byCode: Map<string, MarketPrice[]>,
  now: Date,
  ownPriceCents: Cents = product.priceCents,
): MarketComparison | null {
  const seen = new Set<string>();
  const prices = codesOf(product)
    .flatMap((c) => byCode.get(c) ?? [])
    .filter((p) => !seen.has(p.store) && seen.add(p.store))
    .sort((a, b) => a.priceCents - b.priceCents || a.store.localeCompare(b.store));
  if (!prices.length || ownPriceCents <= 0) return null;
  const sum = prices.reduce((a, p) => a + p.priceCents, 0);
  const avgCents = Math.round(sum / prices.length);
  const diffPct = Math.round(((ownPriceCents - avgCents) / avgCents) * 100);
  const oldest = prices.reduce((a, p) => (Date.parse(p.at) < Date.parse(a.at) ? p : a));
  const line = `${prices.map((p) => `${storeLabel(p.store)} ${formatPEN(p.priceCents)}${p.offer ? ' (oferta)' : ''}`).join(' · ')} (${agoText(oldest.at, now)})`;
  return {
    prices,
    minCents: prices[0].priceCents,
    maxCents: prices[prices.length - 1].priceCents,
    avgCents,
    diffPct,
    alert: diffPct >= MARKET_ALERT_PCT ? 'caro' : diffPct <= -MARKET_ALERT_PCT ? 'barato' : null,
    line,
    byName: prices.some((p) => p.match === 'nombre'),
  };
}

export interface MarketReportRow {
  product: Product;
  comparison: MarketComparison;
}

export type MarketFilter = 'todos' | 'caros' | 'baratos';

/** Productos activos con lecturas, de la mayor diferencia (en valor absoluto) a la menor. */
export function marketReport(products: readonly Product[], prices: readonly MarketPrice[], now: Date, filter: MarketFilter = 'todos'): MarketReportRow[] {
  const byCode = pricesByCode(prices);
  const rows: MarketReportRow[] = [];
  for (const product of products) {
    if (!product.active) continue;
    const comparison = compareWithMarket(product, byCode, now);
    if (!comparison) continue;
    if (filter === 'caros' && comparison.alert !== 'caro') continue;
    if (filter === 'baratos' && comparison.alert !== 'barato') continue;
    rows.push({ product, comparison });
  }
  return rows.sort((a, b) => Math.abs(b.comparison.diffPct) - Math.abs(a.comparison.diffPct) || a.product.name.localeCompare(b.product.name));
}

/** Texto de la diferencia: «12 % más caro que el promedio», «igual al promedio». */
export function diffText(c: Pick<MarketComparison, 'diffPct'>): string {
  if (c.diffPct === 0) return 'igual al promedio del mercado';
  return `${Math.abs(c.diffPct)} % ${c.diffPct > 0 ? 'más caro' : 'más barato'} que el promedio`;
}

/** Resumen del reporte. */
export function marketSummary(rows: readonly MarketReportRow[]): { compared: number; caros: number; baratos: number } {
  return {
    compared: rows.length,
    caros: rows.filter((r) => r.comparison.alert === 'caro').length,
    baratos: rows.filter((r) => r.comparison.alert === 'barato').length,
  };
}
