import { productLabel } from './productProfile';
import { lotValueCents, stockLots } from './stockLots';
import type { Cents, Product, StockMovement } from './types';

/** Vencimientos (bloque 57): fecha opcional por línea de recepción y avisos de lo que vence pronto. */

export const EXPIRY_WARN_DAYS = [7, 15, 30, 60, 90] as const;
export const DEFAULT_WARN_DAYS = 30;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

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
  /** Id del lote (bloque 161): el de la recepción. */
  lotId: string;
  productId: string;
  name: string;
  expiresOn: string;
  receivedAt: string; // ISO de la recepción
  receivedQty: number;
  /** Lo que queda de ese lote según el repaso FEFO de los movimientos (`stockLots.ts`). */
  remainingQty: number;
  daysLeft: number; // negativo = vencido hace tantos días
  status: 'vencido' | 'pronto';
  /** Lo que queda a costo; sin costo conocido = undefined. */
  valueCents?: Cents;
  supplier?: string;
  document?: string;
}

/**
 * Lotes con fecha de vencimiento que vencen dentro de `warnDays` días (o ya vencieron) y de los que queda stock.
 * Desde el bloque 161 lo que queda de cada lote sale del repaso de movimientos: cada venta descuenta del lote que
 * vence primero (FEFO), la merma «vencido» de los lotes con fecha y el conteo cuadra con el stock real.
 */
export function expiringLots(products: Product[], movements: StockMovement[], today: string, warnDays = DEFAULT_WARN_DAYS): ExpiringLot[] {
  const out: ExpiringLot[] = [];
  const names = new Map(products.map((p) => [p.id, productLabel(p)]));
  for (const lot of stockLots(products, movements)) {
    if (!lot.expiresOn) continue;
    const daysLeft = daysBetween(today, lot.expiresOn);
    if (daysLeft > warnDays) continue;
    const valueCents = lotValueCents(lot, products);
    out.push({
      lotId: lot.id, productId: lot.productId, name: names.get(lot.productId) ?? lot.productId, expiresOn: lot.expiresOn,
      receivedAt: lot.receivedAt, receivedQty: lot.receivedQty, remainingQty: lot.remainingQty, daysLeft,
      status: daysLeft < 0 ? 'vencido' : 'pronto',
      ...(valueCents != null ? { valueCents } : {}),
      ...(lot.supplier ? { supplier: lot.supplier } : {}),
      ...(lot.document ? { document: lot.document } : {}),
    });
  }
  return out.sort((a, b) => (a.expiresOn < b.expiresOn ? -1 : a.expiresOn > b.expiresOn ? 1 : a.name.localeCompare(b.name, 'es')));
}

/** Grupos de la pantalla (bloque 161): vencido, vence en 7, en 15 y en 30 días. */
export const EXPIRY_BUCKETS = [
  { id: 'vencido', label: 'Vencidos', maxDays: -1 },
  { id: 'd7', label: 'Vence en 7 días', maxDays: 7 },
  { id: 'd15', label: 'Vence en 15 días', maxDays: 15 },
  { id: 'd30', label: 'Vence en 30 días', maxDays: 30 },
] as const;
export type ExpiryBucketId = (typeof EXPIRY_BUCKETS)[number]['id'];

export interface ExpiryBucket {
  id: ExpiryBucketId;
  label: string;
  lots: ExpiringLot[];
  units: number;
  /** Valor en riesgo a costo de los lotes con costo conocido. */
  valueCents: Cents;
  /** Lotes sin costo: su valor no entra en `valueCents`. */
  noCost: number;
}

export function bucketOf(daysLeft: number): ExpiryBucketId | null {
  if (daysLeft < 0) return 'vencido';
  if (daysLeft <= 7) return 'd7';
  if (daysLeft <= 15) return 'd15';
  if (daysLeft <= 30) return 'd30';
  return null;
}

export interface ExpirySummary {
  buckets: ExpiryBucket[];
  /** Valor en riesgo de lo vencido + lo que vence en 30 días. */
  atRiskCents: Cents;
  expiredCount: number;
  soonCount: number;
}

/** Resumen de vencimientos a 30 días (para la pantalla y el Resumen del Almacén). */
export function expirySummary(products: Product[], movements: StockMovement[], today: string): ExpirySummary {
  const lots = expiringLots(products, movements, today, 30);
  const buckets: ExpiryBucket[] = EXPIRY_BUCKETS.map((b) => ({ id: b.id, label: b.label, lots: [], units: 0, valueCents: 0, noCost: 0 }));
  for (const l of lots) {
    const id = bucketOf(l.daysLeft);
    const b = buckets.find((x) => x.id === id);
    if (!b) continue;
    b.lots.push(l);
    b.units = round3(b.units + l.remainingQty);
    if (l.valueCents == null) b.noCost++;
    else b.valueCents += l.valueCents;
  }
  const expired = buckets[0].lots.length;
  return { buckets, atRiskCents: buckets.reduce((s, b) => s + b.valueCents, 0), expiredCount: expired, soonCount: lots.length - expired };
}

/** Lo que se manda a `registerWaste` al «retirar vencido» un lote. */
export function retireExpiredInput(lot: ExpiringLot, user: string): { productId: string; quantity: number; reason: 'vencido'; note: string; user: string } {
  return { productId: lot.productId, quantity: lot.remainingQty, reason: 'vencido', note: `Retirado: venció el ${lot.expiresOn}${lot.document ? ` (${lot.document})` : ''}`, user };
}

export function daysLeftLabel(daysLeft: number): string {
  if (daysLeft < -1) return `venció hace ${-daysLeft} días`;
  if (daysLeft === -1) return 'venció ayer';
  if (daysLeft === 0) return 'vence hoy';
  if (daysLeft === 1) return 'vence mañana';
  return `vence en ${daysLeft} días`;
}
