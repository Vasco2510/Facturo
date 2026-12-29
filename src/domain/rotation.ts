import type { Product, Sale } from './types';

/**
 * Rotación (bloques 242 y 243): cuánto se vende de cada producto en una ventana de días, cuántos días alcanza el stock y
 * qué productos se llevan juntos. Lo usan el precio sugerido y el plan de ofertas. Las ventas anuladas no cuentan; las
 * devoluciones se restan; un combo vendido cuenta para él y para sus partes (mueve el stock de las partes).
 */

export const ROTATION_DAYS = 30;
/** Más de esto en días de stock = rota lento (candidato a oferta). */
export const SLOW_COVER_DAYS = 60;
/** Menos de esto en días de stock (y con ventas) = rota rápido. */
export const FAST_COVER_DAYS = 7;

export interface Rotation {
  productId: string;
  /** Unidades netas vendidas en la ventana. */
  units: number;
  perDay: number;
  /** Días que alcanza el stock al ritmo actual; null si no hubo ventas (Infinity no viaja bien en JSON). */
  coverDays: number | null;
  /** Tickets en los que apareció. */
  tickets: number;
  lastSaleAt: string | null;
  speed: 'rapida' | 'normal' | 'lenta' | 'sin-ventas';
}

const DAY_MS = 86_400_000;

/** Ventas dentro de la ventana (por fecha de la venta), sin anuladas. */
export function windowSales(sales: readonly Sale[], now: Date, days: number = ROTATION_DAYS): Sale[] {
  const from = now.getTime() - days * DAY_MS;
  return sales.filter((s) => s.status !== 'voided' && Date.parse(s.createdAt) >= from && Date.parse(s.createdAt) <= now.getTime());
}

/** Unidades netas por producto (devoluciones restadas, partes de combos incluidas). */
export function unitsByProduct(sales: readonly Sale[]): { units: Map<string, number>; tickets: Map<string, number>; last: Map<string, string> } {
  const units = new Map<string, number>();
  const tickets = new Map<string, number>();
  const last = new Map<string, string>();
  const add = (id: string, q: number) => units.set(id, (units.get(id) ?? 0) + q);
  for (const s of sales) {
    const seen = new Set<string>();
    for (const l of s.lines) {
      add(l.productId, l.quantity);
      for (const part of l.combo ?? []) add(part.productId, part.quantity * l.quantity);
      seen.add(l.productId);
    }
    for (const r of s.returns ?? []) for (const l of r.lines) add(l.productId, -l.quantity);
    for (const id of seen) {
      tickets.set(id, (tickets.get(id) ?? 0) + 1);
      if ((last.get(id) ?? '') < s.createdAt) last.set(id, s.createdAt);
    }
  }
  return { units, tickets, last };
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function rotationOf(product: Pick<Product, 'id' | 'stock'>, agg: ReturnType<typeof unitsByProduct>, days: number = ROTATION_DAYS): Rotation {
  const units = Math.max(0, round(agg.units.get(product.id) ?? 0, 3));
  const perDay = round(units / days, 3);
  const coverDays = perDay > 0 ? Math.round(Math.max(0, product.stock) / perDay) : null;
  const speed: Rotation['speed'] =
    perDay <= 0 ? 'sin-ventas' : coverDays! > SLOW_COVER_DAYS ? 'lenta' : coverDays! < FAST_COVER_DAYS ? 'rapida' : 'normal';
  return { productId: product.id, units, perDay, coverDays, tickets: agg.tickets.get(product.id) ?? 0, lastSaleAt: agg.last.get(product.id) ?? null, speed };
}

/** Rotación de todos los productos en la ventana. */
export function rotations(products: readonly Product[], sales: readonly Sale[], now: Date, days: number = ROTATION_DAYS): Map<string, Rotation> {
  const agg = unitsByProduct(windowSales(sales, now, days));
  return new Map(products.map((p) => [p.id, rotationOf(p, agg, days)]));
}

/** Texto corto de la rotación: «1.5 und/día, stock para 20 días». */
export function rotationText(r: Rotation, unit: Product['unit'] = 'und'): string {
  const u = unit === 'kg' ? 'kg' : 'und';
  if (r.speed === 'sin-ventas') return `Sin ventas en ${ROTATION_DAYS} días`;
  const pd = r.perDay >= 10 ? Math.round(r.perDay) : r.perDay >= 1 ? round(r.perDay, 1) : round(r.perDay, 2);
  return `${pd} ${u}/día, stock para ${r.coverDays} día${r.coverDays === 1 ? '' : 's'}`;
}

/** Cuántas veces se llevó cada par de productos en el mismo ticket (clave «a|b» con a < b). */
export function basketPairs(sales: readonly Sale[]): Map<string, number> {
  const pairs = new Map<string, number>();
  for (const s of sales) {
    const ids = [...new Set(s.lines.map((l) => l.productId))].sort();
    if (ids.length > 30) continue; // un pedido grande no dice nada de qué va con qué
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = `${ids[i]}|${ids[j]}`;
      pairs.set(k, (pairs.get(k) ?? 0) + 1);
    }
  }
  return pairs;
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
