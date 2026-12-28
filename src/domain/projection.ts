import { localDayKey } from './closing';
import { productCost } from './margin';
import { unitsByProduct } from './rotation';
import type { Cents, Product, Sale } from './types';
import { addDays } from './velocity';

/**
 * Proyecciones (bloque 163, sin IA). Para cada producto:
 * - Venta diaria esperada = promedio de las últimas semanas completas (hasta ayer) con más peso a lo reciente
 *   (la semana más nueva pesa N, la siguiente N−1… la más vieja 1), dividido entre 7.
 * - Ajuste por día de la semana con el índice de TODA la tienda (por producto hay muy pocos datos): cuánto se vende
 *   cada día comparado con el promedio, entre 0.5 y 1.5 y normalizado para que la semana sume 7.
 * - Días hasta agotar: se consume el stock día a día con la venta esperada de cada día; fecha estimada.
 * - Ganancia esperada diaria/semanal/mensual = venta esperada × (precio − costo) actual; sin costo = null.
 * - Confianza por semanas de historial de la tienda: < 2 «poco historial», 2–3 media, ≥ 4 alta.
 * Las anuladas no cuentan, las devoluciones se restan y un combo vendido cuenta para sus partes (`unitsByProduct`).
 */

export const PROJECTION_WEEKS = 8;
export const MAX_STOCKOUT_DAYS = 365;
const MIN_FACTOR = 0.5;
const MAX_FACTOR = 1.5;

export type Confidence = 'alta' | 'media' | 'poco-historial';

export interface ProductProjection {
  productId: string;
  /** Unidades por día en promedio (sin el ajuste por día de la semana). */
  perDay: number;
  /** Lo esperado para `today` (con el ajuste de su día de la semana). */
  today: number;
  week: number;
  month: number;
  /** Días hasta quedarse sin stock; null si no se vende o pasa de un año. 0 = ya no tiene. */
  daysToStockout: number | null;
  stockoutOn: string | null;
  /** Ganancia esperada por unidad × venta esperada; null sin costo. */
  profit: { day: Cents; week: Cents; month: Cents } | null;
  confidence: Confidence;
  /** Semanas completas de historial usadas. */
  weeks: number;
}

export interface Projections {
  byProduct: Map<string, ProductProjection>;
  /** Índice por día de la semana (0 = domingo … 6 = sábado); suma 7. */
  weekdayFactor: number[];
  weeks: number;
  confidence: Confidence;
  /** Ganancia esperada de toda la tienda (solo productos con costo). */
  profit: { day: Cents; week: Cents; month: Cents };
  withoutCost: number;
}

export interface ProjectionInput {
  sales: readonly Sale[];
  products: readonly Product[];
  /** Día local de hoy (AAAA-MM-DD); se usan las semanas completas que terminan ayer. */
  today: string;
  weeks?: number;
  dayOf?: (iso: string) => string;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

export function confidenceOf(weeks: number): Confidence {
  return weeks >= 4 ? 'alta' : weeks >= 2 ? 'media' : 'poco-historial';
}

export const CONFIDENCE_LABEL: Record<Confidence, string> = { alta: 'Confianza alta', media: 'Confianza media', 'poco-historial': 'Poco historial' };

/** Índice por día de la semana de la tienda: 7 valores entre 0.5 y 1.5 que suman 7 (todos 1 sin datos). */
export function weekdayFactors(unitsPerDay: Map<string, number>): number[] {
  const sum = Array(7).fill(0);
  const count = Array(7).fill(0);
  for (const [day, units] of unitsPerDay) {
    sum[weekday(day)] += units;
    count[weekday(day)]++;
  }
  const avg = sum.map((s, i) => (count[i] ? s / count[i] : 0));
  const mean = avg.reduce((a, b) => a + b, 0) / 7;
  if (mean <= 0 || count.some((c) => c === 0)) return Array(7).fill(1);
  const clamped = avg.map((a) => Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, a / mean)));
  const total = clamped.reduce((a, b) => a + b, 0);
  return clamped.map((f) => round3((f * 7) / total));
}

export function projectSales(input: ProjectionInput): Projections {
  const dayOf = input.dayOf ?? localDayKey;
  const maxWeeks = input.weeks ?? PROJECTION_WEEKS;
  const end = addDays(input.today, -1);
  const valid = input.sales.filter((s) => s.status !== 'voided');
  // Semanas completas de historial: desde la primera venta de la tienda hasta ayer.
  const firstDay = valid.reduce<string | null>((min, s) => {
    const d = dayOf(s.createdAt);
    return min == null || d < min ? d : min;
  }, null);
  const span = firstDay && firstDay <= end ? Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / 86_400_000 + 1) : 0;
  const weeks = Math.min(maxWeeks, Math.floor(span / 7));
  // Con menos de una semana de historial se usa el promedio simple de los días que hay (confianza «poco historial»).
  const buckets = weeks || (span > 0 ? 1 : 0);
  const bucketDays = weeks ? 7 : span;
  const start = addDays(input.today, -(weeks ? weeks * 7 : span));

  // Ventas de cada día de la ventana.
  const byDay = new Map<string, Sale[]>();
  for (const s of valid) {
    const d = dayOf(s.createdAt);
    if (d < start || d > end) continue;
    const list = byDay.get(d);
    if (list) list.push(s);
    else byDay.set(d, [s]);
  }
  const storeUnits = new Map<string, number>();
  const weekUnits = new Map<string, number[]>(); // por producto: unidades por semana, [0] = la más reciente
  for (const [d, list] of byDay) {
    const k = Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / (bucketDays * 86_400_000));
    const { units } = unitsByProduct(list);
    let dayTotal = 0;
    for (const [id, q] of units) {
      const w = weekUnits.get(id) ?? Array(buckets).fill(0);
      w[k] += q;
      weekUnits.set(id, w);
      dayTotal += q;
    }
    storeUnits.set(d, dayTotal);
  }
  // Los días sin ventas también cuentan (con 0) para el índice semanal.
  for (let i = 0; i < buckets * bucketDays; i++) {
    const d = addDays(start, i);
    if (!storeUnits.has(d)) storeUnits.set(d, 0);
  }
  const factors = weeks >= 2 ? weekdayFactors(storeUnits) : Array(7).fill(1);
  const confidence = confidenceOf(weeks);
  const weightSum = (buckets * (buckets + 1)) / 2;

  const byProduct = new Map<string, ProductProjection>();
  const total = { day: 0, week: 0, month: 0 };
  let withoutCost = 0;
  for (const p of input.products) {
    if (!p.active) continue;
    const w = weekUnits.get(p.id);
    const weighted = w && buckets ? w.reduce((acc, q, k) => acc + Math.max(0, q) * (buckets - k), 0) / weightSum : 0;
    const perDay = bucketDays ? round3(weighted / bucketDays) : 0;
    const todayQty = round3(perDay * factors[weekday(input.today)]);
    let daysToStockout: number | null = null;
    if (perDay > 0) {
      let left = Math.max(0, p.stock);
      let n = 0;
      while (left > 0 && n < MAX_STOCKOUT_DAYS) {
        left -= perDay * factors[weekday(addDays(input.today, n))];
        n++;
      }
      daysToStockout = left > 0 ? null : p.stock <= 0 ? 0 : n;
    }
    const cost = productCost(p, input.products as Product[]);
    const unitProfit = cost == null ? null : p.priceCents - cost;
    const profit = unitProfit == null ? null : { day: Math.round(todayQty * unitProfit), week: Math.round(perDay * 7 * unitProfit), month: Math.round(perDay * 30 * unitProfit) };
    if (profit) {
      total.day += profit.day;
      total.week += profit.week;
      total.month += profit.month;
    } else if (perDay > 0) withoutCost++;
    byProduct.set(p.id, {
      productId: p.id, perDay, today: todayQty, week: round3(perDay * 7), month: round3(perDay * 30),
      daysToStockout, stockoutOn: daysToStockout == null ? null : addDays(input.today, daysToStockout),
      profit, confidence, weeks,
    });
  }
  return { byProduct, weekdayFactor: factors, weeks, confidence, profit: total, withoutCost };
}

/** Los que se acaban dentro de `days` días (ya sin stock incluidos), el más urgente primero. */
export function runningOut(proj: Projections, days = 14): ProductProjection[] {
  return [...proj.byProduct.values()]
    .filter((x) => x.daysToStockout != null && x.daysToStockout <= days)
    .sort((a, b) => a.daysToStockout! - b.daysToStockout! || b.perDay - a.perDay);
}
