import { labelOrId } from './productProfile';
import { amount, BOM, csvRow } from './csv';
import type { Cents, Product, StockMovement } from './types';

/** Mermas con motivo (bloque 62): salidas de stock que no son venta, con un motivo fijo para poder sumarlas. */
export type WasteReason = 'vencido' | 'roto' | 'robo' | 'consumo' | 'otro';

export const WASTE_REASONS: { id: WasteReason; label: string }[] = [
  { id: 'vencido', label: 'Vencido' },
  { id: 'roto', label: 'Roto o dañado' },
  { id: 'robo', label: 'Robo o pérdida' },
  { id: 'consumo', label: 'Consumo interno' },
  { id: 'otro', label: 'Otro' },
];

export const wasteLabel = (r: WasteReason) => WASTE_REASONS.find((x) => x.id === r)?.label ?? r;

/** Valida una merma antes de guardarla. `quantity` es lo que sale (positivo). */
export function wasteProblem(input: { quantity: number; reason: string; note?: string }, unit: Product['unit']): string | null {
  if (!WASTE_REASONS.some((r) => r.id === input.reason)) return 'Elige el motivo de la merma';
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) return 'Cantidad inválida';
  if (Math.round(input.quantity * 1000) !== input.quantity * 1000) return 'Cantidad inválida';
  if (unit === 'und' && !Number.isInteger(input.quantity)) return 'Este producto se cuenta en unidades enteras';
  const note = input.note?.trim() ?? '';
  if (input.reason === 'otro' && note.length < 3) return 'Con "Otro", escribe qué pasó';
  if (note.length > 200) return 'La nota es muy larga (máx. 200 caracteres)';
  return null;
}

/** Texto que queda en el kardex. */
export function wasteNote(reason: WasteReason, note?: string): string {
  const n = note?.trim();
  return `Merma: ${wasteLabel(reason).toLowerCase()}${n ? ` · ${n}` : ''}`;
}

export interface WasteRow {
  productId: string;
  name: string;
  reason: WasteReason;
  quantity: number; // lo que salió (positivo)
  costCents: Cents | null; // null si alguna salida no tenía costo
  count: number; // cuántos registros
}

export interface WasteReport {
  rows: WasteRow[]; // por producto y motivo, de mayor a menor costo
  byReason: { reason: WasteReason; count: number; costCents: Cents; withoutCost: number }[];
  totalCostCents: Cents; // solo lo que tiene costo
  withoutCost: number; // registros sin costo
  /** Devoluciones a proveedor del período (bloque 66): aparte, no suman al costo perdido. */
  supplierReturns: { count: number; costCents: Cents; withoutCost: number };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Reporte de mermas entre dos días locales (incluidos). El costo es el que tenía el producto al registrar la merma;
 * las mermas sin costo se cuentan aparte.
 */
export function wasteReport(movements: StockMovement[], products: Product[], from: string, to: string, dayOf: (iso: string) => string): WasteReport {
  const rows = new Map<string, WasteRow>();
  const reasons = new Map<WasteReason, { reason: WasteReason; count: number; costCents: Cents; withoutCost: number }>();
  let withoutCost = 0;
  const supplierReturns = { count: 0, costCents: 0, withoutCost: 0 };
  for (const m of movements) {
    if (m.supplierReturn) {
      const d = dayOf(m.createdAt);
      if (d < from || d > to) continue;
      supplierReturns.count++;
      if (m.supplierReturn.unitCostCents == null) supplierReturns.withoutCost++;
      else supplierReturns.costCents += Math.round(m.supplierReturn.unitCostCents * -m.quantity);
      continue;
    }
    if (!m.waste) continue;
    const d = dayOf(m.createdAt);
    if (d < from || d > to) continue;
    const qty = -m.quantity;
    const cost = m.waste.unitCostCents != null ? Math.round(m.waste.unitCostCents * qty) : null;
    const k = `${m.productId}|${m.waste.reason}`;
    const row = rows.get(k) ?? { productId: m.productId, name: labelOrId(products.find((p) => p.id === m.productId), 'Producto borrado'), reason: m.waste.reason, quantity: 0, costCents: 0, count: 0 };
    row.quantity = round3(row.quantity + qty);
    row.count++;
    row.costCents = row.costCents == null || cost == null ? null : row.costCents + cost;
    rows.set(k, row);
    const r = reasons.get(m.waste.reason) ?? { reason: m.waste.reason, count: 0, costCents: 0, withoutCost: 0 };
    r.count++;
    if (cost == null) {
      r.withoutCost++;
      withoutCost++;
    } else r.costCents += cost;
    reasons.set(m.waste.reason, r);
  }
  const list = [...rows.values()].sort((a, b) => (b.costCents ?? -1) - (a.costCents ?? -1) || a.name.localeCompare(b.name, 'es'));
  const byReason = WASTE_REASONS.map((x) => reasons.get(x.id)).filter((x): x is NonNullable<typeof x> => !!x);
  return { rows: list, byReason, totalCostCents: byReason.reduce((t, r) => t + r.costCents, 0), withoutCost, supplierReturns };
}

export const WASTE_HEADER = ['producto', 'motivo', 'cantidad', 'registros', 'costo'];

export function wasteToCsv(r: WasteReport): string {
  const out = [csvRow(WASTE_HEADER)];
  for (const x of r.rows) out.push(csvRow([x.name, wasteLabel(x.reason), String(x.quantity), String(x.count), x.costCents == null ? '' : amount(x.costCents)]));
  return BOM + out.join('\r\n') + '\r\n';
}
