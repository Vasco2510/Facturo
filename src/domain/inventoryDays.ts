// Días de inventario por categoría (bloque 102): con el stock de hoy al costo y el costo de lo vendido por día en los
// últimos `windowDays` días, cuántos días alcanza lo que hay. Usa el costo actual de cada producto; lo vendido es lo de
// ventas vigentes menos lo devuelto, y un combo cuenta como venta de sus partes. Lo que no tiene costo queda aparte.
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import { NO_CATEGORY } from './reports';
import { addDays, soldQuantities } from './velocity';
import type { Cents, Product, Sale } from './types';

export const DEFAULT_DAYS_WINDOW = 30;

export interface CategoryDaysRow {
  category: string;
  stockAtCostCents: Cents; // stock positivo × costo
  soldCostPerDayCents: Cents; // costo vendido por día, redondeado
  days: number | null; // null: no se vendió nada con costo en la ventana
  withoutCost: number; // productos de la categoría (con stock o vendidos) sin costo
}

export function inventoryDays(products: Product[], sales: Sale[], today: string, windowDays = DEFAULT_DAYS_WINDOW, dayOf: (iso: string) => string = localDayKey): CategoryDaysRow[] {
  const sold = soldQuantities(sales, addDays(today, -(windowDays - 1)), today, dayOf);
  const map = new Map<string, { stock: number; soldCost: number; withoutCost: number }>();
  for (const p of products) {
    if (p.combo?.length) continue; // sin stock propio: sus partes ya cuentan
    const qtySold = sold.get(p.id) ?? 0;
    const stock = Math.max(0, p.stock);
    if (!p.active && qtySold === 0) continue;
    if (stock === 0 && qtySold === 0) continue;
    const category = p.category?.trim() || NO_CATEGORY;
    const g = map.get(category) ?? { stock: 0, soldCost: 0, withoutCost: 0 };
    if (p.costCents == null) g.withoutCost++;
    else {
      g.stock += stock * p.costCents;
      g.soldCost += qtySold * p.costCents;
    }
    map.set(category, g);
  }
  const rows: CategoryDaysRow[] = [...map.entries()].map(([category, g]) => {
    const perDay = g.soldCost / windowDays;
    return {
      category,
      stockAtCostCents: Math.round(g.stock),
      soldCostPerDayCents: Math.round(perDay),
      days: perDay > 0 ? Math.round(g.stock / perDay) : null,
      withoutCost: g.withoutCost,
    };
  });
  // Primero lo que más tarda en venderse (lo que no se vende, arriba).
  return rows.sort((a, b) => (b.days ?? Infinity) - (a.days ?? Infinity) || b.stockAtCostCents - a.stockAtCostCents || a.category.localeCompare(b.category, 'es'));
}

export const INVENTORY_DAYS_HEADER = ['categoria', 'stock_al_costo', 'costo_vendido_por_dia', 'dias', 'sin_costo'];

export function inventoryDaysToCsv(rows: CategoryDaysRow[]): string {
  const out = [csvRow(INVENTORY_DAYS_HEADER)];
  for (const r of rows) out.push(csvRow([r.category, amount(r.stockAtCostCents), amount(r.soldCostPerDayCents), r.days ?? '', r.withoutCost]));
  return BOM + out.join('\r\n') + '\r\n';
}
