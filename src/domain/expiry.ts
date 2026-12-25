import { productLabel } from './productProfile';
import type { Product, StockMovement } from './types';

/** Vencimientos (bloque 57): fecha opcional por línea de recepción y avisos de lo que vence pronto. */

export const EXPIRY_WARN_DAYS = [7, 15, 30, 60, 90] as const;
export const DEFAULT_WARN_DAYS = 30;

/** ¿Es una fecha real AAAA-MM-DD (entre 2000 y 2099)? */
export function isValidDay(day: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(day + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Días de `from` a `to` (ambos AAAA-MM-DD): negativo si `to` ya pasó. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000);
}

export interface ExpiringLot {
  productId: string;
  name: string;
  expiresOn: string;
  receivedAt: string; // ISO de la recepción
  receivedQty: number;
  /** Lo que podría quedar de esa recepción: se supone que se vende primero lo más antiguo. */
  remainingQty: number;
  daysLeft: number; // negativo = vencido hace tantos días
  status: 'vencido' | 'pronto';
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Lotes con fecha de vencimiento que vencen dentro de `warnDays` días (o ya vencieron) y de los que
 * podría quedar stock. Como no se registra de qué lote sale cada venta, se supone que sale primero lo
 * más antiguo: el stock de hoy se reparte desde la recepción más nueva hacia atrás. Es un aviso aproximado.
 */
export function expiringLots(products: Product[], movements: StockMovement[], today: string, warnDays = DEFAULT_WARN_DAYS): ExpiringLot[] {
  const byProduct = new Map<string, StockMovement[]>();
  for (const m of movements) {
    if (m.type !== 'purchase' || m.quantity <= 0) continue;
    const list = byProduct.get(m.productId);
    if (list) list.push(m);
    else byProduct.set(m.productId, [m]);
  }
  const out: ExpiringLot[] = [];
  for (const p of products) {
    const lots = byProduct.get(p.id);
    if (!p.active || !lots?.some((m) => m.expiresOn)) continue;
    let left = Math.max(0, p.stock);
    // De la más nueva a la más antigua.
    for (const m of [...lots].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))) {
      if (left <= 0) break;
      const remaining = round3(Math.min(m.quantity, left));
      left = round3(left - remaining);
      if (!m.expiresOn) continue;
      const daysLeft = daysBetween(today, m.expiresOn);
      if (daysLeft > warnDays) continue;
      out.push({
        productId: p.id, name: productLabel(p), expiresOn: m.expiresOn, receivedAt: m.createdAt, receivedQty: m.quantity,
        remainingQty: remaining, daysLeft, status: daysLeft < 0 ? 'vencido' : 'pronto',
      });
    }
  }
  return out.sort((a, b) => (a.expiresOn < b.expiresOn ? -1 : a.expiresOn > b.expiresOn ? 1 : a.name.localeCompare(b.name, 'es')));
}

export function daysLeftLabel(daysLeft: number): string {
  if (daysLeft < -1) return `venció hace ${-daysLeft} días`;
  if (daysLeft === -1) return 'venció ayer';
  if (daysLeft === 0) return 'vence hoy';
  if (daysLeft === 1) return 'vence mañana';
  return `vence en ${daysLeft} días`;
}
