import type { Cents } from './types';

export const IGV_RATE = 0.18;

const fmt = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });

export function formatPEN(cents: Cents): string {
  return fmt.format(cents / 100);
}

/** "12.50" o "12,50" -> 1250. Devuelve null si no es un monto válido. */
export function parsePEN(input: string): Cents | null {
  const clean = input.trim().replace(/^S\/\s*/i, '').replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  return Math.round(parseFloat(clean) * 100);
}

/** Desglose de un total con IGV incluido (precios de góndola en Perú incluyen IGV). */
export function splitIGV(totalCents: Cents): { subtotalCents: Cents; taxCents: Cents } {
  const subtotalCents = Math.round(totalCents / (1 + IGV_RATE));
  return { subtotalCents, taxCents: totalCents - subtotalCents };
}
