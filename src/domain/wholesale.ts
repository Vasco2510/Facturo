import { formatPEN, parsePEN } from './money';
import type { Cents, Unit } from './types';

/** Precio por mayor (bloque 52): desde cierta cantidad, cada unidad (o kg) cuesta menos. */
export interface WholesaleTier {
  minQty: number; // desde esta cantidad (inclusive)
  priceCents: Cents; // precio por unidad o kg, IGV incluido
}

export const MAX_TIERS = 3;

/** Valida y ordena los escalones contra el precio normal. */
export function cleanTiers(tiers: WholesaleTier[], priceCents: Cents, unit: Unit): { error: string } | { tiers: WholesaleTier[] } {
  if (tiers.length > MAX_TIERS) return { error: `Como máximo ${MAX_TIERS} precios por mayor` };
  const sorted = [...tiers].sort((a, b) => a.minQty - b.minQty);
  for (const [i, t] of sorted.entries()) {
    const okQty = unit === 'und' ? Number.isInteger(t.minQty) && t.minQty >= 2 : t.minQty > 0 && Math.round(t.minQty * 1000) === t.minQty * 1000;
    if (!okQty) return { error: unit === 'und' ? 'La cantidad del precio por mayor debe ser un entero desde 2' : 'Cantidad en kg inválida para el precio por mayor' };
    if (!Number.isInteger(t.priceCents) || t.priceCents <= 0) return { error: 'Precio por mayor inválido' };
    if (t.priceCents >= priceCents) return { error: `El precio por mayor desde ${t.minQty} debe ser menor que el precio normal` };
    const prev = sorted[i - 1];
    if (prev && prev.minQty === t.minQty) return { error: `Hay dos precios por mayor desde ${t.minQty}` };
    if (prev && t.priceCents >= prev.priceCents) return { error: 'Cada precio por mayor debe ser menor que el anterior' };
  }
  return { tiers: sorted };
}

/**
 * Lee lo que se escribe en el formulario: "12 a 4.20; 24 a 4.00" (también acepta "12=4.20" y coma decimal).
 * Vacío = sin precios por mayor.
 */
export function parseTiers(text: string): { error: string } | { tiers: WholesaleTier[] } {
  const parts = text.split(/[;\n]/).map((x) => x.trim()).filter(Boolean);
  const tiers: WholesaleTier[] = [];
  for (const part of parts) {
    const m = /^(\d+(?:[.,]\d{1,3})?)\s*(?:kg|und|u)?\s*(?:a|=|:|→|por)\s*(?:S\/\s*)?(\d+(?:[.,]\d{1,2})?)$/i.exec(part);
    if (!m) return { error: `No entiendo "${part}". Escribe por ejemplo: 12 a 4.20; 24 a 4.00` };
    const priceCents = parsePEN(m[2].replace(',', '.'));
    if (priceCents == null) return { error: `Precio inválido en "${part}"` };
    tiers.push({ minQty: Number(m[1].replace(',', '.')), priceCents });
  }
  return { tiers };
}

export function tiersText(tiers: WholesaleTier[] | undefined): string {
  return (tiers ?? []).map((t) => `${t.minQty} a ${(t.priceCents / 100).toFixed(2)}`).join('; ');
}

/** El escalón que corresponde a esa cantidad (el de mayor cantidad alcanzada), si hay. */
export function tierFor(tiers: WholesaleTier[] | undefined, quantity: number): WholesaleTier | null {
  let best: WholesaleTier | null = null;
  for (const t of tiers ?? []) if (quantity >= t.minQty && (!best || t.minQty > best.minQty)) best = t;
  return best;
}

/** Céntimos que ahorra el precio por mayor en esa línea (0 si no llega). */
export function wholesaleCents(tiers: WholesaleTier[] | undefined, quantity: number, unitPriceCents: Cents): Cents {
  const t = tierFor(tiers, quantity);
  if (!t || t.priceCents >= unitPriceCents) return 0;
  return Math.round((unitPriceCents - t.priceCents) * quantity);
}

export function tierLabel(t: WholesaleTier, unit: Unit | undefined): string {
  return unit === 'kg' ? `desde ${t.minQty} kg a ${formatPEN(t.priceCents)} el kg` : `desde ${t.minQty} a ${formatPEN(t.priceCents)} c/u`;
}

/** Texto corto para la lista de productos y la etiqueta: "x12: S/ 4.20 · x24: S/ 4.00". */
export function tiersSummary(tiers: WholesaleTier[] | undefined, unit: Unit | undefined): string {
  return (tiers ?? []).map((t) => `${unit === 'kg' ? `${t.minQty} kg+` : `x${t.minQty}`}: ${formatPEN(t.priceCents)}`).join(' · ');
}
