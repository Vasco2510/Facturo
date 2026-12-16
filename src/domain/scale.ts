import { gs1CheckDigit } from './barcode';

/**
 * Códigos de balanza (EAN-13 que empiezan con 2): prefijo de 2 dígitos + código del producto (PLU)
 * + valor embebido (peso o precio) + dígito verificador. El formato depende de la balanza: es configurable.
 */
export interface ScaleConfig {
  enabled: boolean;
  prefixes: string[]; // p. ej. ["21","22"]; el 20 queda libre porque lo usan los códigos internos de ejemplo
  pluDigits: number; // 4 a 6
  mode: 'weight' | 'price'; // el valor embebido es peso en gramos o precio en céntimos
}

export const DEFAULT_SCALE: ScaleConfig = { enabled: false, prefixes: ['21', '22', '23', '24', '25', '26', '27', '28', '29'], pluDigits: 5, mode: 'weight' };

export function normalizeScale(raw: unknown): ScaleConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const prefixes = Array.isArray(r.prefixes) ? r.prefixes.filter((p): p is string => typeof p === 'string' && /^2\d$/.test(p)) : DEFAULT_SCALE.prefixes;
  const pluDigits = typeof r.pluDigits === 'number' && r.pluDigits >= 4 && r.pluDigits <= 6 ? r.pluDigits : DEFAULT_SCALE.pluDigits;
  return { enabled: r.enabled === true, prefixes: prefixes.length ? prefixes : DEFAULT_SCALE.prefixes, pluDigits, mode: r.mode === 'price' ? 'price' : 'weight' };
}

/** "21-23, 26" → ["21","22","23","26"]. Devuelve null si hay algo que no es un prefijo 20–29. */
export function parsePrefixList(text: string): string[] | null {
  const out = new Set<string>();
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const m = /^(2\d)(?:-(2\d))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    if (b < a) return null;
    for (let n = a; n <= b; n++) out.add(String(n));
  }
  return out.size ? [...out] : null;
}

export function formatPrefixList(prefixes: string[]): string {
  return prefixes.join(', ');
}

export type ScaleRead = { plu: string; kind: 'weight'; grams: number } | { plu: string; kind: 'price'; cents: number };

/** Lee un código de balanza. Devuelve null si no corresponde al formato configurado o el verificador falla. */
export function parseScaleBarcode(code: string, cfg: ScaleConfig): ScaleRead | null {
  if (!cfg.enabled || !/^\d{13}$/.test(code)) return null;
  if (!cfg.prefixes.includes(code.slice(0, 2))) return null;
  if (gs1CheckDigit(code.slice(0, 12)) !== Number(code[12])) return null;
  const plu = code.slice(2, 2 + cfg.pluDigits);
  const value = Number(code.slice(2 + cfg.pluDigits, 12));
  if (!(value > 0)) return null;
  return cfg.mode === 'weight' ? { plu, kind: 'weight', grams: value } : { plu, kind: 'price', cents: value };
}

/** Redondea cantidades a 3 decimales (gramos) para que el stock no acumule errores de coma flotante. */
export function roundQty(q: number): number {
  return Math.round(q * 1000) / 1000;
}

/** Cantidad en kg a partir de lo que trae la etiqueta. Con precio embebido, el peso se deduce del precio por kg. */
export function scaleQuantity(read: ScaleRead, pricePerKgCents: number): number {
  if (read.kind === 'weight') return roundQty(read.grams / 1000);
  return pricePerKgCents > 0 ? roundQty(read.cents / pricePerKgCents) : 0;
}

/** Cantidad válida para la unidad: enteros en "und"; en "kg" hasta 3 decimales (gramos). */
export function isValidQty(q: number, unit: 'und' | 'kg' = 'und'): boolean {
  if (!Number.isFinite(q) || q <= 0) return false;
  return unit === 'kg' ? roundQty(q) === q : Number.isInteger(q);
}

/** Lee una cantidad escrita a mano, aceptando coma decimal ("1,250"). */
export function parseQty(text: string): number {
  const t = text.trim().replace(',', '.');
  return t === '' ? NaN : Number(t);
}
