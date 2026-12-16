import { findByCode } from './productCodes';
import type { Cents, Product } from './types';

/** Combos (bloque 68): un producto que, al venderse, descuenta el stock de sus partes y no el suyo. */
export interface ComboItem {
  productId: string;
  quantity: number; // por cada combo
}

export const MAX_COMBO_ITEMS = 6;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Valida y junta las partes. Lista vacía = no es combo. */
export function cleanCombo(items: ComboItem[], self: { id?: string; unit: Product['unit'] }, products: Product[]): { combo: ComboItem[] } | { error: string } {
  if (!items.length) return { combo: [] };
  if (self.unit !== 'und') return { error: 'Un combo se vende por unidad' };
  const merged = new Map<string, number>();
  for (const it of items) {
    const p = products.find((x) => x.id === it.productId);
    if (!p) return { error: 'Una parte del combo no existe' };
    if (self.id && p.id === self.id) return { error: 'Un combo no puede contenerse a sí mismo' };
    if (p.combo?.length) return { error: `"${p.name}" ya es un combo: arma el combo con productos simples` };
    if (!Number.isFinite(it.quantity) || it.quantity <= 0 || Math.round(it.quantity * 1000) !== it.quantity * 1000) return { error: `Cantidad inválida de "${p.name}"` };
    if (p.unit === 'und' && !Number.isInteger(it.quantity)) return { error: `"${p.name}" se cuenta en unidades enteras` };
    merged.set(p.id, round3((merged.get(p.id) ?? 0) + it.quantity));
  }
  if (merged.size > MAX_COMBO_ITEMS) return { error: `Como máximo ${MAX_COMBO_ITEMS} productos en un combo` };
  return { combo: [...merged].map(([productId, quantity]) => ({ productId, quantity })) };
}

/** Cuántos combos alcanzan con el stock de las partes (0 si alguna falta). */
export function comboAvailable(combo: ComboItem[], products: Product[]): number {
  let n = Infinity;
  for (const it of combo) {
    const p = products.find((x) => x.id === it.productId);
    n = Math.min(n, p ? Math.floor(round3(p.stock / it.quantity)) : 0);
  }
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

/** Costo de un combo: la suma de sus partes, si todas tienen costo. */
export function comboUnitCost(combo: ComboItem[], products: Product[]): Cents | undefined {
  let total = 0;
  for (const it of combo) {
    const c = products.find((x) => x.id === it.productId)?.costCents;
    if (c == null) return undefined;
    total += c * it.quantity;
  }
  return Math.round(total);
}

/** Para leer: el stock de un combo es lo que alcanza con sus partes. */
export function withComboStock(products: Product[]): Product[] {
  return products.map((p) => (p.combo?.length ? { ...p, stock: comboAvailable(p.combo, products) } : p));
}

/** Cantidades reales por producto de unas líneas (los combos se abren en sus partes). */
export function expandQty(lines: { productId: string; quantity: number; combo?: ComboItem[] }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    if (l.combo?.length) for (const it of l.combo) out.set(it.productId, round3((out.get(it.productId) ?? 0) + l.quantity * it.quantity));
    else out.set(l.productId, round3((out.get(l.productId) ?? 0) + l.quantity));
  }
  return out;
}

/** "7750000000001 x 1, 7750000000002 x 2" ↔ partes. Cada parte en su línea o separada por comas; sin "x" es 1. */
export function parseComboText(text: string, products: Product[]): { items: ComboItem[] } | { error: string } {
  const items: ComboItem[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const part = raw.trim();
    if (!part) continue;
    // Primero el texto entero como código (un código puede tener una x); si no, "código x cantidad".
    const whole = findByCode(products, part);
    const m = whole ? null : /^(.+?)\s*[x×*]\s*(\d+(?:\.\d+)?)$/i.exec(part);
    if (!whole && !m) return { error: `No hay un producto activo con el código ${part}` };
    const p = whole ?? findByCode(products, m![1].trim());
    if (!p) return { error: `No hay un producto activo con el código ${m![1].trim()}` };
    const quantity = m ? Number(m[2]) : 1;
    if (!Number.isFinite(quantity)) return { error: `Cantidad inválida en "${part}"` };
    items.push({ productId: p.id, quantity });
  }
  return { items };
}

export function comboText(combo: ComboItem[] | undefined, products: Product[]): string {
  return (combo ?? []).map((it) => `${products.find((p) => p.id === it.productId)?.barcode ?? '?'} x ${it.quantity}`).join(', ');
}

export function comboSummary(combo: ComboItem[], products: Product[]): string {
  return combo.map((it) => `${it.quantity} × ${products.find((p) => p.id === it.productId)?.name ?? 'producto borrado'}`).join(' + ');
}
