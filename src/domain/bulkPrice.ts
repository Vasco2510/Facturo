import { productLabel } from './productProfile';
import { formatPEN } from './money';
import type { Cents, Product } from './types';

/** Cambio de precios en lote (bloque 63): una categoría, un proveedor o todo, en % o en monto, redondeado a 10 céntimos. */
export type BulkScope = { kind: 'all' } | { kind: 'category'; category: string } | { kind: 'supplier'; supplierId: string };

export interface BulkPriceInput {
  scope: BulkScope;
  mode: 'percent' | 'amount';
  /** % con signo (10 = sube 10 %, −5 = baja 5 %) o céntimos con signo. */
  value: number;
}

export interface BulkPriceRow {
  productId: string;
  name: string;
  oldCents: Cents;
  newCents: Cents;
  /** Si no se puede aplicar a este producto, por qué (queda igual). */
  problem?: string;
}

export interface BulkPricePlan {
  rows: BulkPriceRow[]; // productos del alcance cuyo precio cambiaría o no puede cambiar
  apply: BulkPriceRow[]; // los que sí cambian
  blocked: BulkPriceRow[]; // los que tienen un problema
  unchanged: number; // en el alcance, pero el redondeo los deja igual
}

export const MAX_PERCENT = 90;
export const MAX_AMOUNT_CENTS = 100_000;

/** Redondea al múltiplo de 10 céntimos más cercano (S/ 4.84 → 4.80; 4.85 → 4.90). */
export const round10 = (c: number) => Math.round(c / 10) * 10;

export function inScope(p: Product, scope: BulkScope): boolean {
  if (!p.active) return false;
  if (scope.kind === 'category') return (p.category?.trim() || 'Sin categoría').toLowerCase() === scope.category.trim().toLowerCase();
  if (scope.kind === 'supplier') return p.supplierId === scope.supplierId;
  return true;
}

export function bulkPriceProblem(input: BulkPriceInput): string | null {
  if (!Number.isFinite(input.value) || input.value === 0) return 'Escribe cuánto sube o baja';
  if (input.mode === 'percent' && (Math.abs(input.value) > MAX_PERCENT || Math.round(input.value * 100) !== input.value * 100)) return `El porcentaje debe estar entre −${MAX_PERCENT} y ${MAX_PERCENT}, con hasta 2 decimales`;
  if (input.mode === 'amount' && (!Number.isInteger(input.value) || Math.abs(input.value) > MAX_AMOUNT_CENTS)) return 'Monto inválido';
  if (input.scope.kind === 'category' && !input.scope.category.trim()) return 'Elige la categoría';
  if (input.scope.kind === 'supplier' && !input.scope.supplierId) return 'Elige el proveedor';
  return null;
}

export function bulkPricePlan(products: Product[], input: BulkPriceInput): BulkPricePlan {
  const rows: BulkPriceRow[] = [];
  let unchanged = 0;
  for (const p of products) {
    if (!inScope(p, input.scope)) continue;
    // En enteros para que 10.05 no salga 10.0499999…
    const raw = input.mode === 'percent' ? (p.priceCents * (10_000 + Math.round(input.value * 100))) / 10_000 : p.priceCents + input.value;
    const newCents = round10(raw);
    if (newCents === p.priceCents) {
      unchanged++;
      continue;
    }
    const row: BulkPriceRow = { productId: p.id, name: productLabel(p), oldCents: p.priceCents, newCents };
    if (newCents < 10) row.problem = 'El precio quedaría en cero o negativo';
    else {
      const tier = p.wholesale?.find((t) => t.priceCents >= newCents);
      if (tier) row.problem = `Su precio por mayor desde ${tier.minQty} (${formatPEN(tier.priceCents)}) dejaría de ser menor: cámbialo primero`;
    }
    rows.push(row);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { rows, apply: rows.filter((r) => !r.problem), blocked: rows.filter((r) => r.problem), unchanged };
}

/** Lo que queda en la bitácora. */
export function bulkPriceText(input: BulkPriceInput, n: number, scopeName: string): string {
  const how = input.mode === 'percent' ? `${input.value > 0 ? '+' : ''}${input.value} %` : `${input.value > 0 ? '+' : '−'}${formatPEN(Math.abs(input.value))}`;
  return `Cambio de precios en lote (${scopeName}, ${how}, redondeado a 10 céntimos): ${n} producto${n === 1 ? '' : 's'}`;
}
