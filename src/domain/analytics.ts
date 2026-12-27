/**
 * Bloque 260 → 261 (Etapa Z, fase 2): Finanzas › Análisis. Las cifras clave de una bodega en una sola pantalla, de
 * los últimos 30 días contra los 30 anteriores:
 *   1. Ventas, número de ventas y ticket promedio (con la tendencia por día).
 *   2. Ganancia bruta y los productos que más dejan.
 *   3. Horas y días pico.
 *   4. Productos parados: con stock y sin ventas (plata inmovilizada, al costo).
 *   5. Medios de pago (cuánto entra por Yape, efectivo…).
 *   6. Clientes que miraron su compra en vivo (registro de visitas del bloque 260).
 * Puro: recibe ventas, productos y visitas; devuelve datos listos para dibujar. Reutiliza `salesReport`, `heatmap` y
 * `rotations`, así cuenta igual que los reportes (sin anuladas, menos devoluciones, con descuentos).
 */
import { localDayKey } from './closing';
import { heatmap } from './heatmap';
import type { VisitLogItem } from './liveCart';
import { productCost } from './margin';
import { paymentLabel } from './payment';
import { productLabel } from './productProfile';
import { salesReport } from './reports';
import { rotations, unitsByProduct } from './rotation';
import type { Cents, PaymentMethod, Product, Sale } from './types';
import { addDays } from './velocity';

export const ANALYTICS_DAYS = 30;

export interface Kpi {
  value: number;
  previous: number;
  /** Cambio contra el periodo anterior, en %, con un decimal; null si antes no hubo nada. */
  changePct: number | null;
}

export interface DayPoint {
  day: string;
  netCents: Cents;
  count: number;
}

export interface Analytics {
  from: string;
  to: string;
  sales: Kpi;
  count: Kpi;
  ticket: Kpi;
  perDay: DayPoint[];
  /** Ganancia bruta solo de lo que tiene costo; `coveragePct` = parte del neto que tiene costo. */
  margin: { cents: Cents; pct: number | null; previousCents: Cents; coveragePct: number; withoutCost: number };
  topProfit: { productId: string; name: string; marginCents: Cents; marginPct: number | null; netCents: Cents; quantity: number }[];
  peak: { weekday: string; hour: number; netCents: Cents } | null;
  topHours: { hour: number; count: number; netCents: Cents; sharePct: number }[];
  stalled: { productId: string; name: string; stock: number; valueCents: Cents | null; lastSaleAt: string | null }[];
  stalledValueCents: Cents;
  payments: { method: PaymentMethod; label: string; cents: Cents; sharePct: number; count: number }[];
  live: { carts: number; devices: number; brands: { brand: string; count: number }[]; viewedPct: number | null };
}

const change = (now: number, before: number): number | null => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);
const kpi = (value: number, previous: number): Kpi => ({ value, previous, changePct: change(value, previous) });
const share = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : 0);

export interface AnalyticsInput {
  sales: Sale[];
  products: Product[];
  visits?: VisitLogItem[];
  /** Día local de hoy (AAAA-MM-DD). */
  today: string;
  days?: number;
  dayOf?: (iso: string) => string;
  hourOf?: (iso: string) => number;
  /** Para la rotación (por defecto, el final de hoy en Lima: 23:59:59, UTC−5). */
  now?: Date;
}

export function businessAnalytics(input: AnalyticsInput): Analytics {
  const days = input.days ?? ANALYTICS_DAYS;
  const dayOf = input.dayOf ?? localDayKey;
  const hourOf = input.hourOf ?? ((iso: string) => new Date(iso).getHours());
  const to = input.today;
  const from = addDays(to, -(days - 1));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));

  const cur = salesReport(input.sales, input.products, from, to, dayOf, hourOf);
  const prev = salesReport(input.sales, input.products, prevFrom, prevTo, dayOf, hourOf);
  const ticketNow = cur.salesCount ? Math.round(cur.netCents / cur.salesCount) : 0;
  const ticketBefore = prev.salesCount ? Math.round(prev.netCents / prev.salesCount) : 0;

  // Por día: el reporte de un solo día da el mismo neto que el del rango (mismas reglas).
  const inRange = input.sales.filter((s) => s.status === 'completed' && dayOf(s.createdAt) >= from && dayOf(s.createdAt) <= to);
  const perDay: DayPoint[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const daySales = inRange.filter((s) => dayOf(s.createdAt) === d);
    const r = daySales.length ? salesReport(daySales, input.products, d, d, dayOf, hourOf) : null;
    perDay.push({ day: d, netCents: r?.netCents ?? 0, count: r?.salesCount ?? 0 });
  }

  const topProfit = cur.byProduct
    .filter((p) => p.marginCents != null && p.marginCents > 0)
    .sort((a, b) => (b.marginCents ?? 0) - (a.marginCents ?? 0))
    .slice(0, 5)
    .map((p) => ({ productId: p.productId, name: p.name, marginCents: p.marginCents ?? 0, marginPct: p.marginPct, netCents: p.netCents, quantity: p.quantity }));

  const heat = heatmap(input.sales, from, to, dayOf, hourOf);
  const topHours = [...cur.byHour]
    .filter((h) => h.count > 0)
    .sort((a, b) => b.netCents - a.netCents || a.hour - b.hour)
    .slice(0, 3)
    .map((h) => ({ ...h, sharePct: share(h.netCents, cur.netCents) }));

  const rot = rotations(input.products, input.sales, input.now ?? new Date(`${addDays(to, 1)}T04:59:59Z`), days);
  const everLast = unitsByProduct(input.sales.filter((s) => s.status !== 'voided')).last;
  const stalled = input.products
    .filter((p) => p.active && p.stock > 0 && rot.get(p.id)?.speed === 'sin-ventas')
    .map((p) => {
      const cost = productCost(p, input.products);
      return { productId: p.id, name: productLabel(p), stock: p.stock, valueCents: cost == null ? null : Math.round(cost * p.stock), lastSaleAt: everLast.get(p.id) ?? null };
    })
    .sort((a, b) => (b.valueCents ?? -1) - (a.valueCents ?? -1) || a.name.localeCompare(b.name, 'es'));
  const stalledValueCents = stalled.reduce((a, s) => a + (s.valueCents ?? 0), 0);

  // Medios de pago: lo cobrado por cada uno (el vuelto no cuenta), solo ventas vigentes del periodo.
  const pay = new Map<PaymentMethod, { cents: number; count: number }>();
  for (const s of inRange)
    for (const p of s.payments) {
      const row = pay.get(p.method) ?? { cents: 0, count: 0 };
      row.cents += p.amountCents;
      row.count++;
      pay.set(p.method, row);
    }
  const payTotal = [...pay.values()].reduce((a, r) => a + r.cents, 0);
  const payments = [...pay.entries()]
    .map(([method, r]) => ({ method, label: paymentLabel(method), cents: r.cents, sharePct: share(r.cents, payTotal), count: r.count }))
    .sort((a, b) => b.cents - a.cents);

  const visits = (input.visits ?? []).filter((v) => {
    const d = dayOf(new Date(v.lastAt).toISOString());
    return d >= from && d <= to;
  });
  const carts = new Set(visits.map((v) => v.cartId)).size;
  const brands = new Map<string, number>();
  for (const v of visits) brands.set(v.brand === '¿?' ? 'Otro' : v.brand, (brands.get(v.brand === '¿?' ? 'Otro' : v.brand) ?? 0) + 1);

  return {
    from,
    to,
    sales: kpi(cur.netCents, prev.netCents),
    count: kpi(cur.salesCount, prev.salesCount),
    ticket: kpi(ticketNow, ticketBefore),
    perDay,
    margin: {
      cents: cur.margin.marginCents,
      pct: cur.margin.pct,
      previousCents: prev.margin.marginCents,
      coveragePct: share(cur.margin.netWithCostCents, cur.netCents),
      withoutCost: cur.margin.withoutCost,
    },
    topProfit,
    peak: heat.peak ? { weekday: heat.peak.label, hour: heat.peak.hour, netCents: heat.peak.netCents } : null,
    topHours,
    stalled,
    stalledValueCents,
    payments,
    live: {
      carts,
      devices: new Set(visits.map((v) => v.device)).size,
      brands: [...brands.entries()].map(([brand, count]) => ({ brand, count })).sort((a, b) => b.count - a.count || a.brand.localeCompare(b.brand)).slice(0, 5),
      viewedPct: cur.salesCount ? share(Math.min(carts, cur.salesCount), cur.salesCount) : null,
    },
  };
}

/** «▲ 12,5 % vs. los 30 días anteriores» / «▼ 3 %» / «sin datos antes». */
export function changeLabel(k: Kpi, days = ANALYTICS_DAYS): string {
  if (k.changePct == null) return k.value > 0 ? 'sin datos del periodo anterior' : 'sin ventas';
  if (k.changePct === 0) return `igual que los ${days} días anteriores`;
  return `${k.changePct > 0 ? 'sube' : 'baja'} ${Math.abs(k.changePct).toLocaleString('es-PE')} % vs. los ${days} días anteriores`;
}

/** «de 18:00 a 19:00». */
export const hourRange = (h: number) => `de ${String(h).padStart(2, '0')}:00 a ${String((h + 1) % 24).padStart(2, '0')}:00`;
