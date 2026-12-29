/**
 * Ventas en espera (bloque 45): como en un supermercado, se deja la venta actual aparte (el cliente fue
 * por otro producto), se atiende a otro y después se retoma. Se guardan en el navegador para que
 * sobrevivan a una recarga. Lógica pura; la pantalla está en CheckoutView.
 */
import { lineTotal } from './cart';
import { parseCart, serializeCart, type KeyValueStore } from './cartStorage';
import type { DiscountInput } from './discount';
import type { CartLine } from './types';

export const HELD_KEY = 'pos-app/held-sales';
export const MAX_HELD = 10;
export const NOTE_MAX = 60;

export interface HeldSale {
  id: string;
  at: string; // ISO
  cashier: string;
  note: string;
  lines: CartLine[];
  saleDiscount?: DiscountInput;
  /** Bloque 259: cuándo empezó la venta (ISO), para el orden fijo de la barrita de clientes. Sin él, vale `at`. */
  openedAt?: string;
}

function isDiscount(x: unknown): x is DiscountInput {
  if (!x || typeof x !== 'object') return false;
  const d = x as Record<string, unknown>;
  return (d.kind === 'amount' || d.kind === 'percent') && typeof d.value === 'number' && typeof d.reason === 'string';
}

/** Lee la lista; descarta lo dañado sin romper la caja. */
export function parseHeld(raw: string | null): HeldSale[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as { v?: unknown; held?: unknown };
    if (data?.v !== 1 || !Array.isArray(data.held)) return [];
    const out: HeldSale[] = [];
    for (const h of data.held as Record<string, unknown>[]) {
      if (!h || typeof h.id !== 'string' || typeof h.at !== 'string' || !Number.isFinite(Date.parse(h.at))) continue;
      const lines = parseCart(JSON.stringify({ v: 1, lines: h.lines }));
      if (!lines.length) continue;
      out.push({
        id: h.id,
        at: h.at,
        cashier: typeof h.cashier === 'string' ? h.cashier : '',
        note: typeof h.note === 'string' ? h.note.slice(0, NOTE_MAX) : '',
        lines,
        ...(isDiscount(h.saleDiscount) ? { saleDiscount: h.saleDiscount } : {}),
        ...(typeof h.openedAt === 'string' && Number.isFinite(Date.parse(h.openedAt)) ? { openedAt: h.openedAt } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function loadHeld(store: KeyValueStore): HeldSale[] {
  return parseHeld(store.getItem(HELD_KEY));
}

export function saveHeld(store: KeyValueStore, held: HeldSale[]): void {
  if (held.length) store.setItem(HELD_KEY, JSON.stringify({ v: 1, held }));
  else store.removeItem(HELD_KEY);
}

export type HoldResult = { held: HeldSale[]; item: HeldSale } | { error: string };

/** Pone en espera un carrito. La más nueva va primero. */
export function holdSale(
  held: HeldSale[],
  lines: CartLine[],
  opts: { note?: string; cashier: string; saleDiscount?: DiscountInput | null; now?: Date; id?: string; openedAt?: string },
): HoldResult {
  if (!lines.length) return { error: 'No hay nada que poner en espera.' };
  if (held.length >= MAX_HELD) return { error: `Ya hay ${MAX_HELD} ventas en espera. Cobra o descarta alguna primero.` };
  // Se copia lo que se guardaría en el carrito (sin referencias compartidas).
  const copy = parseCart(serializeCart(lines));
  const item: HeldSale = {
    id: opts.id ?? crypto.randomUUID(),
    at: (opts.now ?? new Date()).toISOString(),
    cashier: opts.cashier,
    note: (opts.note ?? '').trim().slice(0, NOTE_MAX),
    lines: copy,
    ...(opts.saleDiscount ? { saleDiscount: opts.saleDiscount } : {}),
    ...(opts.openedAt ? { openedAt: opts.openedAt } : {}),
  };
  return { held: [item, ...held], item };
}

/** Saca una venta de la espera para retomarla. */
export function takeHeld(held: HeldSale[], id: string): { held: HeldSale[]; item: HeldSale | null } {
  const item = held.find((h) => h.id === id) ?? null;
  return { held: held.filter((h) => h.id !== id), item };
}

/** Importe aproximado para mostrar en la lista (sin promociones ni descuento a la venta). */
export function heldSubtotal(h: HeldSale): number {
  return h.lines.reduce((a, l) => a + lineTotal(l), 0);
}

export function heldItems(h: Pick<HeldSale, 'lines'>): number {
  return h.lines.reduce((a, l) => a + (l.unit === 'kg' ? 1 : l.quantity), 0);
}

/** Bloque 259: cambia el nombre o nota de una venta en espera (vacío = se nombra por su producto más raro). */
export function renameHeld(held: HeldSale[], id: string, note: string): HeldSale[] {
  return held.map((h) => (h.id === id ? { ...h, note: note.trim().slice(0, NOTE_MAX) } : h));
}
