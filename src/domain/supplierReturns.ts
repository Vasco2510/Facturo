import { productLabel } from './productProfile';
import type { Product } from './types';

/** Devolución de mercadería a un proveedor (bloque 66): sale del stock con su costo y queda en las compras del proveedor. */
export type SupplierReturnReason = 'vencido' | 'fallado' | 'otro';

export const SUPPLIER_RETURN_REASONS: { id: SupplierReturnReason; label: string }[] = [
  { id: 'vencido', label: 'Vencido' },
  { id: 'fallado', label: 'Fallado o dañado' },
  { id: 'otro', label: 'Otro' },
];

export const supplierReturnLabel = (r: SupplierReturnReason) => SUPPLIER_RETURN_REASONS.find((x) => x.id === r)?.label ?? r;

export interface SupplierReturnInput {
  lines: { productId: string; quantity: number }[];
  supplier: string;
  document?: string;
  reason: string;
  note?: string;
}

export function supplierReturnProblem(input: SupplierReturnInput, products: Product[]): string | null {
  if (!input.lines.length) return 'Escanea lo que se devuelve';
  if (input.supplier.trim().length < 2) return 'Escribe a qué proveedor se devuelve';
  if (input.supplier.trim().length > 80) return 'El nombre del proveedor es muy largo';
  if ((input.document?.trim().length ?? 0) > 40) return 'El documento es muy largo (máx. 40 caracteres)';
  if (!SUPPLIER_RETURN_REASONS.some((r) => r.id === input.reason)) return 'Elige el motivo de la devolución';
  const note = input.note?.trim() ?? '';
  if (input.reason === 'otro' && note.length < 3) return 'Con "Otro", escribe qué pasó';
  if (note.length > 200) return 'La nota es muy larga (máx. 200 caracteres)';
  const totals = new Map<string, number>();
  for (const l of input.lines) {
    const p = products.find((x) => x.id === l.productId);
    if (!p) return 'Producto no encontrado';
    if (!Number.isFinite(l.quantity) || l.quantity <= 0 || Math.round(l.quantity * 1000) !== l.quantity * 1000) return `Cantidad inválida de ${productLabel(p)}`;
    if (p.unit === 'und' && !Number.isInteger(l.quantity)) return `${productLabel(p)} se cuenta en unidades enteras`;
    totals.set(p.id, (totals.get(p.id) ?? 0) + l.quantity);
  }
  for (const [id, q] of totals) {
    const p = products.find((x) => x.id === id)!;
    if (q > p.stock + 1e-9) return `Solo hay ${p.stock} de ${productLabel(p)} en el sistema`;
  }
  return null;
}

export function supplierReturnNote(supplier: string, document: string | undefined, reason: SupplierReturnReason, note?: string): string {
  return ['Devolución a proveedor', supplier.trim(), document?.trim() ? `doc. ${document.trim()}` : '', supplierReturnLabel(reason).toLowerCase(), note?.trim() ?? '']
    .filter(Boolean)
    .join(' · ');
}
