import { productLabel } from './productProfile';
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { NO_CATEGORY } from './reports';
import type { Cents, Product, Sale } from './types';

export interface StockRow {
  product: Product;
  category: string;
  valueAtCostCents: Cents | null; // stock × costo; null si no tiene costo
  valueAtPriceCents: Cents; // stock × precio de venta
  lastSoldAt: string | null; // última venta vigente (ISO)
}

export interface InventoryValuation {
  rows: StockRow[]; // productos activos, por nombre
  atCostCents: Cents; // solo los que tienen costo y stock positivo
  atPriceCents: Cents;
  withoutCost: number; // con stock positivo y sin costo cargado
  negative: StockRow[]; // stock negativo (vendido sin registrar el ingreso)
  idle: StockRow[]; // con stock y sin ventas desde el día de corte, de mayor a menor valor al costo (bloque 81)
  idleAtCostCents: Cents; // capital parado: valor al costo de los sin movimiento
  idleWithoutCost: number; // sin movimiento y sin costo cargado
}

/**
 * Inventario valorizado. El stock negativo no suma valor (es mercadería que falta registrar).
 * "Sin rotación": productos activos con stock positivo sin ventas vigentes desde `sinceDay` (inclusive).
 */
export function inventoryValuation(products: Product[], sales: Sale[], sinceDay: string, dayOf: (iso: string) => string = localDayKey): InventoryValuation {
  const last = new Map<string, string>();
  for (const s of sales) {
    if (s.status !== 'completed') continue;
    for (const l of s.lines) {
      // Un combo mueve el stock de sus partes: venderlo cuenta como venta de cada parte (bloque 81).
      for (const id of [l.productId, ...(l.combo ?? []).map((c) => c.productId)]) {
        const prev = last.get(id);
        if (!prev || s.createdAt > prev) last.set(id, s.createdAt);
      }
    }
  }
  const rows: StockRow[] = products
    .filter((p) => p.active && !p.combo?.length) // un combo no tiene stock propio (bloque 68)
    .map((p) => {
      const qty = Math.max(0, p.stock);
      return {
        product: p,
        category: p.category?.trim() || NO_CATEGORY,
        valueAtCostCents: p.costCents == null ? null : Math.round(qty * p.costCents),
        valueAtPriceCents: Math.round(qty * p.priceCents),
        lastSoldAt: last.get(p.id) ?? null,
      };
    })
    .sort((a, b) => a.product.name.localeCompare(b.product.name, 'es'));
  const stocked = rows.filter((r) => r.product.stock > 0);
  const idle = stocked
    .filter((r) => !r.lastSoldAt || dayOf(r.lastSoldAt) < sinceDay)
    .sort((a, b) => (b.valueAtCostCents ?? -1) - (a.valueAtCostCents ?? -1) || b.valueAtPriceCents - a.valueAtPriceCents || a.product.name.localeCompare(b.product.name, 'es'));
  return {
    rows,
    atCostCents: stocked.reduce((a, r) => a + (r.valueAtCostCents ?? 0), 0),
    atPriceCents: stocked.reduce((a, r) => a + r.valueAtPriceCents, 0),
    withoutCost: stocked.filter((r) => r.valueAtCostCents == null).length,
    negative: rows.filter((r) => r.product.stock < 0),
    idle,
    idleAtCostCents: idle.reduce((a, r) => a + (r.valueAtCostCents ?? 0), 0),
    idleWithoutCost: idle.filter((r) => r.valueAtCostCents == null).length,
  };
}

export const INVENTORY_HEADER = ['codigo', 'producto', 'categoria', 'unidad', 'stock', 'costo', 'valor_costo', 'precio', 'valor_venta', 'ultima_venta'];

export function inventoryToCsv(v: InventoryValuation, dayOf: (iso: string) => string = localDayKey): string {
  const out = [csvRow(INVENTORY_HEADER)];
  for (const r of v.rows) {
    const p = r.product;
    out.push(csvRow([p.barcode, productLabel(p), r.category, p.unit, p.stock, p.costCents == null ? '' : amount(p.costCents), r.valueAtCostCents == null ? '' : amount(r.valueAtCostCents), amount(p.priceCents), amount(r.valueAtPriceCents), r.lastSoldAt ? dayOf(r.lastSoldAt) : '']));
  }
  return BOM + out.join('\r\n') + '\r\n';
}

/** Días desde la última venta hasta hoy (YYYY-MM-DD); null si nunca se vendió. */
export function daysWithoutSale(lastSoldAt: string | null, today: string, dayOf: (iso: string) => string = localDayKey): number | null {
  if (!lastSoldAt) return null;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dayOf(lastSoldAt)}T00:00:00Z`)) / 86_400_000);
}

export const IDLE_HEADER = ['codigo', 'producto', 'categoria', 'unidad', 'stock', 'valor_costo', 'valor_venta', 'ultima_venta', 'dias_sin_venta'];

/** Productos sin movimiento en CSV, en el mismo orden de la pantalla (bloque 81). */
export function idleToCsv(v: InventoryValuation, today: string, dayOf: (iso: string) => string = localDayKey): string {
  const out = [csvRow(IDLE_HEADER)];
  for (const r of v.idle) {
    const p = r.product;
    const days = daysWithoutSale(r.lastSoldAt, today, dayOf);
    out.push(csvRow([p.barcode, productLabel(p), r.category, p.unit, p.stock, r.valueAtCostCents == null ? '' : amount(r.valueAtCostCents), amount(r.valueAtPriceCents), r.lastSoldAt ? dayOf(r.lastSoldAt) : 'nunca', days ?? '']));
  }
  return BOM + out.join('\r\n') + '\r\n';
}
