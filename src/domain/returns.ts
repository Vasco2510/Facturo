import { allocate } from './discount';
import { roundQty } from './scale';
import type { Cents, Sale, SaleReturnLine } from './types';

/** Unidades que aún se pueden devolver de cada producto de la venta. */
export function returnableQty(sale: Sale): Map<string, number> {
  const left = new Map<string, number>();
  for (const l of sale.lines) left.set(l.productId, (left.get(l.productId) ?? 0) + l.quantity);
  for (const r of sale.returns ?? []) for (const l of r.lines) left.set(l.productId, roundQty((left.get(l.productId) ?? 0) - l.quantity));
  return left;
}

export function refundedCents(sale: Sale): Cents {
  return (sale.returns ?? []).reduce((a, r) => a + r.refundCents, 0);
}

/**
 * Lo que de verdad se cobró por cada línea: importe bruto menos su descuento
 * y menos su parte del descuento de la venta (repartido por importe).
 */
export function linePaidCents(sale: Sale): Cents[] {
  const afterLine = sale.lines.map((l) => l.lineTotalCents - (l.discount?.cents ?? 0));
  const share = allocate(sale.discount?.cents ?? 0, afterLine);
  return afterLine.map((a, i) => a - share[i]);
}

/** Total descontado en la venta (líneas + venta). */
export function saleDiscountCents(sale: Sale): Cents {
  return sale.lines.reduce((a, l) => a + (l.discount?.cents ?? 0), 0) + (sale.discount?.cents ?? 0);
}

/**
 * Valida lo que se quiere devolver y calcula el reembolso al precio cobrado en la venta.
 * Devuelve las líneas listas para guardar o un mensaje de error para la caja.
 */
export function planReturn(sale: Sale, wanted: { productId: string; quantity: number }[]): { lines: SaleReturnLine[]; refundCents: Cents } | { error: string } {
  if (sale.status !== 'completed') return { error: 'Solo se puede devolver de una venta vigente' };
  const left = returnableQty(sale);
  const paid = linePaidCents(sale);
  const lines: SaleReturnLine[] = [];
  for (const w of wanted) {
    if (w.quantity === 0) continue;
    const idx = sale.lines.findIndex((l) => l.productId === w.productId);
    const sold = sale.lines[idx];
    if (!sold) return { error: 'Ese producto no está en la venta' };
    if (!(w.quantity > 0) || !Number.isFinite(w.quantity)) return { error: `Cantidad inválida para ${sold.name}` };
    const max = left.get(w.productId) ?? 0;
    if (w.quantity > max) return { error: `De ${sold.name} solo se pueden devolver ${max}` };
    // Reembolso proporcional a lo pagado; acumulado para que la suma de devoluciones parciales cuadre al céntimo.
    const before = roundQty(sold.quantity - max);
    const upTo = (q: number) => Math.round((paid[idx] * q) / sold.quantity);
    lines.push({ productId: w.productId, name: sold.name, quantity: w.quantity, amountCents: upTo(roundQty(before + w.quantity)) - upTo(before) });
  }
  if (!lines.length) return { error: 'Indica qué unidades se devuelven' };
  return { lines, refundCents: lines.reduce((a, l) => a + l.amountCents, 0) };
}
