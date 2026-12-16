import { lineTotal } from './cart';
import { splitIGV } from './money';
import type { Cents } from './types';

/** Un descuento pedido: monto fijo en céntimos o porcentaje (0–100, hasta 2 decimales). Siempre con motivo. */
export interface DiscountInput {
  kind: 'amount' | 'percent';
  value: number;
  reason: string;
  approvedBy?: string; // quién autorizó (p. ej. "Admin" tras el PIN)
  promotionId?: string; // si lo puso una promoción (Admin › Promociones), no una persona
  wholesale?: boolean; // si es el precio por mayor del producto (bloque 52), no una persona
}

/** Lo pone la caja sola (promoción o precio por mayor): no pide PIN ni cuenta como descuento manual. */
export function isAutoDiscount(d: DiscountInput | undefined): boolean {
  return !!d && (!!d.promotionId || !!d.wholesale);
}

/** Lo que queda guardado en la venta para auditoría. */
export interface AppliedDiscount extends DiscountInput {
  cents: Cents;
  user: string;
}

export function discountProblem(d: DiscountInput, baseCents: Cents): string | null {
  if (d.reason.trim().length < 3) return 'Escribe el motivo del descuento';
  if (d.reason.trim().length > 120) return 'El motivo es muy largo (máx. 120)';
  if (d.kind === 'percent') {
    if (!(d.value > 0 && d.value <= 100) || Math.round(d.value * 100) !== d.value * 100) return 'El porcentaje debe estar entre 0 y 100';
  } else {
    if (!Number.isInteger(d.value) || d.value <= 0) return 'Monto de descuento inválido';
    if (d.value > baseCents) return 'El descuento no puede ser mayor que el importe';
  }
  return null;
}

/** Céntimos que descuenta sobre una base. El porcentaje se redondea al céntimo. */
export function discountCents(d: DiscountInput, baseCents: Cents): Cents {
  if (d.kind === 'percent') return Math.min(baseCents, Math.round((baseCents * d.value) / 100));
  return Math.min(baseCents, d.value);
}

export interface PricedLine {
  unitPriceCents: Cents;
  quantity: number;
  discount?: DiscountInput;
}

export interface CheckoutTotals {
  items: number;
  grossCents: Cents; // antes de descuentos
  lineDiscounts: Cents[]; // por línea, en el mismo orden
  lineDiscountCents: Cents;
  saleDiscountCents: Cents;
  discountCents: Cents; // total descontado
  totalCents: Cents; // a pagar
  subtotalCents: Cents; // op. gravada sobre el total final
  taxCents: Cents; // IGV sobre el total final
}

/**
 * Totales con descuentos: primero los de cada línea, luego el de la venta sobre lo que queda.
 * El IGV se calcula sobre el total final (los precios ya lo incluyen).
 */
export function checkoutTotals(lines: PricedLine[], saleDiscount?: DiscountInput | null): CheckoutTotals {
  const gross = lines.map((l) => lineTotal(l));
  const lineDiscounts = lines.map((l, i) => (l.discount ? discountCents(l.discount, gross[i]) : 0));
  const grossCents = gross.reduce((a, b) => a + b, 0);
  const lineDiscountCents = lineDiscounts.reduce((a, b) => a + b, 0);
  const afterLines = grossCents - lineDiscountCents;
  const saleDiscountCents = saleDiscount ? discountCents(saleDiscount, afterLines) : 0;
  const totalCents = afterLines - saleDiscountCents;
  const items = lines.reduce((a, l) => a + l.quantity, 0);
  return { items, grossCents, lineDiscounts, lineDiscountCents, saleDiscountCents, discountCents: lineDiscountCents + saleDiscountCents, totalCents, ...splitIGV(totalCents) };
}

/**
 * Reparte el descuento de la venta entre las líneas, proporcional a su importe (resto mayor),
 * para saber cuánto se pagó de verdad por cada línea (devoluciones, reportes).
 */
export function allocate(totalCents: Cents, weights: Cents[]): Cents[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (totalCents <= 0 || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (totalCents * w) / sum);
  const out = raw.map(Math.floor);
  let left = totalCents - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return out;
}

/** Texto corto para mostrar: "10%" o "S/ 3.00". */
export function discountLabel(d: DiscountInput): string {
  return d.kind === 'percent' ? `${d.value}%` : `S/ ${(d.value / 100).toFixed(2)}`;
}
