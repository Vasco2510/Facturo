import { productLabel } from './productProfile';
import { localDayKey } from './closing';
import { supplierOfProducts, type OrderLine, type SuggestedOrder, type Supplier } from './suppliers';
import type { Product, Sale, StockMovement } from './types';

/**
 * Pedido sugerido por ventas (bloque 80): cuánto pedir para cubrir N días según la venta diaria
 * promedio de los últimos días, sin quedar por debajo del stock mínimo.
 * - Lo vendido es lo de ventas vigentes menos lo devuelto; un combo cuenta como venta de sus partes.
 * - Los combos no se piden (no tienen stock propio).
 * - Por unidad se redondea hacia arriba a enteros; por kg, hacia arriba a 3 decimales.
 */
export interface VelocityOptions {
  coverDays: number; // días a cubrir con el pedido
  windowDays: number; // días de historia para el promedio
  today: string; // YYYY-MM-DD (hora local)
}

export interface VelocityLine extends OrderLine {
  dailyAvg: number; // venta diaria promedio, 3 decimales
  sold: number; // vendido en la ventana
}

export interface VelocityOrder extends SuggestedOrder {
  lines: VelocityLine[];
}

export const DEFAULT_COVER_DAYS = 7;
export const DEFAULT_WINDOW_DAYS = 28;
export const MAX_COVER_DAYS = 60;

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const ceil3 = (n: number) => Math.ceil(round3(n * 1000)) / 1000; // evita que 0.1+0.2 suba un milésimo de más

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function coverDaysProblem(n: number): string | null {
  return Number.isInteger(n) && n >= 1 && n <= MAX_COVER_DAYS ? null : `Elige entre 1 y ${MAX_COVER_DAYS} días`;
}

/** Cantidad vendida por producto (partes de combos incluidas) en los días [from, to]. */
export function soldQuantities(sales: Sale[], from: string, to: string, dayOf: (iso: string) => string = localDayKey): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string, q: number) => out.set(id, round3((out.get(id) ?? 0) + q));
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    const d = dayOf(s.createdAt);
    if (d < from || d > to) continue;
    const returned = new Map<string, number>();
    for (const r of s.returns ?? []) for (const l of r.lines) returned.set(l.productId, (returned.get(l.productId) ?? 0) + l.quantity);
    for (const l of s.lines) {
      const q = round3(l.quantity - (returned.get(l.productId) ?? 0));
      if (q <= 0) continue;
      if (l.combo?.length) for (const part of l.combo) add(part.productId, q * part.quantity);
      else add(l.productId, q);
    }
  }
  return out;
}

export function velocityOrders(
  products: Product[],
  suppliers: Supplier[],
  movements: StockMovement[],
  sales: Sale[],
  opts: VelocityOptions,
  dayOf: (iso: string) => string = localDayKey,
): VelocityOrder[] {
  const from = addDays(opts.today, -(opts.windowDays - 1));
  const sold = soldQuantities(sales, from, opts.today, dayOf);
  const of = supplierOfProducts(products, suppliers, movements);
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  const groups = new Map<string, VelocityOrder>();
  for (const p of products) {
    if (!p.active || p.combo?.length) continue;
    const qty = sold.get(p.id) ?? 0;
    const dailyAvg = round3(qty / opts.windowDays);
    const target = Math.max(dailyAvg * opts.coverDays, p.minStock);
    const raw = target - Math.max(p.stock, 0);
    if (raw <= 0) continue;
    const quantity = p.unit === 'kg' ? ceil3(raw) : Math.ceil(round3(raw));
    if (quantity <= 0) continue;
    const sid = of.get(p.id) ?? '';
    const g = groups.get(sid) ?? { supplier: byId.get(sid) ?? null, lines: [] };
    g.lines.push({ productId: p.id, barcode: p.barcode, name: productLabel(p), unit: p.unit, stock: p.stock, minStock: p.minStock, quantity, dailyAvg, sold: qty });
    groups.set(sid, g);
  }
  for (const g of groups.values()) g.lines.sort((a, b) => b.dailyAvg - a.dailyAvg || a.name.localeCompare(b.name, 'es'));
  return [...groups.values()].sort((a, b) => {
    if (!a.supplier !== !b.supplier) return a.supplier ? -1 : 1;
    return (a.supplier?.name ?? '').localeCompare(b.supplier?.name ?? '', 'es');
  });
}
