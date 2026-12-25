import { productLabel } from './productProfile';
import { formatPEN } from './money';
import type { Cents, Product } from './types';

/**
 * Precio programado (bloque 72): un precio nuevo que rige desde una fecha (día de Lima, como el resto de la app).
 * Ese día, al abrir la app, se aplica solo y queda en el historial de precios. Antes se puede cancelar.
 */
export type ScheduledPriceStatus = 'pendiente' | 'aplicado' | 'cancelado' | 'omitido';

export interface ScheduledPrice {
  id: string;
  productId: string;
  priceCents: Cents;
  startsOn: string; // AAAA-MM-DD
  createdAt: string;
  user: string;
  status: ScheduledPriceStatus;
  previousPriceCents?: Cents;
  doneAt?: string;
  doneBy?: string;
  reason?: string; // por qué se omitió
}

export const MIN_PRICE_CENTS = 10;
export const MAX_SCHEDULE_DAYS = 366;

const DAY = 86_400_000;
const validDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** El escalón por mayor que dejaría de ser menor que el precio nuevo, si hay. */
export function wholesaleConflict(p: Product, newPriceCents: Cents): string | null {
  const tier = p.wholesale?.find((t) => t.priceCents >= newPriceCents);
  return tier ? `Su precio por mayor desde ${tier.minQty} (${formatPEN(tier.priceCents)}) dejaría de ser menor: cámbialo primero` : null;
}

export function scheduledPriceProblem(
  input: { productId: string; priceCents: number; startsOn: string },
  products: Product[],
  today: string,
  existing: ScheduledPrice[],
): string | null {
  const p = products.find((x) => x.id === input.productId);
  if (!p) return 'Producto no encontrado';
  if (!Number.isInteger(input.priceCents) || input.priceCents < MIN_PRICE_CENTS) return `El precio debe ser de al menos ${formatPEN(MIN_PRICE_CENTS)}`;
  if (!validDay(input.startsOn)) return 'Elige la fecha desde la que rige';
  if (input.startsOn <= today) return 'Elige una fecha desde mañana: para hoy cambia el precio directamente';
  if (daysBetween(today, input.startsOn) > MAX_SCHEDULE_DAYS) return 'Como máximo un año adelante';
  if (input.priceCents === p.priceCents) return 'Es el mismo precio de ahora';
  const w = wholesaleConflict(p, input.priceCents);
  if (w) return w;
  if (existing.some((s) => s.productId === p.id && s.status === 'pendiente')) return `Ya hay un precio programado para ${productLabel(p)}: cancélalo primero`;
  return null;
}

/** Los pendientes que ya rigen hoy, del más antiguo al más nuevo. */
export function duePrices(list: ScheduledPrice[], today: string): ScheduledPrice[] {
  return list
    .filter((s) => s.status === 'pendiente' && s.startsOn <= today)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.createdAt.localeCompare(b.createdAt));
}

export function scheduledPriceText(name: string, fromCents: Cents, toCents: Cents, startsOn: string): string {
  return `${name}: ${formatPEN(fromCents)} → ${formatPEN(toCents)} desde el ${startsOn}`;
}
