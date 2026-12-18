/**
 * Formulario de las formas de venta a granel de un producto (bloque 151): el estado vive como texto (lo que se teclea)
 * y `buildBulk` lo convierte a `BulkSelling` validado con `cleanBulk` (la misma regla que usan los repositorios).
 */
import { MAX_PORTIONS, bulkOf, cleanBulk, type BulkSelling, type StockControl } from './bulk';
import { parsePEN } from './money';
import type { Product } from './types';

export interface PortionDraft {
  id: string;
  name: string;
  price: string; // S/ por porción
  grams: string;
  pieces: string; // opcional
}

export interface BulkDraft {
  byWeight: boolean;
  byAmount: boolean;
  minAmount: string; // S/ opcional
  stockControl: StockControl;
  portions: PortionDraft[];
}

export const EMPTY_BULK_DRAFT: BulkDraft = { byWeight: true, byAmount: false, minAmount: '', stockControl: 'exact', portions: [] };

/** Del producto guardado al formulario (un kg sin dato queda «por peso, stock exacto»). */
export function bulkDraftFrom(p?: Pick<Product, 'unit' | 'bulk'>): BulkDraft {
  const b = p ? bulkOf(p) : null;
  if (!b) return { ...EMPTY_BULK_DRAFT, portions: [] };
  return {
    byWeight: b.byWeight,
    byAmount: b.byAmount,
    minAmount: b.minAmountCents ? (b.minAmountCents / 100).toFixed(2) : '',
    stockControl: b.stockControl,
    portions: b.portions.map((x) => ({ id: x.id, name: x.name, price: (x.priceCents / 100).toFixed(2), grams: String(x.grams), pieces: x.pieces ? String(x.pieces) : '' })),
  };
}

/** Agrega una porción vacía con un identificador libre (hasta el máximo permitido). */
export function addPortionDraft(d: BulkDraft): BulkDraft {
  if (d.portions.length >= MAX_PORTIONS) return d;
  const used = new Set(d.portions.map((x) => x.id));
  let n = d.portions.length + 1;
  while (used.has(`p${n}`)) n++;
  return { ...d, portions: [...d.portions, { id: `p${n}`, name: '', price: '', grams: '', pieces: '' }] };
}

/** Del formulario a las formas de venta, o el primer problema en palabras del usuario. */
export function buildBulk(d: BulkDraft): { error: string } | { bulk: BulkSelling } {
  const portions = [];
  for (const x of d.portions) {
    const name = x.name.trim();
    const priceCents = parsePEN(x.price);
    const grams = Number(x.grams.trim().replace(',', '.'));
    const pieces = x.pieces.trim() ? Number(x.pieces.trim()) : undefined;
    if (!name) return { error: 'Cada porción necesita un nombre' };
    if (priceCents == null) return { error: `El precio de "${name}" no es válido` };
    if (!Number.isFinite(grams)) return { error: `Escribe el peso aproximado de "${name}" en gramos` };
    portions.push({ id: x.id, name, priceCents, grams, ...(pieces !== undefined ? { pieces } : {}) });
  }
  let minAmountCents: number | undefined;
  if (d.minAmount.trim()) {
    const m = parsePEN(d.minAmount);
    if (m == null) return { error: 'El monto mínimo no es válido' };
    minAmountCents = m;
  }
  return cleanBulk({ byWeight: d.byWeight, byAmount: d.byAmount, portions, stockControl: d.stockControl, ...(minAmountCents ? { minAmountCents } : {}) }, 'kg');
}
