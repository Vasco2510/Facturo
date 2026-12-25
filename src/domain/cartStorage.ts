import { productLabel } from './productProfile';
import { sellFromRef } from './bulk';
import type { CartLine, Product } from './types';

/** Guarda el carrito en curso para que sobreviva a una recarga o a cerrar la pestaña. */
export const CART_KEY = 'pos-app/cart';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function serializeCart(lines: CartLine[]): string {
  return JSON.stringify({ v: 1, lines });
}

function isLine(x: unknown): x is CartLine {
  if (!x || typeof x !== 'object') return false;
  const l = x as Record<string, unknown>;
  return (
    typeof l.productId === 'string' &&
    typeof l.barcode === 'string' &&
    typeof l.name === 'string' &&
    Number.isInteger(l.unitPriceCents) &&
    typeof l.quantity === 'number' && Number.isFinite(l.quantity) && l.quantity > 0 &&
    typeof l.stock === 'number'
  );
}

function isDiscount(x: unknown): boolean {
  if (!x || typeof x !== 'object') return false;
  const d = x as Record<string, unknown>;
  return (d.kind === 'amount' || d.kind === 'percent') && typeof d.value === 'number' && typeof d.reason === 'string';
}

function isBulk(x: unknown): boolean {
  if (!x || typeof x !== 'object') return false;
  const b = x as Record<string, unknown>;
  return (b.form === 'weight' || b.form === 'amount' || b.form === 'portion') && Number.isInteger(b.amountCents) && typeof b.text === 'string';
}

/** Lee lo guardado; ante cualquier dato dañado devuelve un carrito vacío en vez de romper la caja. */
export function parseCart(raw: string | null): CartLine[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as { v?: unknown; lines?: unknown };
    if (data?.v !== 1 || !Array.isArray(data.lines)) return [];
    // Un descuento dañado se descarta (la línea se conserva sin él).
    return data.lines
      .filter(isLine)
      .map((l) => (l.discount === undefined || isDiscount(l.discount) ? l : { ...l, discount: undefined }))
      // Un dato de granel dañado se descarta: la línea queda como venta por peso.
      .map((l) => (l.bulk === undefined || isBulk(l.bulk) ? l : { ...l, bulk: undefined }));
  } catch {
    return [];
  }
}

export function loadCart(store: KeyValueStore): CartLine[] {
  return parseCart(store.getItem(CART_KEY));
}

export function saveCart(store: KeyValueStore, lines: CartLine[]): void {
  if (lines.length) store.setItem(CART_KEY, serializeCart(lines));
  else store.removeItem(CART_KEY);
}

/**
 * Pone al día un carrito restaurado con el catálogo actual: precio, nombre y stock vigentes.
 * Quita los productos que ya no existen o fueron desactivados. Devuelve avisos para el cajero.
 */
export function refreshCart(lines: CartLine[], products: Product[]): { lines: CartLine[]; notes: string[] } {
  const byId = new Map(products.map((p) => [p.id, p]));
  const notes: string[] = [];
  const out: CartLine[] = [];
  for (const l of lines) {
    const p = byId.get(l.productId);
    if (!p || !p.active) {
      notes.push(`${l.name} se quitó (ya no está a la venta)`);
      continue;
    }
    if (p.priceCents !== l.unitPriceCents) notes.push(`${productLabel(p)} cambió de precio`);
    const { wholesale: _old, ...rest } = l;
    if (l.bulk) {
      // A granel (bloque 151): se vuelve a calcular con el producto de hoy; si ya no se puede vender así, se quita.
      const again = sellFromRef(p, { form: l.bulk.form, quantity: l.quantity, amountCents: l.bulk.amountCents, portionId: l.bulk.portionId, count: l.bulk.count });
      if ('error' in again) {
        notes.push(`${l.name} se quitó: ${again.error}`);
        continue;
      }
      out.push({ ...rest, barcode: p.barcode, name: productLabel(p), unitPriceCents: p.priceCents, stock: p.stock, quantity: again.quantity, bulk: { ...l.bulk, amountCents: again.totalCents, text: again.text } });
      continue;
    }
    out.push({ ...rest, barcode: p.barcode, name: productLabel(p), unitPriceCents: p.priceCents, stock: p.stock, ...(p.wholesale?.length ? { wholesale: p.wholesale } : {}) });
  }
  return { lines: out, notes };
}
