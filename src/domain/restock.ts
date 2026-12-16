import { roundQty } from './scale';
import type { Product } from './types';

/** El producto llegó a su stock mínimo (o menos). Un mínimo de 0 no avisa. */
export function needsRestock(p: Product): boolean {
  return p.active && !p.combo?.length && p.minStock > 0 && p.stock <= p.minStock;
}

/** Lista "Por reponer": lo más urgente primero (más lejos del mínimo). Sugiere llegar al doble del mínimo. */
export function restockList(products: Product[]): { product: Product; missing: number; suggested: number }[] {
  return products
    .filter(needsRestock)
    .map((product) => ({ product, missing: product.minStock - product.stock, suggested: product.minStock * 2 - product.stock }))
    .sort((a, b) => b.missing - a.missing || a.product.name.localeCompare(b.product.name, 'es'));
}

/** Un producto que quedará en su mínimo o debajo si se cobra el carrito (bloque 88). */
export interface LowAfterSale {
  productId: string; // el producto que baja (la parte, si la línea es un combo)
  name: string;
  remaining: number; // stock que quedará
  minStock: number;
}

/**
 * Avisos de stock bajo para el carrito: por cada línea, los productos que quedarán en el mínimo o debajo tras la venta.
 * Suma lo que piden todas las líneas (un combo pide sus partes), así dos líneas que comparten un producto avisan juntas.
 * Mínimo 0, inactivos y productos que no están en el catálogo no avisan. Las cantidades por kg se redondean a 3 decimales.
 */
export function lowStockAfterSale(lines: { productId: string; quantity: number }[], products: Product[]): Map<string, LowAfterSale[]> {
  const byId = new Map(products.map((p) => [p.id, p]));
  const demand = new Map<string, number>();
  const from = new Map<string, string[]>();
  const add = (partId: string, qty: number, lineId: string) => {
    demand.set(partId, roundQty((demand.get(partId) ?? 0) + qty));
    const list = from.get(partId) ?? [];
    if (!list.includes(lineId)) list.push(lineId);
    from.set(partId, list);
  };
  for (const l of lines) {
    const p = byId.get(l.productId);
    if (!p) continue;
    if (p.combo?.length) for (const c of p.combo) add(c.productId, c.quantity * l.quantity, l.productId);
    else add(p.id, l.quantity, l.productId);
  }
  const out = new Map<string, LowAfterSale[]>();
  for (const [partId, qty] of demand) {
    const part = byId.get(partId);
    if (!part || !part.active || part.combo?.length || part.minStock <= 0) continue;
    const remaining = roundQty(part.stock - qty);
    if (remaining > part.minStock) continue;
    for (const lineId of from.get(partId)!) {
      const list = out.get(lineId) ?? [];
      list.push({ productId: partId, name: part.name, remaining, minStock: part.minStock });
      out.set(lineId, list);
    }
  }
  return out;
}
