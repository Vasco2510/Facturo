import { localDayKey } from './closing';
import { expirySummary } from './expiry';
import { inventoryValuation } from './inventoryValue';
import { DEFAULT_OVERSTOCK_DAYS, overstockList } from './overstock';
import { productStats, rankProducts } from './productStats';
import { projectSales, runningOut, type Confidence } from './projection';
import type { Promotion } from './promotions';
import type { Supplier } from './suppliers';
import type { Cents, Product, Sale, StockMovement } from './types';
import { addDays } from './velocity';
import { weeklyOrder } from './weeklyOrder';

/**
 * Resumen del Almacén (bloque 166): la primera pantalla del módulo. Junta lo de los bloques 161–165 en cifras cortas,
 * cada una con la pantalla donde se ve el detalle: valor del stock, lo que se acaba en 7 días, vencidos y por vencer,
 * sobrestock, el monto del pedido de la semana y lo más vendido de los últimos 30 días.
 */

export const SUMMARY_RUNOUT_DAYS = 7;
export const SUMMARY_TOP = 5;

export interface WarehouseSummary {
  stock: { atCostCents: Cents; atPriceCents: Cents; withoutCost: number; negative: number };
  runningOut: { count: number; names: string[] };
  expiry: { expired: number; soon: number; atRiskCents: Cents };
  overstock: { count: number; valueCents: Cents };
  order: { costCents: Cents; suppliers: number; lines: number };
  top: { productId: string; name: string; quantity: number; netCents: Cents }[];
  confidence: Confidence;
}

export interface SummaryInput {
  products: Product[];
  sales: Sale[];
  /** Del más antiguo al más nuevo (para los lotes). */
  movements: StockMovement[];
  suppliers: Supplier[];
  promotions: Promotion[];
  today: string;
  dayOf?: (iso: string) => string;
}

export function warehouseSummary(input: SummaryInput): WarehouseSummary {
  const dayOf = input.dayOf ?? localDayKey;
  const { products, sales, today } = input;
  const valuation = inventoryValuation(products, sales, addDays(today, -30), dayOf);
  const proj = projectSales({ sales, products, today, dayOf });
  const names = new Map(products.map((p) => [p.id, p.name]));
  const soon = runningOut(proj, SUMMARY_RUNOUT_DAYS);
  const exp = expirySummary(products, input.movements, today);
  const over = overstockList(products, proj, input.promotions, today, DEFAULT_OVERSTOCK_DAYS);
  const plan = weeklyOrder({ products, suppliers: input.suppliers, movements: input.movements, sales, today, dayOf, projections: proj });
  const stats = productStats({ sales, products, from: addDays(today, -29), to: today, today, dayOf });
  return {
    stock: { atCostCents: valuation.atCostCents, atPriceCents: valuation.atPriceCents, withoutCost: valuation.withoutCost, negative: valuation.negative.length },
    runningOut: { count: soon.length, names: soon.slice(0, SUMMARY_TOP).map((x) => names.get(x.productId) ?? x.productId) },
    expiry: { expired: exp.expiredCount, soon: exp.soonCount, atRiskCents: exp.atRiskCents },
    overstock: { count: over.length, valueCents: over.reduce((s, r) => s + (r.valueCents ?? 0), 0) },
    order: { costCents: plan.costCents, suppliers: plan.orders.length, lines: plan.orders.reduce((s, o) => s + o.lines.length, 0) },
    top: rankProducts(stats.rows, 'monto', 'mas', SUMMARY_TOP).map((r) => ({ productId: r.productId, name: r.name, quantity: r.quantity, netCents: r.netCents })),
    confidence: proj.confidence,
  };
}
