import { productLabel } from './productProfile';
import type { Cents, Product } from './types';

/**
 * Teclas rápidas (bloque 75): botones de la caja para productos sin código (pan, bolsas) o los más vendidos.
 * Se guardan en la configuración, en el orden en que se muestran.
 */
export interface QuickKey {
  productId: string;
  label?: string; // texto corto del botón; si falta, el nombre del producto
}

export const MAX_QUICK_KEYS = 24;
export const MAX_QUICK_LABEL = 14;

export function normalizeQuickKeys(raw: unknown): QuickKey[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: QuickKey[] = [];
  for (const k of raw) {
    if (!k || typeof k !== 'object') continue;
    const { productId, label } = k as Record<string, unknown>;
    if (typeof productId !== 'string' || !productId || seen.has(productId)) continue;
    seen.add(productId);
    const l = typeof label === 'string' ? label.trim().slice(0, MAX_QUICK_LABEL) : '';
    out.push(l ? { productId, label: l } : { productId });
    if (out.length === MAX_QUICK_KEYS) break;
  }
  return out;
}

export function quickKeysProblem(keys: QuickKey[]): string | null {
  if (keys.length > MAX_QUICK_KEYS) return `Como máximo ${MAX_QUICK_KEYS} teclas rápidas`;
  const ids = new Set<string>();
  for (const k of keys) {
    if (!k.productId) return 'Elige el producto de cada tecla rápida';
    if (ids.has(k.productId)) return 'Un producto está dos veces en las teclas rápidas';
    ids.add(k.productId);
    if ((k.label?.trim().length ?? 0) > MAX_QUICK_LABEL) return `El texto de una tecla rápida puede tener hasta ${MAX_QUICK_LABEL} caracteres`;
  }
  return null;
}

export interface QuickButton {
  productId: string;
  barcode: string;
  text: string;
  priceCents: Cents;
  unit: Product['unit'];
}

/** Los botones a mostrar: solo productos que existen y están activos, en el orden guardado. */
export function quickButtons(keys: QuickKey[], products: Product[]): QuickButton[] {
  const out: QuickButton[] = [];
  for (const k of keys) {
    const p = products.find((x) => x.id === k.productId);
    if (!p || !p.active) continue;
    out.push({ productId: p.id, barcode: p.barcode, text: k.label?.trim() || productLabel(p), priceCents: p.priceCents, unit: p.unit });
  }
  return out;
}

/** Mueve una tecla a la izquierda (-1) o a la derecha (+1). */
export function moveQuickKey(keys: QuickKey[], index: number, dir: -1 | 1): QuickKey[] {
  const j = index + dir;
  if (index < 0 || index >= keys.length || j < 0 || j >= keys.length) return keys;
  const next = [...keys];
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}
