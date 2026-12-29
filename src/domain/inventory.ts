import { productLabel } from './productProfile';
import { isValidDay } from './expiry';
import { isValidQty, roundQty } from './scale';
import type { Product, Unit } from './types';

/** Línea de una hoja de recepción de mercadería. */
export interface ReceiptLine {
  productId: string;
  barcode: string;
  name: string;
  quantity: number;
  stockBefore: number;
  unit?: Unit;
  expiresOn?: string; // AAAA-MM-DD, opcional (bloque 57)
}

export type ReceiptAction =
  | { type: 'scan'; product: Product; quantity?: number }
  | { type: 'setQty'; productId: string; quantity: number }
  | { type: 'remove'; productId: string }
  | { type: 'setExpiry'; productId: string; expiresOn: string }
  | { type: 'clear' };

export function receiptReducer(lines: ReceiptLine[], action: ReceiptAction): ReceiptLine[] {
  switch (action.type) {
    case 'scan': {
      const qty = action.quantity ?? 1;
      const i = lines.findIndex((l) => l.productId === action.product.id);
      if (i >= 0) {
        const updated = { ...lines[i], quantity: roundQty(lines[i].quantity + qty) };
        return [updated, ...lines.slice(0, i), ...lines.slice(i + 1)];
      }
      const p = action.product;
      return [{ productId: p.id, barcode: p.barcode, name: productLabel(p), quantity: qty, stockBefore: p.stock, ...(p.unit === 'kg' ? { unit: 'kg' as const } : {}) }, ...lines];
    }
    case 'setExpiry':
      return lines.map((l) => {
        if (l.productId !== action.productId) return l;
        const { expiresOn: _old, ...rest } = l;
        return action.expiresOn ? { ...rest, expiresOn: action.expiresOn } : rest;
      });
    case 'setQty':
      if (action.quantity <= 0) return lines.filter((l) => l.productId !== action.productId);
      return lines.map((l) => (l.productId === action.productId ? { ...l, quantity: action.quantity } : l));
    case 'remove':
      return lines.filter((l) => l.productId !== action.productId);
    case 'clear':
      return [];
  }
}

export function receiptProblem(lines: { quantity: number; unit?: Unit; expiresOn?: string }[]): string | null {
  if (lines.length === 0) return 'La hoja de recepción está vacía';
  if (lines.some((l) => !isValidQty(l.quantity, l.unit))) return 'Las cantidades deben ser mayores a 0 (enteros, o hasta 3 decimales en kg)';
  if (lines.some((l) => l.expiresOn != null && !isValidDay(l.expiresOn))) return 'Fecha de vencimiento inválida';
  return null;
}

export function receiptUnits(lines: { quantity: number }[]): number {
  return roundQty(lines.reduce((a, l) => a + l.quantity, 0));
}

/** Texto que queda en el kardex para cada línea de la recepción. */
export function receiptNote(supplier?: string, document?: string): string {
  const parts = ['Recepción', supplier?.trim(), document?.trim() ? `doc. ${document.trim()}` : ''].filter(Boolean);
  return parts.join(' · ');
}

/** Ajuste por conteo físico: devuelve la diferencia o un mensaje de error. */
export function countAdjustment(systemStock: number, counted: number, reason: string, unit: Unit = 'und'): { diff: number } | { error: string } {
  if (counted !== 0 && !isValidQty(counted, unit)) return { error: unit === 'kg' ? 'El conteo debe ser 0 o más, con hasta 3 decimales' : 'El conteo debe ser un entero de 0 o más' };
  if (!reason.trim()) return { error: 'Indica el motivo del ajuste' };
  const diff = roundQty(counted - systemStock);
  if (diff === 0) return { error: 'El conteo coincide con el sistema: no hay nada que ajustar' };
  return { diff };
}
